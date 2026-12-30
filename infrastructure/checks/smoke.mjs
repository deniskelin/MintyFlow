import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export function repositoryPwaManifest() {
  return JSON.parse(readFileSync(resolve(root, 'apps/web/public/manifest.webmanifest'), 'utf8'));
}
const defaultLocalUrl = `http://127.0.0.1:${process.env.MINTYFLOW_PORT || 4173}`;
const defaultProductionUrl = process.env.MINTYFLOW_PRODUCTION_URL || 'https://roymax.twilightparadox.com';
const timeout = Number(process.env.MINTYFLOW_CHECK_TIMEOUT || 15_000);
const minCertificateDays = Number(process.env.MINTYFLOW_CERT_MIN_DAYS || 14);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function normalizeVersion(value) {
  const version = String(value ?? '')
    .trim()
    .replace(/^v/i, '');
  assert(/^\d+\.\d+\.\d+$/.test(version), 'Ожидается стабильная версия вида X.Y.Z');
  return version;
}

export function versionMatches(actual, expected) {
  if (expected === undefined || expected === null || expected === '') return true;
  return normalizeVersion(actual) === normalizeVersion(expected);
}

export function parseAssets(html) {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
}

export function pngDimensions(buffer) {
  assert(buffer.length >= 24, 'PNG-файл повреждён или пуст');
  assert(buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'Файл не является PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function certificateSummary(certificate, now = Date.now(), minimum = minCertificateDays) {
  const validTo = Date.parse(certificate.valid_to);
  assert(Number.isFinite(validTo), 'Сертификат не содержит корректной даты окончания');
  const days = Math.floor((validTo - now) / 86_400_000);
  assert(days >= minimum, `Срок действия сертификата истекает через ${days} дн. (нужно не менее ${minimum})`);
  return { days, validTo: certificate.valid_to };
}

export function checkCertificate(host, port = 443, options = {}) {
  const minimum = options.minimum ?? minCertificateDays;
  const servername = options.servername || host;
  return new Promise((resolvePromise, reject) => {
    const socket = tlsConnect({
      host,
      port,
      servername,
      rejectUnauthorized: true,
      timeout: options.timeout ?? timeout,
    });
    const fail = (error) => {
      socket.destroy();
      reject(error);
    };
    socket.once('timeout', () => fail(new Error(`Истекло время проверки TLS для ${host}`)));
    socket.once('error', fail);
    socket.once('secureConnect', () => {
      try {
        assert(socket.authorized, 'Сертификат сервера не прошёл проверку доверия');
        const certificate = socket.getPeerCertificate();
        assert(certificate && certificate.valid_to, 'Сервер не предоставил сертификат');
        resolvePromise(certificateSummary(certificate, Date.now(), minimum));
      } catch (error) {
        reject(error);
      } finally {
        socket.end();
      }
    });
  });
}

async function fetchResponse(url, options = {}) {
  return fetch(url, {
    ...options,
    redirect: 'manual',
    signal: AbortSignal.timeout(options.timeout ?? timeout),
  });
}

const frontendPolicy =
  "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://telegram.org/js/telegram-web-app.js; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self'";
const apiPolicy = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export function checkSecurityHeaders(url, headers) {
  const expected = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Content-Security-Policy': url.pathname.startsWith('/api/') ? apiPolicy : frontendPolicy,
  };
  if (url.protocol === 'https:') expected['Strict-Transport-Security'] = 'max-age=31536000';
  for (const [name, value] of Object.entries(expected)) {
    assert(headers.get(name) === value, `${url.pathname}: отсутствует или неверен заголовок ${name}`);
  }
}

async function expectOk(url, options) {
  const response = await fetchResponse(url, options);
  assert(response.ok, `${url} вернул HTTP ${response.status}`);
  checkSecurityHeaders(url, response.headers);
  return response;
}

function cookieFrom(response) {
  const values = response.headers.getSetCookie
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  return values.map((value) => value.split(';')[0]).find((value) => value.startsWith('mintyflow_session='));
}

