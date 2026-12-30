import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPnpm } from './pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const isWindows = process.platform === 'win32';
const log = (...values) => console.log(...values);

function fail(message) {
  throw new Error(message);
}

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createNetServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        rejectPort(new Error('Не удалось выбрать свободный порт'));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

export function postgresBinaryMessage(name) {
  return `Не найдена программа PostgreSQL «${name}». Установите PostgreSQL 17 и добавьте его bin в PATH или задайте PG_BIN. Без локальной PostgreSQL запускайте проверки через Docker: интеграционные API-тесты — mise run api-test-docker -- <аргументы vitest>, браузерные сценарии — mise run e2e -- <аргументы> (или mise run e2e-linux -- <аргументы>).`;
}

function pgBinary(name) {
  const executable = isWindows ? `${name}.exe` : name;
  const candidates = [];
  if (process.env.PG_BIN) candidates.push(resolve(process.env.PG_BIN, executable));
  candidates.push(executable);
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (!result.error && result.status === 0) return candidate;
  }
  fail(postgresBinaryMessage(name));
}

function runChecked(label, command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', ...options });
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || result.stdout || result.error?.message || '').trim();
    fail(`${label}: ${detail || `код ${result.status}`}`);
  }
}

function tail(file, lines = 60) {
  if (!existsSync(file)) return '';
  const content = readFileSync(file, 'utf8').split(/\r?\n/);
  return content.slice(-lines).join('\n');
}

function logStep(label, command, commandArgs, options = {}) {
  log(`\n== ${label}`);
  if (existsSync(options.logFile)) rmSync(options.logFile, { force: true });
  const fd = options.logFile ? openSync(options.logFile, 'a') : null;
  const result = options.logFile
    ? runPnpm(commandArgs, {
        ...options,
        stdio: ['ignore', fd, fd],
        env: options.env || process.env,
      })
    : spawnSync(command, commandArgs, options);
  if (fd !== null) closeSync(fd);
  if (result.error || result.status !== 0) {
    if (options.logFile) log(tail(options.logFile));
    fail(`${label}: код ${result.status ?? result.error?.message ?? 1}`);
  }
}

function mimeType(path) {
  const types = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
  };
  return types[extname(path)] || 'application/octet-stream';
}

function startWebProxy(port, apiPort, distDir) {
  const server = createHttpServer((request, response) => {
    const url = new URL(request.url || '/', `http://localhost:${port}`);
    if (url.pathname === '/api/internal' || url.pathname.startsWith('/api/internal/')) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not Found');
      return;
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const proxy = httpRequest(
        {
          host: '127.0.0.1',
          port: apiPort,
          method: request.method,
          path: request.url,
          headers: { ...request.headers, host: `127.0.0.1:${apiPort}` },
        },
        (upstream) => {
          response.writeHead(upstream.statusCode || 502, upstream.headers);
          upstream.pipe(response);
        },
      );
      proxy.on('error', () => {
        if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Bad Gateway');
      });
      request.pipe(proxy);
      return;
    }
    let file;
    if (url.pathname === '/version.txt') {
      file = resolve(root, 'version.txt');
    } else {
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      file = resolve(distDir, relative || 'index.html');
      if ((file !== distDir && !file.startsWith(distDir + sep)) || !existsSync(file) || !statSync(file).isFile()) {
        if (relative.startsWith('assets/')) {
          response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          response.end('Not Found');
          return;
        }
        file = resolve(distDir, 'index.html');
      }
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not Found');
      return;
    }
    response.writeHead(200, {
      'content-type': mimeType(file),
      'cache-control': 'no-cache',
    });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(port, '127.0.0.1', () => resolveServer(server));
  });
}

