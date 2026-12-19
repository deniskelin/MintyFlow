import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPnpm } from './pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const fastChecks = [
  ['Сборка ядра', ['--filter', '@mintyflow/core', 'build']],
  ['Тесты ядра', ['--filter', '@mintyflow/core', 'test']],
  ['Сборка контрактов', ['--filter', '@mintyflow/contracts', 'build']],
  ['Тесты контрактов', ['--filter', '@mintyflow/contracts', 'test']],
  ['Тесты веб-клиента', ['--filter', '@mintyflow/web', 'test']],
  ['Тесты хранилища API', ['--filter', '@mintyflow/api', 'exec', 'vitest', 'run', 'test/storage.test.ts']],
  ['Форматирование, ESLint и типы', ['lint']],
  ['Типы TypeScript', ['typecheck']],
];

function main() {
  for (const [label, args] of fastChecks) {
    console.log(`\n== ${label}`);
    const result = runPnpm(args, { cwd: root, stdio: 'inherit', env: process.env });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Шаг «${label}» завершился с кодом ${result.status}`);
  }
  console.log('\nБыстрые локальные проверки пройдены. Полный набор: mise run test и pnpm e2e.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка быстрых проверок: ${error.message}`);
    process.exitCode = 1;
  }
}
