import { execFileSync } from 'node:child_process';
import { mkdirSync, rmdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function version(tag) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    throw new Error('Ожидается стабильный тег вида v0.1.0');
  }
  return tag.slice(1).split('.').map(BigInt);
}

function newer(latest, current) {
  const left = version(latest);
  const right = version(current);
  for (const [i, value] of left.entries()) {
    if (value !== right[i]) return value > right[i];
  }
  return false;
}

function execute(binary, args, inherit = false) {
  const result = execFileSync(binary, args, {
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'inherit'],
  });
  return result?.trim() ?? '';
}

export function update(run = execute) {
  const git = (...args) => run('git', args);
  const current = git('describe', '--tags', '--exact-match', 'HEAD');
  const latest = run('gh', ['release', 'view', '--json', 'tagName', '--jq', '.tagName']);
  if (!newer(latest, current)) {
    console.log('Обновление не требуется.', current);
    return;
  }
  if (git('status', '--porcelain')) throw new Error('В установочной копии есть незакоммиченные изменения.');

  const api = run('docker', ['compose', 'ps', '-q', 'api']);
  if (!api) throw new Error('Работающая установка не найдена.');
  const config = run('docker', [
    'inspect',
    '--format',
    '{{index .Config.Labels "com.docker.compose.project.config_files"}}',
    api,
  ]);
  const files = config.split(',').map((path) => path.replaceAll('\\', '/').split('/').at(-1));
  const registry = files.at(-1) === 'compose.images.yaml';
  const base = registry ? files.slice(0, -1) : files;
  if (
    base[0] !== 'compose.yaml' ||
    base.length > 2 ||
    (base.length === 2 && !['compose.https.yaml', 'compose.external.yaml'].includes(base[1]))
  ) {
    throw new Error('Обновление поддерживает только стандартные конфигурации установки.');
  }
  const compose = (...args) => run('docker', ['compose', ...files.flatMap((path) => ['-f', path]), ...args], true);
  const external = files.includes('compose.external.yaml');
  let switched = false;
  let migrationStarted = false;
  console.log('Установленная и новая версии', current, latest);
  if (registry) process.env.MINTYFLOW_VERSION = current;
  compose('stop', 'api');
  try {
    const output = run('docker', ['compose', 'run', '--rm', '--no-deps', '--build', 'backup', 'before-update']);
    const archive = output.split(/\r?\n/).at(-1);
    if (!/^before-update-\d{4}-\d{2}-\d{2}-\d{6}\.age$/.test(archive)) {
      throw new Error('Архив не подтверждён.');
    }
    run('docker', ['compose', 'run', '--rm', '--no-deps', '--build', 'restore', archive], true);
    console.log('Проверена резервная копия', archive);
    git('fetch', '--no-tags', 'origin', 'refs/tags/' + latest + ':refs/tags/' + latest);
    git('merge-base', '--is-ancestor', 'HEAD', latest);
    git('switch', '--detach', latest);
    switched = true;
    if (registry) process.env.MINTYFLOW_VERSION = latest;
    compose('config', '--quiet');
    if (registry) compose('pull', 'api', 'web', 'migrate');
    else compose('build');
    compose('run', '--rm', '--no-deps', 'setup');
    migrationStarted = true;
    compose('run', '--rm', '--no-deps', 'migrate');
    compose('up', '--detach', '--wait', '--wait-timeout', '120', ...(external ? ['api'] : []));
    if (external) compose('run', '--rm', '--no-deps', 'web');
    console.log('Установка обновлена.', latest);
  } catch (error) {
    if (!migrationStarted) {
      if (switched) git('switch', '--detach', current);
      if (registry) process.env.MINTYFLOW_VERSION = current;
      run('docker', ['start', api], true);
    } else {
      compose('stop', 'api');
      console.error('Миграции уже начаты. Проверьте журналы и инструкцию отката перед запуском.');
    }
    throw error;
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lock = execute('git', ['rev-parse', '--git-path', 'mintyflow-update.lock']);
  mkdirSync(lock);
  try {
    update();
  } finally {
    rmdirSync(lock);
  }
}