async function waitForHealth(url, apiProcess, logFile) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (apiProcess.exitCode !== null) {
      log(tail(logFile));
      fail(`API завершился до готовности (код ${apiProcess.exitCode})`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      /* API ещё запускается. */
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  log(tail(logFile));
  fail(`API не ответил на ${url}`);
}

async function main() {
  const mode = process.argv.includes('--api') ? 'api' : process.argv.includes('--e2e') ? 'e2e' : null;
  if (!mode) {
    console.error('Использование: node infrastructure/checks/local-tests.mjs --api|--e2e [аргументы]');
    process.exitCode = 1;
    return;
  }
  if (!existsSync(resolve(root, 'node_modules')) || !existsSync(resolve(root, 'apps/api/node_modules'))) {
    fail('Сначала установите зависимости: pnpm install --frozen-lockfile --ignore-scripts');
  }
  const pnpmCheck = runPnpm(['--version'], { cwd: root, encoding: 'utf8' });
  if (pnpmCheck.error || pnpmCheck.status !== 0) {
    fail('pnpm не найден в PATH. Включите mise shims/каталог Node.js или установите pnpm@11.25.0.');
  }
  const initdb = pgBinary('initdb');
  const pgCtl = pgBinary('pg_ctl');
  const createdb = pgBinary('createdb');
  const pgIsReady = pgBinary('pg_isready');
  const passthrough = process.argv.slice(2).filter((arg) => !['--api', '--e2e', '--'].includes(arg));

  mkdirSync(resolve(root, '.local'), { recursive: true });
  const temp = mkdtempSync(resolve(root, '.local', 'local-tests-'));
  const dataDir = join(temp, 'pgdata');
  const passwordFile = join(temp, 'pg-password');
  const totpKeyFile = join(temp, 'totp-key');
  const pinKeyFile = join(temp, 'pin-key');
  writeFileSync(passwordFile, randomBytes(24).toString('hex'));
  writeFileSync(totpKeyFile, randomBytes(32));
  writeFileSync(pinKeyFile, randomBytes(32));
  const buildLog = join(temp, 'build.log');
  const apiLog = join(temp, 'api.log');
  const pgLog = join(temp, 'postgres.log');

  const [apiPort, webPort, dbPort] = await Promise.all([freePort(), freePort(), freePort()]);
  const webOrigin = `http://localhost:${webPort}`;
  const internalOrigin = `http://127.0.0.1:${apiPort}`;
  let proxyServer;
  let apiProcess;

  try {
    const buildEnv = { ...process.env };
    const buildSteps = [
      ['Сборка ядра', ['--filter', '@mintyflow/core', 'build']],
      ['Сборка контрактов', ['--filter', '@mintyflow/contracts', 'build']],
      ['Сборка API', ['--filter', '@mintyflow/api', 'build']],
      ['Сборка веб-клиента', ['--filter', '@mintyflow/web', 'build']],
    ];
    for (const [label, args] of buildSteps) {
      logStep(label, null, args, { cwd: root, logFile: buildLog, env: buildEnv });
    }

    log('\n== Временная PostgreSQL');
    runChecked('initdb', initdb, [
      '-D',
      dataDir,
      '-U',
      'mintyflow',
      '--auth=trust',
      '--encoding=UTF8',
      '--no-locale',
    ]);
    const postgresEnv = {
      ...process.env,
      PGHOST: '127.0.0.1',
      PGPORT: String(dbPort),
      PGUSER: 'mintyflow',
      PGDATABASE: 'mintyflow',
      PGPASSWORD_FILE: passwordFile,
    };
    runChecked('Запуск PostgreSQL', pgCtl, [
      '-D',
      dataDir,
      '-l',
      pgLog,
      '-o',
      `-p ${dbPort} -h 127.0.0.1`,
      '-w',
      'start',
    ]);
    const ready = spawnSync(
      pgIsReady,
      ['-h', '127.0.0.1', '-p', String(dbPort), '-U', 'mintyflow', '-d', 'postgres', '-t', '30'],
      { encoding: 'utf8' },
    );
    if (ready.error || ready.status !== 0) fail(`PostgreSQL не готов: ${ready.stderr || ready.stdout}`);
    runChecked('Создание базы', createdb, [
      '-h',
      '127.0.0.1',
      '-p',
      String(dbPort),
      '-U',
      'mintyflow',
      'mintyflow',
    ]);
    logStep('Миграции Prisma', null, ['--filter', '@mintyflow/api', 'exec', 'prisma', 'migrate', 'deploy'], {
      cwd: root,
      logFile: buildLog,
      env: postgresEnv,
    });

    log('\n== Запуск API и локального прокси');
    const apiEnv = {
      ...postgresEnv,
      PORT: String(apiPort),
      APP_ORIGIN: webOrigin,
      WEBAUTHN_RP_ID: '',
      CONTRACT_VALIDATION: '1',
      FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED: mode === 'api' ? '1' : '0',
      TEST_RATE_LIMIT_TOTAL: '1000',
      TEST_CONFIRM_LIMIT: '1000',
      TEST_PLANNING_DATE: '2026-12-12',
      TEST_TELEGRAM_TTL_MS: mode === 'api' ? '4000' : '900000',
      TELEGRAM_BOT_TOKEN: '123456:TEST-bot-token',
      TELEGRAM_BOT_USERNAME: 'mintyflow_test_bot',
      TELEGRAM_INTERNAL_SECRET: 'test-telegram-internal-secret',
      TELEGRAM_BOT_TOKEN_FILE: '',
      TOTP_KEY_FILE: totpKeyFile,
      PIN_KEY_FILE: pinKeyFile,
    };
    const apiFd = openSync(apiLog, 'a');
    apiProcess = spawn(process.execPath, [resolve(root, 'apps/api/dist/main.js')], {
      cwd: root,
      env: apiEnv,
      stdio: ['ignore', apiFd, apiFd],
      windowsHide: true,
    });
    closeSync(apiFd);
    proxyServer = await startWebProxy(webPort, apiPort, resolve(root, 'apps/web/dist'));
    await waitForHealth(`http://127.0.0.1:${apiPort}/api/health`, apiProcess, apiLog);

    if (mode === 'api') {
      log(`\n== Интеграционные API-тесты (${webOrigin})`);
      const result = runPnpm(['--filter', '@mintyflow/api', 'test:integration', ...passthrough], {
        cwd: root,
        stdio: 'inherit',
        env: {
          ...process.env,
          MINTYFLOW_TEST_ORIGIN: webOrigin,
          MINTYFLOW_INTERNAL_ORIGIN: internalOrigin,
        },
      });
      if (result.error || result.status !== 0) {
        log(tail(apiLog, 40));
        fail(`API-тесты: код ${result.status ?? result.error?.message ?? 1}`);
      }
    } else {
      log(`\n== Браузерные E2E-тесты (${webOrigin})`);
      const resetCommand = `"${process.execPath}" apps/api/dist/reset-password.js {email}`;
      const result = runPnpm(['exec', 'playwright', 'test', ...passthrough], {
        cwd: root,
        stdio: 'inherit',
        env: {
          ...apiEnv,
          MINTYFLOW_E2E_EXTERNAL: '1',
          MINTYFLOW_E2E_ORIGIN: webOrigin,
          MINTYFLOW_E2E_PROJECT: `mintyflow-e2e-local-${process.pid}`,
          MINTYFLOW_RESET_TOKEN_COMMAND: resetCommand,
        },
      });
      if (result.error || result.status !== 0) {
        log(tail(apiLog, 40));
        fail(`E2E-тесты: код ${result.status ?? result.error?.message ?? 1}`);
      }
    }
  } finally {
    if (proxyServer) {
      proxyServer.closeAllConnections?.();
      await new Promise((resolveClose) => proxyServer.close(resolveClose));
    }
    if (apiProcess && apiProcess.exitCode === null) {
      apiProcess.kill();
      await new Promise((resolveExit) => {
        const timer = setTimeout(resolveExit, 3000);
        apiProcess.once('exit', () => {
          clearTimeout(timer);
          resolveExit();
        });
      });
    }
    if (existsSync(dataDir)) {
      spawnSync(pgCtl, ['-D', dataDir, '-m', 'fast', 'stop'], { stdio: 'ignore' });
    }
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка локальных тестов: ${error.message}`);
    process.exitCode = 1;
  });
}
