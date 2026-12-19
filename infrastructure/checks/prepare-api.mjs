import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPnpm } from './pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const client = resolve(root, 'apps/api/src/generated/prisma/client.ts');

if (!existsSync(client)) {
  console.log('Prisma-клиент не найден — генерирую перед проверкой lint/typecheck...');
  const result = runPnpm(['--filter', '@mintyflow/api', 'exec', 'prisma', 'generate'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error || result.status !== 0) {
    console.error(
      'Не удалось сгенерировать Prisma-клиент. Выполните вручную: pnpm --filter @mintyflow/api exec prisma generate',
    );
    process.exitCode = result.status || 1;
  }
}
