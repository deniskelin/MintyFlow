import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export function git(cwd, ...args) {
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_NAMESPACE']) {
    if (process.env[key]) throw new Error(`Уберите переопределение ${key}`);
  }
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\r?\n$/, '');
}

export function records(root) {
  return git(root, 'worktree', 'list', '--porcelain', '-z')
    .split('\0\0')
    .filter(Boolean)
    .map((block) => {
      const [path, ...fields] = block.split('\0');
      return { path: resolve(path.slice('worktree '.length)), fields };
    });
}

export function directory(path) {
  if (!lstatSync(path).isDirectory() || relative(path, realpathSync.native(path))) {
    throw new Error(`Ожидался каталог без ссылок: ${path}`);
  }
}

function file(path) {
  if (!lstatSync(path).isFile()) throw new Error(`Ожидался обычный файл: ${path}`);
  return readFileSync(path, 'utf8').replace(/\r?\n$/, '');
}

export function managedRoot(root, target) {
  directory(root);
  if (relative(root, records(root)[0].path) || relative(join(root, '.worktrees'), dirname(target.path))) {
    throw new Error('Выполняйте из основной копии с каталогом .worktrees');
  }
  directory(join(root, '.git'));
  const parent = dirname(target.path);
  if (lstatSync(parent, { throwIfNoEntry: false })) directory(parent);
}

function marker(root, target, external = false) {
  if (!external) managedRoot(root, target);
  directory(target.path);
  const pointer = join(target.path, '.git');
  const line = file(pointer);
  const admin = resolve(target.path, line.slice('gitdir: '.length));
  const parent = join(root, '.git', 'worktrees');
  if (!line.startsWith('gitdir: ') || relative(parent, dirname(admin))) throw new Error('Чужая worktree');
  directory(parent);
  directory(admin);
  if (relative(join(root, '.git'), resolve(admin, file(join(admin, 'commondir')))))
    throw new Error('Чужой commondir');
  if (relative(pointer, resolve(admin, file(join(admin, 'gitdir')))))
    throw new Error('Неверная обратная ссылка Git');
  return join(admin, 'mintyflow-managed.json');
}

export function repository(root, run = git) {
  const origin = run(root, 'remote', 'get-url', 'origin');
  const repo =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
      origin,
    )?.[1];
  if (!repo) throw new Error('Нужен origin на github.com');
  return repo;
}

function registration(root, target) {
  return JSON.stringify({ ...target, repo: repository(root) });
}

export function registerManaged(root, target) {
  writeFileSync(marker(root, target), registration(root, target), { flag: 'wx' });
}

export function verifyExternal(root, target) {
  directory(root);
  directory(join(root, '.git'));
  if (relative(root, records(root)[0].path) || !relative(root, target.path))
    throw new Error('Запустите из основной копии для отдельной worktree');
  if (lstatSync(marker(root, target, true), { throwIfNoEntry: false }))
    throw new Error('Для managed-копии уберите --external');
}

export function verifyManaged(root, target) {
  if (file(marker(root, target)) !== registration(root, target)) throw new Error('Нет регистрации worktree');
}
