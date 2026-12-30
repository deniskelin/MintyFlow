import { strict as assert } from 'node:assert';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { retainedCleanup } from './retained-cleanup.mjs';
import { cleanup } from './worktree-cleanup.mjs';
import { git, records, registerManaged } from './managed-worktree.mjs';
import { worktreePlan } from './worktree.mjs';

function fixture(t, managed = true) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'minty cleanup ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => git(root, ...args);
  run('init', '-b', 'main');
  run('config', 'user.name', 'Local test');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'commit.gpgsign', 'false');
  run('remote', 'add', 'origin', 'git@github.com:example/demo.git');
  writeFileSync(join(root, '.gitignore'), '.worktrees/\n.env\nnode_modules/\n.local/\n');
  run('add', '.gitignore');
  run('commit', '-m', 'base');
  const target = worktreePlan('codex/demo', root);
  const { path, branch } = target;
  run('worktree', 'add', '-b', branch, path);
  if (managed) registerManaged(root, target);
  for (const name of ['one', 'two']) {
    writeFileSync(join(path, name), name);
    git(path, 'add', name);
    git(path, 'commit', '-m', name);
  }
  run('merge', '--squash', branch);
  run('commit', '-m', 'squash');
  const repo = { full_name: 'example/demo' };
  const pr = {
    number: 7,
    state: 'closed',
    merged: true,
    merged_at: '2026-01-01',
    merge_commit_sha: run('rev-parse', 'main'),
    base: { ref: 'main', repo },
    head: { ref: branch, repo, sha: run('rev-parse', branch) },
  };
  assert.notEqual(pr.merge_commit_sha, pr.head.sha);
  const invoke = (mode = '--apply', gh = () => JSON.stringify(pr)) => cleanup(root, ['7', mode], gh);
  return { root, path, branch, run, pr, invoke };
}

test('dry-run preserves HEAD, squash cleanup retains pnpm junction and external content', (t) => {
  const { path, root, branch, run, invoke, pr } = fixture(t);
  const modules = join(path, 'node_modules');
  mkdirSync(modules);
  const external = join(root, 'external');
  mkdirSync(external);
  writeFileSync(join(external, 'sentinel'), 'safe');
  symlinkSync(external, join(modules, 'link'), 'junction');
  writeFileSync(join(modules, 'unknown'), 'safe');
  invoke('--dry-run');
  assert.equal(run('rev-parse', branch), pr.head.sha);
  assert.ok(existsSync(modules));
  invoke();
  assert.equal(records(root).length, 1);
  assert.equal(run('branch', '--list', branch), '');
  assert.ok(!existsSync(path));
  assert.equal(readFileSync(join(external, 'sentinel'), 'utf8'), 'safe');
  const [retained] = readdirSync(join(root, '.worktrees'));
  assert.match(retained, /^\.retained-/);
  assert.equal(readFileSync(join(root, '.worktrees', retained, 'node_modules', 'unknown'), 'utf8'), 'safe');
  assert.equal(run('rev-parse', 'HEAD'), pr.merge_commit_sha);
  const [item] = retainedCleanup(root, []);
  assert.equal(item.size, 4);
  assert.throws(() => retainedCleanup(root, ['../unsafe', '--apply']));
  writeFileSync(join(item.path, 'extra'), 'safe');
  assert.throws(() => retainedCleanup(root, [item.name, '--apply']));
  rmSync(join(item.path, 'extra'));
  retainedCleanup(root, [item.name, '--apply']);
  assert.ok(!existsSync(item.path));
  assert.equal(readFileSync(join(external, 'sentinel'), 'utf8'), 'safe');
});

test('rejects unregistered worktree', (t) => {
  const { invoke, path } = fixture(t, false);
  assert.throws(() => invoke(), /mintyflow-managed/);
  assert.ok(existsSync(path));
});

test('reports stale worktree HEAD with path, expected commit and sync hint', (t) => {
  const { invoke, path, pr } = fixture(t);
  const actual = pr.head.sha;
  const expected = pr.merge_commit_sha;
  pr.head.sha = expected;
  assert.throws(
    () => invoke(),
    (error) =>
      error.message.includes(path) &&
      error.message.includes(actual) &&
      error.message.includes(expected) &&
      /синхронизируйте чистый worktree/.test(error.message),
  );
});

test('Directory not empty leaves the branch and remaining files intact', (t) => {
  const { root, path, branch, pr, run } = fixture(t);
  function failRemove(...args) {
    assert.deepEqual(args, [root, 'worktree', 'remove', '--', path]);
    writeFileSync(join(path, 'late'), 'keep');
    throw new Error('Directory not empty');
  }
  assert.throws(() => cleanup(root, ['7', '--apply'], () => JSON.stringify(pr), failRemove), /Directory not empty/);
  assert.equal(run('rev-parse', branch), pr.head.sha);
  assert.equal(readFileSync(join(path, 'late'), 'utf8'), 'keep');
});

test('a concurrent ref change after removal survives compare-and-delete', (t) => {
  const { root, branch, pr, run } = fixture(t);
  function race(...args) {
    if (args[1] === 'update-ref') run('update-ref', 'refs/heads/' + branch, pr.merge_commit_sha);
    return git(...args);
  }
  assert.throws(() => cleanup(root, ['7', '--apply'], () => JSON.stringify(pr), race), /update-ref/);
  assert.equal(run('rev-parse', branch), pr.merge_commit_sha);
});

