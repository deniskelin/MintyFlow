import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './docker-build.mjs';
import { testProjectName } from './test-compose.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const bash =
  process.platform === 'win32' && existsSync('C:\\Program Files\\Git\\bin\\bash.exe')
    ? 'C:\\Program Files\\Git\\bin\\bash.exe'
    : 'bash';

export const operationsSteps = [
  ['Обнаружение расхождений серверных файлов', 'infrastructure/production/test-bundle.sh'],
  ['Изолированный продакшен и миграции', 'infrastructure/production/test.sh'],
  ['Переключение и откат без простоя', 'infrastructure/production/switch.test.sh'],
  ['Одноразовый rollback и recovery', 'infrastructure/production/rollback.test.sh'],
  ['Восстановление последней копии', 'infrastructure/production/restore-check.test.sh'],
  ['Сохранение образов версий', 'infrastructure/production/image-retention.test.sh'],
  ['Мониторинг и оповещения', 'infrastructure/production/monitor.test.sh'],
];

export function operationsCompose(project) {
  return ['compose', '-p', project, '-f', 'compose.yaml', '-f', 'infrastructure/compose/compose.test.yaml'];
}

export function operationsEnvironment(project, env = process.env) {
  const configured = (name) => String(env[name] ?? '').trim();
  return {
    ...env,
    MINTYFLOW_TEST_PROJECT: project,
    API_IMAGE: configured('API_IMAGE') || `${project}-api`,
    WEB_IMAGE: configured('WEB_IMAGE') || `${project}-web`,
    MIGRATE_IMAGE: configured('MIGRATE_IMAGE') || `${project}-migrate`,
  };
}

function prepareWindowsBash(env) {
  const bin = resolve(root, '.local/check-operations/bin');
  mkdirSync(bin, { recursive: true });
  const flock = join(bin, 'flock');
  copyFileSync(resolve(root, 'infrastructure/checks/windows-flock.sh'), flock);
  chmodSync(flock, 0o755);
  const df = join(bin, 'df');
  writeFileSync(
    df,
    [
      '#!/usr/bin/env bash',
      'if [[ "$*" == *"/var/lib/docker"* && ! -d /var/lib/docker ]]; then',
      "  printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'",
      "  printf 'shim 999999999 0 999999999 0%% /var/lib/docker\\n'",
      '  exit 0',
      'fi',
      'exec /usr/bin/df "$@"',
      '',
    ].join('\n'),
  );
  chmodSync(df, 0o755);
  const posixRoot = '/' + root.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, drive) => drive.toLowerCase());
  const posixBin = `${posixRoot}/.local/check-operations/bin`;
  const bashEnv = resolve(root, '.local/check-operations/bash-env.sh');
  writeFileSync(bashEnv, `case ":$PATH:" in *":${posixBin}:"*) ;; *) export PATH="${posixBin}:$PATH" ;; esac\n`);
  env.BASH_ENV = bashEnv.replaceAll('\\', '/');
  env.MSYS_NO_PATHCONV = '1';
}

function runStep(label, command, args, env) {
  console.log(`\n== ${label}`);
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Шаг «${label}» завершился с кодом ${result.status}`);
}

export async function main() {
  const project = testProjectName(root, process.env);
  const env = operationsEnvironment(project, process.env);
  if (process.platform === 'win32') prepareWindowsBash(env);
  console.log(`Проект Compose: ${project}`);
  const status = await build(operationsCompose(project), ['api', 'web', 'migrate'], env);
  if (status !== 0) throw new Error(`Сборка образов завершилась с кодом ${status}`);
  for (const [label, script] of operationsSteps) {
    runStep(label, bash, [script], env);
  }
  console.log('\nИзолированные production-сценарии пройдены.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(`Ошибка check-operations: ${error.message}`);
    process.exitCode = 1;
  }
}
