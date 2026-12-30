import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { managedRoot, registerManaged, repository } from './managed-worktree.mjs';
import { installDependencies } from './pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function worktreePlan(branch, repoRoot = root) {
  const match = /^([a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._-]*)$/.exec(String(branch ?? '').trim());
  if (!match) {
    throw new Error(
      'Укажите ветку с префиксом харнесса: opencode/<задача>, codex/<задача>, claude/<задача> или feature/<задача>.',
    );
  }
  return {
    branch: `${match[1]}/${match[2]}`,
    path: resolve(repoRoot, '.worktrees', match[2]),
  };
}

export function workspaceRoot(repoRoot = root) {
  const absolute = resolve(repoRoot);
  const parsed = parse(absolute);
  const segments = absolute
    .slice(parsed.root.length)
    .split(/[\\/]+/)
    .filter(Boolean);
  const marker = segments.indexOf('.worktrees');
  if (marker >= 0) return resolve(parsed.root, ...segments.slice(0, marker));
  return absolute;
}

function git(args, options = {}) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
  return {
    ok: result.status === 0 && !result.error,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  };
}

export function createWorktree(
  branch,
  { repoRoot = root, managed = false, run = git, install = installDependencies, log = console.log } = {},
) {
  const target = worktreePlan(branch, repoRoot);
  const call = (args, options = {}) => run(args, { cwd: repoRoot, ...options });
  if (managed) {
    managedRoot(root, target);
    repository(root);
  }
  const fetched = call(['fetch', 'origin', 'main'], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (!fetched.ok) {
    throw new Error('Не удалось обновить origin/main. Проверьте сеть или прокси из AGENTS.md и повторите команду.');
  }
  if (existsSync(target.path)) throw new Error(`Worktree уже существует: ${target.path}`);
  if (call(['show-ref', '--verify', '--quiet', `refs/heads/${target.branch}`]).ok) {
    throw new Error(`Ветка ${target.branch} уже существует.`);
  }
  const added = call(['worktree', 'add', target.path, '-b', target.branch, 'origin/main'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (!added.ok) throw new Error('Не удалось создать worktree.');
  mkdirSync(resolve(target.path, '.local'), { recursive: true });
  if (managed) registerManaged(root, target);
  install(target.path);
  log(`Worktree создан: ${target.path} (ветка ${target.branch} от актуального origin/main).`);
  return target;
}

function main() {
  const [branch, option, ...extra] = process.argv.slice(2);
  if (extra.length || (option && option !== '--managed')) throw new Error('Ожидается <ветка> [--managed]');
  if (!branch) {
    console.error('Использование: mise run worktree -- opencode/<задача>');
    process.exitCode = 1;
    return;
  }
  const current = git(['rev-parse', '--show-toplevel']);
  if (!current.ok) throw new Error('Не удалось определить корень текущей worktree.');
  createWorktree(branch, { repoRoot: workspaceRoot(current.stdout), managed: !!option });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка worktree: ${error.message}`);
    process.exitCode = 1;
  }
}
