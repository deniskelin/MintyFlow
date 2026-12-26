import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanupMergedWorktrees } from './cleanup-merged-worktrees.mjs';
import { git } from './managed-worktree.mjs';

function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'minty cleanup ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => git(root, ...args);
  run('init', '-b', 'main');
  run('config', 'user.name', 'Local test');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'commit.gpgsign', 'false');
  run('remote', 'add', 'origin', 'git@github.com:example/demo.git');
  writeFileSync(join(root, '.gitignore'), '.worktrees/\n');
  run('add', '.gitignore');
  run('commit', '-m', 'base');
  const branch = 'opencode/demo';
  const path = join(root, '.worktrees', 'demo');
  run('worktree', 'add', '-b', branch, path);
  writeFileSync(join(path, 'one'), 'one');
  git(path, 'add', 'one');
  git(path, 'commit', '-m', 'one');
  const head = run('rev-parse', branch);
  return { root, path, branch, head, run };
}

function gh(pr) {
  return () => JSON.stringify([pr]);
}

test('cleanup-merged-worktrees в dry-run только показывает, а с --apply удаляет worktree и ветку', (t) => {
  const { root, path, branch, head, run } = fixture(t);
  const pr = { number: 12, baseRefName: 'main', headRefName: branch, headRefOid: head, mergedAt: '2026-01-01' };
  const dry = cleanupMergedWorktrees(root, [], gh(pr));
  assert.equal(dry.apply, false);
  assert.deepEqual(dry.removed, [{ number: 12, branch, path, sha: head }]);
  assert.equal(existsSync(path), true);
  assert.ok(run('branch', '--list', branch));
  const applied = cleanupMergedWorktrees(root, ['--apply'], gh(pr));
  assert.equal(applied.apply, true);
  assert.deepEqual(applied.removed, [{ number: 12, branch, path, sha: head }]);
  assert.equal(existsSync(path), false);
  assert.equal(run('branch', '--list', branch), '');
  const again = cleanupMergedWorktrees(root, ['--apply'], gh(pr));
  assert.deepEqual(again.removed, []);
});

test('cleanup-merged-worktrees пропускает грязные worktree и чужие/неслитые ветки', (t) => {
  const { root, path, branch, head, run } = fixture(t);
  writeFileSync(join(path, 'dirty.txt'), 'dirty');
  const dirty = cleanupMergedWorktrees(
    root,
    ['--apply'],
    gh({ number: 12, baseRefName: 'main', headRefName: branch, headRefOid: head, mergedAt: '2026-01-01' }),
  );
  assert.equal(dirty.removed.length, 0);
  assert.match(dirty.skipped.join('\n'), /незакоммиченные/);
  assert.equal(existsSync(path), true);
  rmSync(join(path, 'dirty.txt'));
  run('worktree', 'lock', '--reason', 'busy', path);
  const locked = cleanupMergedWorktrees(
    root,
    ['--apply'],
    gh({ number: 14, baseRefName: 'main', headRefName: branch, headRefOid: head, mergedAt: '2026-01-01' }),
  );
  assert.equal(locked.removed.length, 0);
  assert.match(locked.skipped.join('\n'), /заблокирована/);
  assert.equal(existsSync(path), true);
  run('worktree', 'unlock', path);
  const foreign = cleanupMergedWorktrees(
    root,
    ['--apply'],
    gh({ number: 13, baseRefName: 'release', headRefName: branch, headRefOid: head, mergedAt: '2026-01-01' }),
  );
  assert.equal(foreign.removed.length, 0);
  assert.match(foreign.skipped.join('\n'), /нет подтверждённого merged PR/);
  assert.throws(() => cleanupMergedWorktrees(root, ['--bogus'], gh({})), /Использование/);
});

test('bulk cleanup skips ignored files', (t) => {
  const { root, path, branch, head } = fixture(t);
  writeFileSync(join(path, '.worktrees'), 'ignored');
  writeFileSync(join(root, '.git', 'info', 'exclude'), '/.worktrees\n');
  const result = cleanupMergedWorktrees(
    root,
    ['--apply'],
    gh({ number: 7, baseRefName: 'main', headRefName: branch, headRefOid: head, mergedAt: '2026-01-01' }),
  );
  assert.match(result.skipped.join(' '), /игнорируемые/);
  assert.ok(existsSync(path));
});
