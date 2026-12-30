import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestRelease, releaseDrafts, repository, workflowRuns } from './github.mjs';
import { checkCertificate } from './smoke.mjs';

const defaultUrl = process.env.MINTYFLOW_PRODUCTION_URL || 'https://roymax.twilightparadox.com';
const defaultTimeout = Number(process.env.MINTYFLOW_CHECK_TIMEOUT || 15_000);
const defaultMinCertDays = Number(process.env.MINTYFLOW_CERT_MIN_DAYS || 14);

export class MonitorError extends Error {}

function cleanDetail(value) {
  return String(value ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .slice(0, 300);
}

function requireResponse(condition, message) {
  if (!condition) throw new MonitorError(message);
}

async function fetchChecked(url, options = {}) {
  try {
    return await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(options.timeout ?? defaultTimeout) });
  } catch {
    throw new MonitorError('сервис недоступен');
  }
}

export function defaultChecks(options = {}) {
  const url = new URL(options.url || defaultUrl);
  const minCertDays = options.minCertDays ?? defaultMinCertDays;
  let healthPromise;
  const health = () => {
    healthPromise ??= fetchChecked(new URL('/api/health', url)).then(async (response) => {
      let body;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { response, body };
    });
    return healthPromise;
  };

  return [
    {
      name: 'availability',
      run: async () => {
        const response = await fetchChecked(url);
        requireResponse(response.ok, `сайт вернул HTTP ${response.status}`);
        return `HTTP ${response.status}`;
      },
    },
    {
      name: 'tls',
      run: async () => {
        requireResponse(url.protocol === 'https:', 'публичный адрес должен использовать HTTPS');
        try {
          const certificate = await checkCertificate(url.hostname, Number(url.port || 443), {
            minimum: minCertDays,
            timeout: defaultTimeout,
          });
          return `сертификат действителен ещё ${certificate.days} дн.`;
        } catch (error) {
          throw new MonitorError(error.message, { cause: error });
        }
      },
    },
    {
      name: 'api',
      run: async () => {
        const { response } = await health();
        requireResponse(response.ok, `API вернул HTTP ${response.status}`);
        return `HTTP ${response.status}`;
      },
    },
    {
      name: 'postgresql',
      run: async () => {
        const { body } = await health();
        requireResponse(body?.status === 'ok' && body?.database === 'ok', 'PostgreSQL недоступен через API');
        return 'ok';
      },
    },
    {
      name: 'release',
      run: async () => {
        let release;
        let runs;
        try {
          release = latestRelease();
          runs = workflowRuns('production.yml', 1);
        } catch {
          throw new MonitorError('GitHub API недоступен');
        }
        requireResponse(release, 'опубликованный релиз не найден');
        const assets = release.assets || [];
        requireResponse(
          assets.some((asset) => asset.name === 'images.txt'),
          `в релизе ${release.tag_name} нет images.txt`,
        );
        const run = runs[0];
        requireResponse(run?.conclusion === 'success', 'последний запуск продакшена не завершился успешно');
        const { body } = await health();
        if (body?.version) {
          const expected = release.tag_name.replace(/^v/, '');
          requireResponse(body.version === expected, `на продакшене ${body.version}, опубликован ${expected}`);
        }
        const drafts = releaseDrafts().map((draft) => draft.tag_name);
        return drafts.length ? `${release.tag_name}, черновики: ${drafts.join(', ')}` : release.tag_name;
      },
    },
  ];
}

export async function evaluateChecks(checks) {
  const results = [];
  for (const check of checks) {
    try {
      const detail = await check.run();
      results.push({ name: check.name, ok: true, detail: detail || 'ok' });
    } catch (error) {
      results.push({
        name: check.name,
        ok: false,
        detail: error instanceof MonitorError ? cleanDetail(error.message) : 'проверка не пройдена',
      });
    }
  }
  return results;
}

function readState(file) {
  if (!file || !existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeState(file, state) {
  if (!file) return;
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2) + '\n');
}

export async function notifyTransition({
  results,
  stateFile,
  webhook,
  environment = 'production',
  fetchImpl = fetch,
  now = new Date(),
}) {
  const previous = readState(stateFile);
  const failed = results
    .filter((result) => !result.ok)
    .map((result) => result.name)
    .sort();
  const status = failed.length ? 'failure' : 'ok';
  let notification = null;
  if (failed.length) {
    const changed =
      previous?.status !== 'failure' || JSON.stringify(previous.failed || []) !== JSON.stringify(failed);
    if (changed) notification = 'failure';
  } else if (previous?.status === 'failure') {
    notification = 'recovery';
  }
  const safeResults = results.map((result) => ({
    name: result.name,
    ok: Boolean(result.ok),
    detail: cleanDetail(result.detail),
  }));
  const payload = {
    service: 'mintyflow',
    repository,
    environment,
    status: notification || status,
    timestamp: now.toISOString(),
    failed,
    checks: safeResults,
  };
  if (notification && webhook) {
    let response;
    try {
      response = await fetchImpl(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(defaultTimeout),
      });
    } catch (error) {
      throw new Error('Не удалось отправить оповещение в webhook', { cause: error });
    }
    if (!response.ok) throw new Error(`Webhook вернул HTTP ${response.status}`);
  }
  writeState(stateFile, {
    status,
    failed,
    updatedAt: now.toISOString(),
  });
  return { notification, status, failed, payload };
}

export async function runMonitor(options = {}) {
  const checks = options.checks || defaultChecks(options);
  const results = await evaluateChecks(checks);
  for (const result of results) console.log(`[${result.ok ? 'ok' : 'fail'}] ${result.name}: ${result.detail}`);
  const transition = await notifyTransition({
    results,
    stateFile: options.stateFile,
    webhook: options.webhook,
    environment: options.environment || 'production',
  });
  if (transition.notification) console.log(`Оповещение: ${transition.notification}`);
  return { results, ...transition };
}

function parseArguments(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url') options.url = argv[++i];
    else if (arg === '--state-file') options.stateFile = argv[++i];
    else if (arg === '--webhook') options.webhook = argv[++i];
    else if (arg === '--min-cert-days') options.minCertDays = Number(argv[++i]);
    else if (arg === '--environment') options.environment = argv[++i];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Неизвестный аргумент: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Использование: node infrastructure/checks/monitor.mjs [--url URL] [--state-file FILE] [--webhook URL] [--min-cert-days N]',
    );
    return;
  }
  const result = await runMonitor({
    url: options.url,
    stateFile: options.stateFile || '.local/monitor-state.json',
    webhook: options.webhook || process.env.MINTYFLOW_ALERT_WEBHOOK,
    environment: options.environment || 'production',
    minCertDays: options.minCertDays,
  });
  if (result.results.some((check) => !check.ok)) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка мониторинга: ${error.message}`);
    process.exitCode = 1;
  });
}
