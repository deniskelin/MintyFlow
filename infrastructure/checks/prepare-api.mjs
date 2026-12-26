import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPnpm } from './pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STAMP_NAME = '.prepare-api-digest';

function collectFiles(path, files = []) {
  if (!existsSync(path)) return files;
  const stats = statSync(path);
  if (stats.isDirectory()) {
    for (const entry of readdirSync(path).sort()) collectFiles(join(path, entry), files);
  } else if (stats.isFile()) {
    files.push(path);
  }
  return files;
}

function prismaInputs(repoRoot) {
  const apiRoot = resolve(repoRoot, 'apps/api');
  return [
    ...collectFiles(join(apiRoot, 'prisma')),
    join(apiRoot, 'prisma.config.ts'),
    join(apiRoot, 'package.json'),
  ].filter((path) => existsSync(path));
}

function prismaDigest(repoRoot) {
  const hash = createHash('sha256');
  for (const path of prismaInputs(repoRoot)) {
    const name = relative(repoRoot, path).split(sep).join('/');
    hash.update(name);
    hash.update('\0');
    hash.update(readFileSync(path));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function stampPath(repoRoot) {
  return resolve(repoRoot, 'apps/api/src/generated/prisma', STAMP_NAME);
}

export function prismaClientState(repoRoot) {
  const client = resolve(repoRoot, 'apps/api/src/generated/prisma/client.ts');
  const digest = prismaDigest(repoRoot);
  const stamp = stampPath(repoRoot);
  const clientExists = existsSync(client);
  const recorded = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '';
  return {
    clientExists,
    digest,
    upToDate: clientExists && recorded === digest,
  };
}

export function markPrismaGenerated(repoRoot, digest = prismaDigest(repoRoot)) {
  const stamp = stampPath(repoRoot);
  mkdirSync(dirname(stamp), { recursive: true });
  writeFileSync(stamp, `${digest}\n`);
}

function main() {
  const state = prismaClientState(root);
  if (state.upToDate) return;

  console.log(
    state.clientExists
      ? 'Prisma-клиент устарел (изменились схема или миграции) — генерирую перед проверкой lint/typecheck...'
      : 'Prisma-клиент не найден — генерирую перед проверкой lint/typecheck...',
  );
  const result = runPnpm(['--filter', '@mintyflow/api', 'exec', 'prisma', 'generate'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error || result.status !== 0) {
    console.error(
      'Не удалось сгенерировать Prisma-клиент. Выполните вручную: pnpm --filter @mintyflow/api exec prisma generate',
    );
    process.exitCode = result.status || 1;
    return;
  }
  markPrismaGenerated(root, state.digest);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
