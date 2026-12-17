import { spawnSync } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseVersion(text) {
  const match = String(text ?? '').match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? match.slice(1).map(Number) : null;
}

export function atLeastVersion(actual, minimum) {
  const left = parseVersion(actual);
  const right = parseVersion(minimum);
  if (!left || !right) return false;
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i];
  }
  return true;
}

function capture(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
  return {
    ok: result.status === 0 && !result.error,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
    text: `${result.stdout || ''}\n${result.stderr || ''}`.trim(),
    status: result.status ?? 1,
  };
}

function portOpen(port) {
  return new Promise((resolvePort) => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (value) => {
      socket.destroy();
      resolvePort(value);
    };
    socket.setTimeout(400, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export async function collectDiagnostics() {
  const checks = [];
  const add = (level, label, detail) => checks.push({ level, label, detail });

  const gitVersion = capture('git', ['--version']);
  if (gitVersion.ok) add('ok', 'Git', gitVersion.text);
  else add('error', 'Git', 'не найден; установите Git и добавьте в PATH');

  const gitRoot = capture('git', ['rev-parse', '--show-toplevel']);
  if (gitRoot.ok) {
    const status = capture('git', ['status', '--short']);
    add('ok', 'Репозиторий', gitRoot.stdout);
    add(
      status.stdout ? 'warn' : 'ok',
      'Рабочая копия',
      status.stdout ? 'есть незакоммиченные изменения' : 'чистая',
    );
  } else {
    add('error', 'Репозиторий', 'команда должна выполняться внутри git worktree');
  }

  const docker = capture('docker', ['version', '--format', '{{.Server.Version}}']);
  if (docker.ok) add('ok', 'Docker', docker.stdout);
  else add('error', 'Docker', 'движок недоступен; запустите Docker Desktop в режиме Linux-контейнеров');

  const compose = capture('docker', ['compose', 'version', '--short']);
  if (!compose.ok) add('error', 'Docker Compose', 'плагин compose не найден');
  else if (!atLeastVersion(compose.stdout, '2.24.4')) {
    add('error', 'Docker Compose', `${compose.stdout}: требуется 2.24.4 или новее`);
  } else add('ok', 'Docker Compose', compose.stdout);

  if (atLeastVersion(process.versions.node, '22.0.0')) add('ok', 'Node.js', process.version);
  else add('error', 'Node.js', `${process.version}: требуется 22 или новее`);

  const mise = capture('mise', ['--version']);
  if (mise.ok) add('ok', 'mise', mise.stdout);
  else add('warn', 'mise', 'команда недоступна; задачи запускаются напрямую');

  const gh = capture('gh', ['--version']);
  if (!gh.ok) add('warn', 'gh', 'не найден; release-status и production-status ограничены');
  else {
    const auth = capture('gh', ['auth', 'status']);
    add(auth.ok ? 'ok' : 'warn', 'gh auth', auth.ok ? 'авторизован' : 'выполните gh auth login');
  }

  if (existsSync('.env')) add('ok', '.env', 'файл найден');
  else add('warn', '.env', 'файл не найден; локальные настройки по умолчанию');

  try {
    const space = statfsSync(resolve('.'));
    const availableGb = (Number(space.bavail) * Number(space.bsize)) / 1024 ** 3;
    const detail = `${availableGb.toFixed(1)} ГиБ свободно`;
    add(availableGb < 2 ? 'error' : availableGb < 5 ? 'warn' : 'ok', 'Диск', detail);
  } catch (error) {
    add('warn', 'Диск', `не удалось оценить свободное место: ${error.message}`);
  }

  if (docker.ok && compose.ok) {
    const config = capture('docker', ['compose', 'config', '--quiet'], {
      env: { ...process.env, MINTYFLOW_HOST: process.env.MINTYFLOW_HOST || 'localhost' },
    });
    add(config.ok ? 'ok' : 'error', 'Compose config', config.ok ? 'конфигурация корректна' : config.stderr);
  }

  const port = Number(process.env.MINTYFLOW_PORT || 4173);
  if (await portOpen(port)) add('info', 'Локальный порт', `${port} слушает; установка запущена`);
  else add('info', 'Локальный порт', `${port} свободен; запустите mise run up`);

  return checks;
}

function render(checks) {
  const labels = { ok: 'OK', warn: 'WARN', error: 'ERROR', info: 'INFO' };
  for (const check of checks) console.log(`[${labels[check.level]}] ${check.label}: ${check.detail}`);
  const errors = checks.filter((check) => check.level === 'error').length;
  const warnings = checks.filter((check) => check.level === 'warn').length;
  console.log(`Диагностика завершена: ошибок ${errors}, предупреждений ${warnings}.`);
  return errors;
}

async function main() {
  const checks = await collectDiagnostics();
  if (render(checks) > 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка диагностики: ${error.message}`);
    process.exitCode = 1;
  });
}