async function api(base, path, { method = 'GET', body, cookie } = {}) {
  const headers = { origin: new URL(base).origin };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetchResponse(new URL(path, base), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} вернул HTTP ${response.status}`);
  return {
    data: text ? JSON.parse(text) : undefined,
    cookie: cookieFrom(response),
    headers: response.headers,
  };
}

async function authenticate(base, profile) {
  const email = process.env.MINTYFLOW_SMOKE_EMAIL?.trim();
  const configuredPassword = process.env.MINTYFLOW_SMOKE_PASSWORD;
  if (email && configuredPassword) {
    const result = await api(base, '/api/auth/login', {
      method: 'POST',
      body: { email, password: configuredPassword },
    });
    const cookie = result.cookie;
    assert(cookie, 'Вход не выдал сессионную cookie');
    const session = await api(base, '/api/auth/session', { cookie });
    assert(session.data?.user?.email === email.toLowerCase(), 'Сессия не подтвердила вход');
    return { cookie, password: configuredPassword, email, kind: 'login' };
  }
  if (profile === 'production') return null;
  const generatedEmail = `smoke-${Date.now()}-${randomBytes(4).toString('hex')}@example.test`;
  const generatedPassword = randomBytes(24).toString('base64url');
  let result;
  try {
    result = await api(base, '/api/auth/register', {
      method: 'POST',
      body: { email: generatedEmail, password: generatedPassword },
    });
  } catch (error) {
    if (String(error.message).includes('HTTP 409')) {
      throw new Error(
        'Регистрация в локальной установке закрыта. Укажите изолированную учётную запись через MINTYFLOW_SMOKE_EMAIL и MINTYFLOW_SMOKE_PASSWORD',
        { cause: error },
      );
    }
    throw error;
  }
  assert(result.cookie, 'Регистрация не выдала сессионную cookie');
  return { cookie: result.cookie, password: generatedPassword, email: generatedEmail, kind: 'register' };
}

async function financialScenario(base, credentials) {
  const name = `Проверка ${new Date().toISOString()}`;
  const { cookie, password } = credentials;
  const portfolio = await api(base, '/api/portfolios', {
    method: 'POST',
    body: { name },
    cookie,
  });
  const id = portfolio.data?.id;
  assert(id, 'Не удалось создать временный портфель');
  let failure;
  try {
    await api(base, '/api/portfolios/selection', { method: 'POST', body: { ids: [id] }, cookie });
    const debit = portfolio.data.types.find((type) => type.base === 'DEBIT');
    assert(debit?.id, 'В портфеле нет типа счёта DEBIT');
    await api(base, `/api/portfolios/${id}/accounts`, {
      method: 'POST',
      body: { name: 'Зарплатный', typeId: debit.id, balance: '30000000', opening: '2026-12-01', limit: '0' },
      cookie,
    });
    const listed = await api(base, '/api/portfolios', { cookie });
    const created = listed.data.portfolios.find((item) => item.id === id);
    const account = created?.accounts.find((item) => item.name === 'Зарплатный');
    assert(account?.id, 'Не удалось создать временный счёт');
    await api(base, `/api/portfolios/${id}/operations`, {
      method: 'POST',
      body: {
        name: 'Поступление',
        kind: 'INCOME',
        amount: '16000000',
        date: '2026-12-10',
        accountId: account.id,
        done: true,
      },
      cookie,
    });
    await api(base, `/api/portfolios/${id}/operations`, {
      method: 'POST',
      body: { name: 'Плановая покупка', kind: 'EXPENSE', amount: '5000000', date: '2026-12-12' },
      cookie,
    });
    const forecast = await api(
      base,
      `/api/portfolios/forecast?portfolio=${id}&start=2026-12-01&today=2026-12-12&months=1`,
      { cookie },
    );
    const incomeDay = forecast.data.find((item) => item.date === '2026-12-10');
    const expenseDay = forecast.data.find((item) => item.date === '2026-12-12');
    assert(incomeDay?.close === '46000000', `Неожиданный прогноз на 10 декабря: ${incomeDay?.close}`);
    assert(expenseDay?.close === '41000000', `Неожиданный прогноз на 12 декабря: ${expenseDay?.close}`);
  } catch (error) {
    failure = error;
  } finally {
    try {
      await api(base, `/api/portfolios/${id}/lifecycle`, {
        method: 'POST',
        body: { action: 'TRASH', name },
        cookie,
      });
      await api(base, `/api/portfolios/${id}/lifecycle`, {
        method: 'POST',
        body: { action: 'PURGE', name, password, confirm: true },
        cookie,
      });
    } catch (error) {
      if (!failure)
        failure = new Error(`Не удалось удалить временный портфель: ${error.message}`, { cause: error });
    }
  }
  if (failure) throw failure;
}

export async function checkWeb(base) {
  const root = await expectOk(new URL('/', base));
  assert(root.headers.get('content-type')?.includes('text/html'), 'Корневая страница не является HTML');
  const html = await root.text();
  assert(html.includes('<div id="root"></div>'), 'В HTML нет контейнера приложения');
  assert(html.includes('rel="manifest" href="/manifest.webmanifest"'), 'В HTML не подключён манифест PWA');
  const assets = parseAssets(html);
  assert(assets.length > 0, 'В HTML не найдены ресурсы сборки');
  for (const asset of assets) {
    const response = await expectOk(new URL(asset, base));
    const body = await response.arrayBuffer();
    assert(body.byteLength > 0, `Ресурс ${asset} пуст`);
  }
}

export async function checkPwa(base) {
  const manifestResponse = await expectOk(new URL('/manifest.webmanifest', base));
  assert(
    manifestResponse.headers.get('content-type')?.includes('application/manifest+json'),
    'Манифест отдан с неверным Content-Type',
  );
  const manifest = await manifestResponse.json();
  const expected = repositoryPwaManifest();
  assert(
    manifest.name === expected.name &&
      manifest.display === expected.display &&
      manifest.start_url === expected.start_url &&
      manifest.scope === expected.scope &&
      manifest.lang === expected.lang,
    'Манифест PWA не совпадает с apps/web/public/manifest.webmanifest',
  );
  for (const icon of manifest.icons || []) {
    const response = await expectOk(new URL(icon.src, base));
    assert(response.headers.get('content-type')?.includes('image/png'), `Иконка ${icon.src} не PNG`);
    const dimensions = pngDimensions(Buffer.from(await response.arrayBuffer()));
    const [width, height] = icon.sizes.split('x').map(Number);
    assert(dimensions.width === width && dimensions.height === height, `Размер иконки ${icon.src} не совпадает`);
  }
  const workers = manifest.icons?.some((icon) => (icon.purpose || '').includes('maskable'));
  assert(workers, 'В манифесте нет maskable-иконки');
  const worker = await expectOk(new URL('/sw.js', base));
  assert(worker.headers.get('content-type')?.includes('javascript'), 'Service worker отдан не как JavaScript');
  assert(
    (worker.headers.get('cache-control') || '').includes('no-cache'),
    'Service worker не запрещён к кэшированию',
  );
  const source = await worker.text();
  assert(source.includes('mintyflow-shell-') && source.includes('cacheName'), 'Service worker повреждён');
}

async function checkVersion(base, expectedVersion) {
  if (!expectedVersion) return;
  const response = await expectOk(new URL('/version.txt', base));
  const actual = (await response.text()).trim();
  assert(versionMatches(actual, expectedVersion), `Версия интерфейса ${actual} не совпадает с ${expectedVersion}`);
}

export async function checkHttpRedirect(base, fetchImpl = fetchResponse) {
  const url = new URL(base);
  if (url.protocol !== 'https:') return;
  const response = await fetchImpl(`http://${url.host}/`, { timeout });
  assert([301, 302, 307, 308].includes(response.status), 'HTTP не перенаправляется на HTTPS');
  assert(
    response.headers.get('location')?.startsWith(`https://${url.host}`),
    'Неверный адрес HTTPS-перенаправления',
  );
}

