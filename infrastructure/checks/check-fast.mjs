import { openSync, closeSync, writeSync, mkdirSync, fstatSync, readSync } from 'node:fs';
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
  ['Сборка веб-клиента и бюджет', ['--filter', '@mintyflow/web', 'build']],
  ['Подготовка Prisma для тестов API', ['run', 'prepare:api']],
  ['Тесты модулей API', ['--filter', '@mintyflow/api', 'test:unit']],
  ['Тесты скриптов без Docker', ['run', 'test:scripts:fast']],
  ['Форматирование и ESLint', ['lint']],
  ['Типы TypeScript', ['typecheck']],
];

function main() {
  const quiet = process.argv.slice(2).includes('--quiet');
  let fd;
  if (quiet) {
    const dir = resolve(root, '.local/checks');
    mkdirSync(dir, { recursive: true });
    const path = resolve(dir, 'fast-' + Date.now() + '-' + process.pid + '.log');
    fd = openSync(path, 'wx+', 0o600);
    console.log('Полный лог — ' + path);
  }
  try {
    for (const [label, args] of fastChecks) {
      const header = '\n== ' + label;
      if (quiet) writeSync(fd, header + '\n');
      else console.log(header);
      const offset = quiet ? fstatSync(fd).size : 0;
      const start = Date.now();
      const result = runPnpm(args, { cwd: root, stdio: quiet ? ['ignore', fd, fd] : 'inherit', env: process.env });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        if (quiet) {
          const end = fstatSync(fd).size;
          const tail = Buffer.alloc(Math.min(4000, end - offset));
          readSync(fd, tail, 0, tail.length, end - tail.length);
          console.error(tail.toString().trimEnd().split('\n').slice(-40).join('\n'));
        }
        throw new Error('Шаг «' + label + '» завершился с кодом ' + (result.signal ?? result.status));
      }
      if (quiet) console.log('✓ ' + label + ' ' + ((Date.now() - start) / 1000).toFixed(1) + ' с');
    }
    console.log(
      quiet
        ? fastChecks.length + '/' + fastChecks.length + ' пройдено'
        : '\nБыстрые локальные проверки пройдены. Полный набор: mise run test и pnpm e2e.',
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка быстрых проверок: ${error.message}`);
    process.exitCode = 1;
  }
}
