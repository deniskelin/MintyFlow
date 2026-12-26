import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, repository } from './managed-worktree.mjs';

const BRANCH = 'branch refs/heads/';

function parseWorktrees(output) {
  return output
    .split('\0\0')
    .filter(Boolean)
    .map((block) => {
      const [path, ...fields] = block.split('\0');
      return { path: resolve(path.slice('worktree '.length)), fields };
    });
}

function ghCli(...args) {
  const result = execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 30_000,
  });
  return JSON.parse(result);
}

function parseGh(raw) {
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

export function cleanupMergedWorktrees(root, args = [], gh = ghCli, run = git) {
  const apply = args.includes('--apply');
  const unknown = args.filter((arg) => arg !== '--apply');
  if (unknown.length) throw new Error('Использование: cleanup-merged-worktrees [--apply]');
  const repo = repository(root, run);
  const worktrees = parseWorktrees(run(root, 'worktree', 'list', '--porcelain', '-z'));
  const mainPath = worktrees[0]?.path ?? resolve(root);
  const current = resolve(run(root, 'rev-parse', '--show-toplevel'));
  const removed = [];
  const skipped = [];
  for (const worktree of worktrees.slice(1)) {
    const field = worktree.fields.find((item) => item.startsWith(BRANCH));
    if (!field) {
      skipped.push(`${worktree.path}: detached HEAD`);
      continue;
    }
    const branch = field.slice(BRANCH.length);
    if (worktree.fields.some((item) => item === 'locked' || item.startsWith('locked '))) {
      skipped.push(`${worktree.path} (${branch}): worktree заблокирована`);
      continue;
    }
    if (worktree.path === current) {
      skipped.push(
        `${worktree.path} (${branch}): текущая worktree — запустите из основной копии после закрытия сессии`,
      );
      continue;
    }
    let sha;
    try {
      sha = run(mainPath, 'rev-parse', `refs/heads/${branch}`);
    } catch {
      skipped.push(`${worktree.path} (${branch}): локальная ветка не найдена`);
      continue;
    }
    if (run(worktree.path, 'status', '--porcelain', '--untracked-files=normal')) {
      skipped.push(`${worktree.path} (${branch}): есть незакоммиченные или неотслеживаемые файлы`);
      continue;
    }
    if (run(worktree.path, 'status', '--porcelain', '--ignored=matching', '--untracked-files=normal')) {
      skipped.push(worktree.path + ': есть игнорируемые файлы, используйте адресную worktree-cleanup');
      continue;
    }
    let prs;
    try {
      prs = parseGh(
        gh(
          'pr',
          'list',
          '--repo',
          repo,
          '--head',
          branch,
          '--state',
          'merged',
          '--limit',
          '1',
          '--json',
          'number,baseRefName,headRefName,headRefOid,mergedAt',
        ),
      );
    } catch (error) {
      skipped.push(`${worktree.path} (${branch}): не удалось проверить PR (${error.message})`);
      continue;
    }
    const pr = Array.isArray(prs) ? prs[0] : null;
    if (!pr || pr.baseRefName !== 'main' || pr.headRefName !== branch || pr.headRefOid !== sha) {
      skipped.push(`${worktree.path} (${branch}): нет подтверждённого merged PR в main для HEAD ${sha}`);
      continue;
    }
    const item = { number: pr.number, branch, path: worktree.path, sha };
    if (!apply) {
      removed.push(item);
      continue;
    }
    try {
      run(mainPath, 'worktree', 'remove', worktree.path);
      run(mainPath, 'update-ref', '-d', `refs/heads/${branch}`, sha);
      removed.push(item);
    } catch (error) {
      skipped.push(`${worktree.path} (${branch}): ошибка удаления (${error.message})`);
    }
  }
  return { apply, removed, skipped };
}

function main() {
  const root = resolve(process.cwd());
  const result = cleanupMergedWorktrees(root, process.argv.slice(2));
  console.log(result.apply ? 'Удалены worktree и локальные ветки:' : 'Будут удалены (dry-run, добавьте --apply):');
  for (const item of result.removed) {
    console.log(`- ${item.path} (${item.branch}, PR #${item.number})`);
  }
  if (!result.removed.length) console.log('- нет');
  if (result.skipped.length) {
    console.log('Пропущены:');
    for (const message of result.skipped) console.log(`- ${message}`);
  }
  if (!result.apply && result.removed.length) console.log('Запускайте после закрытия сессий в удаляемых worktree.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
