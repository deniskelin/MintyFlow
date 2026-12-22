import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const bash =
  process.platform === 'win32' && existsSync('C:\\Program Files\\Git\\bin\\bash.exe')
    ? 'C:\\Program Files\\Git\\bin\\bash.exe'
    : 'bash';

function run(label, command, args, env = {}) {
  console.log(`\n== ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Шаг «${label}» завершился с кодом ${result.status}`);
}

export function composeChecks() {
  const env = { MINTYFLOW_HOST: 'localhost' };
  return [
    ['docker', ['compose', 'config', '--quiet'], env],
    [
      'docker',
      ['compose', '-f', 'compose.yaml', '-f', 'compose.images.yaml', 'config', '--quiet'],
      { ...env, MINTYFLOW_VERSION: 'v0.1.0' },
    ],
    [
      'docker',
      [
        'compose',
        '-f',
        'compose.yaml',
        '-f',
        'infrastructure/compose/compose.restore.yaml',
        '--profile',
        'maintenance',
        '--profile',
        'backup',
        'config',
        '--quiet',
      ],
      env,
    ],
    ...[
      'infrastructure/compose/compose.dev.yaml',
      'compose.https.yaml',
      'compose.external.yaml',
      'infrastructure/compose/compose.test.yaml',
    ].map((file) => ['docker', ['compose', '-f', 'compose.yaml', '-f', file, 'config', '--quiet'], env]),
  ];
}

function main() {
  run('doctor', process.execPath, ['infrastructure/checks/doctor.mjs']);
  for (const [index, [command, args, env]] of composeChecks().entries()) {
    run(`Конфигурация Compose ${index + 1}`, command, args, env);
  }
  run('Форматирование, ESLint и типы', 'mise', ['run', 'lint']);
  run('Закреплённые SHA GitHub Actions', process.execPath, ['infrastructure/checks/actions.mjs']);
  run('Политика документации', process.execPath, ['infrastructure/checks/docs-policy.mjs']);
  run('Синтаксис workflow GitHub Actions', 'actionlint', ['-color']);
  run('Ядро, API, миграции PostgreSQL и PWA', 'mise', ['run', 'test']);
  run('Обнаружение расхождений серверных файлов', bash, ['infrastructure/production/test-bundle.sh']);
  run('Изолированный продакшен и миграции', bash, ['infrastructure/production/test.sh']);
  run('Мониторинг и оповещения', bash, ['infrastructure/production/monitor.test.sh']);
  run('Ротация и восстановление резервной копии', 'mise', ['run', 'test-backup']);
  run('Сценарий обновления', process.execPath, [
    '--test',
    'infrastructure/release/update.test.mjs',
    'infrastructure/release/publish.test.mjs',
  ]);
  run('Скрипты проверки установки', process.execPath, [
    '--test',
    'infrastructure/checks/actions.test.mjs',
    'infrastructure/checks/ops.test.mjs',
    'infrastructure/checks/smoke.test.mjs',
    'infrastructure/checks/monitor.test.mjs',
  ]);
  console.log('\nЛокальные проверки пройдены. Браузерные сценарии: mise run test-e2e.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка check: ${error.message}`);
    process.exitCode = 1;
  }
}