test('protects current worktree, main and changed remotes', (t) => {
  const { path, invoke, run, pr } = fixture(t);
  const cwd = process.cwd();
  try {
    process.chdir(path);
    assert.throws(() => invoke(), /Текущая/);
  } finally {
    process.chdir(cwd);
  }
  pr.head.ref = 'main';
  assert.throws(() => invoke(), /префиксом/);
  pr.head.ref = 'codex/demo';
  run('remote', 'set-url', 'origin', 'https://github.com/other/example.git');
  pr.head.repo.full_name = 'other/example';
  assert.throws(() => invoke(), /регистрации/);
  assert.ok(existsSync(path));
});

test('confirmed merge automatically removes the managed worktree', (t) => {
  const { path, invoke, pr } = fixture(t);
  pr.state = 'open';
  pr.merged = false;
  invoke('--merge', (command) => {
    if (command === 'api') return JSON.stringify(pr);
    pr.state = 'closed';
    pr.merged = true;
  });
  assert.ok(!existsSync(path));
});

test('rejects fork, wrong base, unmerged PR, mismatched SHA and locked worktree', (t) => {
  const { invoke, path, run, pr } = fixture(t);
  for (const [object, key, value] of [
    [pr.head, 'repo', null],
    [pr.base, 'ref', 'release'],
    [pr, 'merged', false],
    [pr.head, 'sha', pr.merge_commit_sha],
  ]) {
    const saved = object[key];
    object[key] = value;
    assert.throws(() => invoke());
    object[key] = saved;
  }
  run('worktree', 'lock', path);
  assert.throws(() => invoke(), /locked/);
  assert.ok(existsSync(path));
});

test('ignored and unknown files, links, tracked changes and index flags prevent removal', (t) => {
  const { invoke, path, root } = fixture(t);
  for (const name of ['.env', 'note']) {
    writeFileSync(join(path, name), 'private');
    assert.throws(() => invoke(), /Неизвестный/);
    rmSync(join(path, name));
  }
  symlinkSync(root, join(path, 'node_modules'), 'junction');
  assert.throws(() => invoke(), /ссылка/);
  rmSync(join(path, 'node_modules'));
  git(path, 'update-index', '--assume-unchanged', 'one');
  assert.throws(() => invoke(), /индекс/);
  git(path, 'update-index', '--no-assume-unchanged', 'one');
  writeFileSync(join(path, 'one'), 'dirty');
  assert.throws(() => invoke(), /Изменения/);
  git(path, 'add', 'one');
  assert.throws(() => invoke(), /Изменения/);
  assert.equal(readFileSync(join(path, 'one'), 'utf8'), 'dirty');
});

test('merge pins HEAD, waits for confirmation and rechecks the worktree', (t) => {
  const { invoke, path, pr } = fixture(t);
  pr.state = 'open';
  pr.merged = false;
  const gh = (...args) => {
    if (args[0] === 'api') return JSON.stringify(pr);
    assert.deepEqual(args, [
      'pr',
      'merge',
      '7',
      '--repo',
      'github.com/example/demo',
      '--squash',
      '--match-head-commit',
      pr.head.sha,
    ]);
  };
  assert.throws(() => invoke('--merge', gh), /подтверждения/);
  assert.throws(
    () =>
      invoke('--merge', (...args) => {
        const value = gh(...args);
        if (args[0] === 'pr') {
          pr.state = 'closed';
          pr.merged = true;
          writeFileSync(join(path, '.env'), 'private');
        }
        return value;
      }),
    /Неизвестный/,
  );
  assert.ok(existsSync(path));
});

test('external cleanup requires the exact linked path and retains generated outputs', (t) => {
  const { root, path, run, pr } = fixture(t, false);
  const dest = join(root, 'external-worktree');
  run('worktree', 'move', path, dest);
  const invoke = (p, mode) => cleanup(root, ['7', '--external', p, mode], () => JSON.stringify(pr));
  assert.throws(() => invoke(path, '--apply'));
  assert.throws(() => invoke(dest, '--merge'));
  mkdirSync(join(dest, '.local', 'checks'), { recursive: true });
  mkdirSync(join(dest, 'node_modules'));
  writeFileSync(join(dest, '.local', 'ci-watch.log'), 'log');
  writeFileSync(join(dest, '.local', 'docker-build.log'), 'log');
  writeFileSync(join(dest, '.env'), 'private');
  assert.throws(() => invoke(dest, '--apply'));
  rmSync(join(dest, '.env'));
  invoke(dest, '--dry-run');
  assert.ok(existsSync(dest));
  invoke(dest, '--apply');
  assert.ok(!existsSync(dest));
  const [item] = retainedCleanup(root, []);
  assert.ok(existsSync(join(item.path, '.local__checks')));
  assert.equal(readFileSync(join(item.path, '.local__docker-build.log'), 'utf8'), 'log');
  run('remote', 'set-url', 'origin', 'https://github.com/other/demo.git');
  assert.throws(() => retainedCleanup(root, [item.name, '--apply']));
  assert.ok(existsSync(item.path));
});
