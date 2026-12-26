import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, realpathSync, renameSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, records, repository, verifyExternal, verifyManaged } from './managed-worktree.mjs';
import { registerRetained } from './retained-cleanup.mjs';
import { worktreePlan } from './worktree.mjs';

const outputs = new Set(['.local/checks', 'test-results', 'playwright-report', 'apps/api/src/generated']);
for (const project of ['', 'apps/web/', 'apps/api/', 'packages/core/', 'packages/contracts/']) {
  for (const dir of ['node_modules', 'dist', 'coverage', '.turbo']) outputs.add(project + dir);
}

function inside(parent, path) {
  const part = relative(parent, path);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

// Enumerate even ignored files. Never descend into generated trees, including pnpm junctions.
function inventory(path) {
  const tracked = new Set();
  const parents = new Set();
  for (const row of git(path, 'ls-files', '-v', '--stage', '-z').split('\0').filter(Boolean)) {
    if (!/^H 100(644|755) [a-f0-9]+ 0\t/.test(row)) throw new Error('Нестандартный индекс или ссылка');
    const name = row.slice(row.indexOf('\t') + 1);
    tracked.add(name);
    for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) parents.add(name.slice(0, i));
  }
  const keep = [];
  function visit(prefix) {
    for (const entry of readdirSync(join(path, prefix))) {
      const name = prefix + entry;
      if (name === '.git') continue;
      const stat = lstatSync(join(path, name));
      if (stat.isFile() && tracked.has(name)) continue;
      if (name === '.local/ci-watch.log' && stat.isFile()) {
        git(path, 'check-ignore', '-q', '--', name);
        keep.push(name);
      } else if (stat.isDirectory() && outputs.has(name) && !parents.has(name)) {
        git(path, 'check-ignore', '-q', '--', name + '/');
        keep.push(name);
      } else if (stat.isDirectory() && (parents.has(name) || name === '.local')) visit(name + '/');
      else throw new Error(`Неизвестный файл или ссылка: ${name}`);
    }
  }
  visit('');
  return keep;
}

function inspect(root, target, sha) {
  const { path, branch } = target;
  const list = records(root);
  const ref = 'refs/heads/' + branch;
  const matches = list.filter((w) => w.fields.includes('branch ' + ref));
  if (
    matches.length !== 1 ||
    relative(path, matches[0].path) ||
    matches[0].fields.length !== 2 ||
    !matches[0].fields.includes('HEAD ' + sha) ||
    list.some((w) => w !== matches[0] && inside(path, w.path))
  ) {
    throw new Error('Проверьте путь, HEAD, locked и вложенные worktree');
  }
  for (const cwd of [process.cwd(), process.env.MISE_ORIGINAL_CWD, process.env.INIT_CWD].filter(Boolean)) {
    if (inside(path, realpathSync.native(cwd))) throw new Error('Текущая worktree');
  }
  if (target.external) verifyExternal(root, target);
  else verifyManaged(root, target);
  const keep = inventory(path);
  if (
    git(path, 'symbolic-ref', 'HEAD') !== ref ||
    git(path, 'rev-parse', 'HEAD') !== sha ||
    git(
      path,
      '-c',
      'core.fsmonitor=false',
      'status',
      '--porcelain=v1',
      '--untracked-files=no',
      '--ignore-submodules=none',
    )
  ) {
    throw new Error('Изменения в worktree или другой HEAD');
  }
  for (const state of [
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'rebase-merge',
    'rebase-apply',
    'sequencer',
    'BISECT_LOG',
    'index.lock',
  ]) {
    if (lstatSync(resolve(path, git(path, 'rev-parse', '--git-path', state)), { throwIfNoEntry: false }))
      throw new Error('Активная операция Git');
  }
  return keep;
}

function github(...args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

export function cleanup(root, args, gh = github, mutate = git) {
  const [number, ...options] = args;
  const external = options[0] === '--external';
  if (external) options.shift();
  const path = external ? options.shift() : null;
  const [mode = '--dry-run', ...extra] = options;
  if (
    (external && (!path || !isAbsolute(path) || mode === '--merge')) ||
    !/^[1-9]\d*$/.test(number) ||
    extra.length ||
    !['--dry-run', '--apply', '--merge'].includes(mode)
  ) {
    throw new Error('worktree-cleanup <номер PR> [--external <абсолютный путь>] [--dry-run|--apply|--merge]');
  }
  const repo = repository(root);
  function read() {
    const pr = JSON.parse(gh('api', '--hostname', 'github.com', `repos/${repo}/pulls/${number}`));
    if (
      String(pr.number) !== number ||
      pr.base.ref !== 'main' ||
      pr.base.repo.full_name.toLowerCase() !== repo.toLowerCase() ||
      pr.head.repo?.full_name !== pr.base.repo.full_name ||
      !/^[a-f0-9]{40}$/.test(pr.head.sha)
    )
      throw new Error('Неверный PR, fork или база');
    return pr;
  }
  let pr = read();
  const target = worktreePlan(pr.head.ref, root);
  if (external) {
    target.path = resolve(path);
    target.external = true;
  }
  const sha = pr.head.sha;
  if (mode === '--merge') {
    if (pr.state !== 'open' || pr.merged !== false) throw new Error('Ожидался открытый PR');
    inspect(root, target, sha);
    gh('pr', 'merge', number, '--repo', 'github.com/' + repo, '--squash', '--match-head-commit', sha);
    pr = read();
  }
  if (
    pr.state !== 'closed' ||
    pr.merged !== true ||
    !pr.merged_at ||
    !/^[a-f0-9]{40}$/.test(pr.merge_commit_sha) ||
    pr.head.sha !== sha ||
    pr.head.ref !== target.branch
  )
    throw new Error('Нет подтверждения merge для этого HEAD');
  const keep = inspect(root, target, sha);
  console.log(
    `${mode}: PR #${number}, ${target.branch} ${sha}, ${target.path}. Сохранить: ${keep.join(', ') || '—'}`,
  );
  if (mode === '--dry-run') return;
  if (keep.length) {
    const dest = mkdtempSync(join(dirname(target.path), '.retained-'));
    console.log('Каталоги сохраняются в', dest);
    for (const name of keep) renameSync(join(target.path, name), join(dest, name.replaceAll('/', '__')));
    registerRetained(root, dest, { number, sha, repo, outputs: keep.map((name) => name.replaceAll('/', '__')) });
    if (inspect(root, target, sha).length) throw new Error('Новые файлы во время очистки');
  }
  mutate(root, 'worktree', 'remove', '--', target.path);
  const ref = 'refs/heads/' + target.branch;
  if (
    lstatSync(target.path, { throwIfNoEntry: false }) ||
    records(root).some((w) => w.fields.includes('branch ' + ref) || !relative(w.path, target.path))
  ) {
    throw new Error('Worktree осталась, ветка сохранена');
  }
  mutate(root, 'update-ref', '--no-deref', '-d', ref, sha);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    cleanup(resolve(import.meta.dirname, '../..'), process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
