import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { directory, records, repository } from './managed-worktree.mjs';

const retainedFiles = new Set(['.local__ci-watch.log', '.local__docker-build.log']);
const valid = /^\.retained-[a-zA-Z0-9]{6}$/;
function identity(path) {
  directory(path);
  const stat = lstatSync(path, { bigint: true });
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
}

// Реестр принадлежит основной копии. Данные в самих сохранённых каталогах недоверенные.
export function registerRetained(root, path, details) {
  const registry = join(root, '.git', 'mintyflow-retained');
  mkdirSync(registry, { recursive: true });
  directory(registry);
  const entry = { ...details, path, identity: identity(path) };
  writeFileSync(join(registry, basename(path)), JSON.stringify(entry), { flag: 'wx' });
}

function bytes(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) throw new Error('Особый файл: ' + path);
  return readdirSync(path).reduce((sum, name) => sum + bytes(join(path, name)), 0);
}

export function retainedCleanup(root, args) {
  const [id, mode = '--dry-run', ...extra] = args.length === 1 && args[0] === '--dry-run' ? [] : args;
  if (extra.length || (id !== undefined && !valid.test(id)) || !['--dry-run', '--apply'].includes(mode))
    throw new Error('retained-cleanup [<.retained-ID> [--dry-run|--apply]]');
  const trees = records(root);
  if (relative(root, trees[0].path)) throw new Error('Запустите из основной копии');
  const registry = join(root, '.git', 'mintyflow-retained');
  if (!id && !lstatSync(registry, { throwIfNoEntry: false })) return [];
  directory(registry);
  const repo = repository(root);
  return (id ? [id] : readdirSync(registry)).map((name) => {
    if (!valid.test(name)) throw new Error('Неизвестная запись реестра');
    const file = join(registry, name);
    if (!lstatSync(file).isFile()) throw new Error('Проверьте запись реестра');
    const entry = JSON.parse(readFileSync(file, 'utf8'));
    const { path, outputs } = entry;
    if (
      entry.repo !== repo ||
      basename(path) !== name ||
      resolve(path) !== path ||
      identity(path) !== entry.identity ||
      trees.some((tree) => tree.path === path || tree.path.startsWith(path + sep)) ||
      JSON.stringify(readdirSync(path).sort()) !== JSON.stringify(outputs.sort())
    )
      throw new Error('Изменились каталог или принадлежность: ' + name);
    for (const dir of outputs) {
      if (retainedFiles.has(dir) && lstatSync(join(path, dir)).isFile()) continue;
      directory(join(path, dir));
    }
    const size = bytes(path);
    console.log(mode, name, 'PR #' + entry.number, size, 'байт', path, outputs.join(', '));
    if (mode === '--apply') {
      if (identity(path) !== entry.identity) throw new Error('Подмена каталога');
      // rm удаляет сами ссылки, не переходит по junction и симлинкам.
      rmSync(path, { recursive: true });
      unlinkSync(file);
    }
    return { name, size, path };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!retainedCleanup(resolve(import.meta.dirname, '../..'), process.argv.slice(2)).length)
      console.log('Сохранённых каталогов нет');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
