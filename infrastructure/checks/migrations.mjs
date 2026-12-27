import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../apps/api/prisma/migrations/', import.meta.url));
const legacy = readFileSync(new URL('./legacy-migrations.txt', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/);
const slug = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export function migrationName(name, now = new Date()) {
  if (!name || !slug.test(name) || name.length > 100)
    throw new Error('Укажите короткое имя миграции в snake_case.');
  return now.toISOString().replace(/\D/g, '') + '_' + randomBytes(6).toString('hex') + '_' + name;
}

export function checkMigrations(directory = root, existing = legacy) {
  const names = new Set(
    readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  for (const name of existing) if (!names.delete(name)) throw new Error('Нет прежней миграции ' + name);
  const timestamps = new Set();
  for (const name of names) {
    const match = /^(\d{17})_([0-9a-f]{12})_(.+)$/.exec(name);
    if (!match || !slug.test(match[3]) || match[3].length > 100)
      throw new Error('Неверное имя миграции ' + name + ' — используйте mise run migration.');
    const [, time] = match;
    const iso = time.replace(/^(....)(..)(..)(..)(..)(..)(...)$/, '$1-$2-$3T$4:$5:$6.$7Z');
    if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString() !== iso)
      throw new Error('Неверная дата миграции ' + name);
    if (timestamps.has(time)) throw new Error('Повторная метка времени ' + time);
    timestamps.add(time);
    const sql = readFileSync(join(directory, name, 'migration.sql'), 'utf8');
    if (!sql.trim()) throw new Error('Пустая миграция ' + name);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'check') checkMigrations();
  else if (command === 'create' && args.length === 1) {
    const name = migrationName(args[0]);
    const dir = join(root, name);
    mkdirSync(dir);
    writeFileSync(join(dir, 'migration.sql'), '', { flag: 'wx' });
    console.log(join(dir, 'migration.sql'));
  } else throw new Error('Используйте mise run migration -- <имя> или pnpm check:migrations.');
}