function expectedVersionFor(profile, explicit) {
  if (explicit || process.env.MINTYFLOW_EXPECTED_VERSION)
    return normalizeVersion(explicit || process.env.MINTYFLOW_EXPECTED_VERSION);
  if (profile === 'local') return normalizeVersion(readFileSync(resolve(root, 'version.txt'), 'utf8'));
  try {
    return normalizeVersion(
      execFileSync('gh', ['release', 'view', '--json', 'tagName', '--jq', '.tagName'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return undefined;
  }
}

export async function checkHealth(base, expectedVersion) {
  const response = await expectOk(new URL('/api/health', base));
  assert((response.headers.get('cache-control') || '').includes('no-store'), 'Health не запрещён к кэшированию');
  const health = await response.json();
  assert(health.status === 'ok' && health.database === 'ok', 'API или база недоступны');
  if (expectedVersion) {
    assert(health.version, 'API не сообщает версию сборки');
    assert(
      versionMatches(health.version, expectedVersion),
      `Версия API ${health.version} не совпадает с ${expectedVersion}`,
    );
  }
}

export async function runSmoke(options = {}) {
  const profile = options.profile || 'local';
  assert(['local', 'production'].includes(profile), 'Профиль должен быть local или production');
  const missingLogin = !process.env.MINTYFLOW_SMOKE_EMAIL?.trim() || !process.env.MINTYFLOW_SMOKE_PASSWORD;
  if (profile === 'production' && options.requireAuth && missingLogin) {
    throw new Error('Для проверки продакшена задайте MINTYFLOW_SMOKE_EMAIL и MINTYFLOW_SMOKE_PASSWORD');
  }
  const base = new URL(options.url || (profile === 'production' ? defaultProductionUrl : defaultLocalUrl));
  const expectedVersion = expectedVersionFor(profile, options.expectedVersion);
  const summary = [];
  const step = async (label, action) => {
    await action();
    summary.push(label);
    console.log(`[ok] ${label}`);
  };

  await step('доступность HTTPS и срок сертификата', async () => {
    if (base.protocol !== 'https:') {
      assert(base.protocol === 'http:' && profile === 'local', 'Для продакшена требуется HTTPS');
      return;
    }
    const certificate = await checkCertificate(base.hostname);
    console.log(`     сертификат действителен ещё ${certificate.days} дн.`);
    await checkHttpRedirect(base.origin);
  });
  await step('API и PostgreSQL', () => checkHealth(base, expectedVersion));
  await step('интерфейс и статика', async () => {
    await checkWeb(base);
    await checkVersion(base, expectedVersion);
  });
  await step('PWA', async () => checkPwa(base));
  if (profile === 'production' && missingLogin) {
    console.log('[skip] финансовый сценарий: не заданы MINTYFLOW_SMOKE_EMAIL и MINTYFLOW_SMOKE_PASSWORD');
  } else {
    await step('финансовый сценарий в изолированной учётной записи', async () => {
      const credentials = await authenticate(base.origin, profile);
      assert(credentials, 'Не удалось подготовить изолированную учётную запись');
      try {
        await financialScenario(base.origin, credentials);
      } finally {
        await api(base.origin, '/api/auth/logout', { method: 'POST', cookie: credentials.cookie });
      }
    });
  }
  return { base: base.origin, expectedVersion, checks: summary };
}

function parseArguments(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--profile') options.profile = argv[++i];
    else if (arg === '--url') options.url = argv[++i];
    else if (arg === '--expected-version') options.expectedVersion = argv[++i];
    else if (arg === '--require-auth') options.requireAuth = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Неизвестный аргумент: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Использование: node infrastructure/checks/smoke.mjs [--profile local|production] [--url URL] [--expected-version X.Y.Z] [--require-auth]',
    );
    return;
  }
  const result = await runSmoke(options);
  console.log(`Проверка завершена: ${result.base} (${result.checks.length} шагов)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка проверки: ${error.message}`);
    process.exitCode = 1;
  });
}
