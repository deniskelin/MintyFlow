import { strict as assert } from 'node:assert';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mergePr } from './merge-pr.mjs';
import { git, registerManaged } from './managed-worktree.mjs';
import { worktreePlan } from './worktree.mjs';

function fixture(t, managed = false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'minty merge ')));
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
  const branch = 'codex/demo';
  const target = worktreePlan(branch, root);
  run('worktree', 'add', '-b', branch, target.path);
  writeFileSync(join(target.path, 'one'), 'one');
  git(target.path, 'add', 'one');
  git(target.path, 'commit', '-m', 'one');
  if (managed) registerManaged(root, target);
  const head = run('rev-parse', branch);
  const repo = { full_name: 'example/demo' };
  const pr = {
    number: 7,
    title: 'feat(web): добавить иконки',
    state: 'open',
    merged: false,
    merged_at: null,
    merge_commit_sha: null,
    base: { ref: 'main', repo },
    head: { ref: branch, repo, sha: head },
  };
  return { root, path: target.path, branch, head, run, pr };
}

function mockGh(pr, calls = [], checks = [{ name: 'checks', state: 'SUCCESS' }]) {
  return (...args) => {
    calls.push(args);
    if (args[0] === 'api') return JSON.stringify(pr);
    if (args[1] === 'checks') return JSON.stringify(checks);
    if (args[0] === 'pr' && args[1] === 'merge') {
      pr.state = 'closed';
      pr.merged = true;
      pr.merged_at = '2026-01-01';
      pr.merge_commit_sha = 'f'.repeat(40);
      return '';
    }
    throw new Error('Неожиданный вызов gh: ' + args.join(' '));
  };
}

test('refuses merge from worktree with the PR branch checked out', (t) => {
  const { path, root, pr } = fixture(t);
  const calls = [];
  assert.throws(
    () => mergePr(path, ['7'], mockGh(pr, calls)),
    (error) =>
      /Ветка PR codex\/demo выписана в текущей worktree/.test(error.message) &&
      error.message.includes(`cd "${root}"`) &&
      error.message.includes('mise run merge-pr -- 7'),
  );
  assert.deepEqual(calls, [['api', '--hostname', 'github.com', 'repos/example/demo/pulls/7']]);
  assert.equal(pr.state, 'open');
});

test('merges squash from main without --delete-branch and prints managed cleanup steps', (t) => {
  const { root, path, branch, head, pr } = fixture(t, true);
  const calls = [];
  const output = [];
  const log = console.log;
  console.log = (...args) => output.push(args.join(' '));
  let result;
  try {
    result = mergePr(root, ['7'], mockGh(pr, calls));
  } finally {
    console.log = log;
  }
  assert.deepEqual(calls, [
    ['api', '--hostname', 'github.com', 'repos/example/demo/pulls/7'],
    ['pr', 'checks', '7', '--repo', 'github.com/example/demo', '--required', '--json', 'name,state'],
    ['pr', 'merge', '7', '--repo', 'github.com/example/demo', '--squash', '--match-head-commit', head],
    ['api', '--hostname', 'github.com', 'repos/example/demo/pulls/7'],
  ]);
  assert.ok(calls.flat().every((arg) => arg !== '--delete-branch'));
  assert.equal(result.sha, head);
  assert.equal(result.branch, branch);
  assert.equal(result.mergeCommitSha, 'f'.repeat(40));
  assert.equal(result.worktreePath, path);
  assert.equal(result.managed, true);
  assert.match(result.steps.join('\n'), /mise run worktree-cleanup -- 7 --dry-run/);
  assert.match(result.steps.join('\n'), /mise run worktree-cleanup -- 7 --apply/);
  assert.match(result.steps.join('\n'), /рекурсивно/);
  assert.doesNotMatch(result.steps.join('\n'), /git branch -d/);
  const text = output.join('\n');
  assert.match(text, /PR #7 слит squash-коммитом f{40}/);
  assert.match(text, /worktree-cleanup -- 7 --dry-run/);
});

test('prints Orca and manual cleanup steps for an unregistered linked worktree', (t) => {
  const { root, path, branch, head, pr } = fixture(t, false);
  const result = mergePr(root, ['7'], mockGh(pr));
  assert.equal(result.worktreePath, path);
  assert.equal(result.managed, false);
  const steps = result.steps.join('\n');
  assert.match(steps, /после завершения сессии/i);
  assert.match(steps, /orca worktree rm --worktree path:/);
  assert.match(steps, /worktree-cleanup -- 7 --external/);
  const removeRef = `git -C "${root}" update-ref -d "refs/heads/${branch}" ${head}`;
  assert.ok(steps.includes(removeRef));
  assert.ok(steps.indexOf('orca worktree rm') < steps.indexOf(removeRef));
  assert.doesNotMatch(steps, /git branch -d/);
  assert.doesNotMatch(steps, /git worktree remove/);
});

test('prints branch-only cleanup steps when no worktree holds the PR branch', (t) => {
  const { root, path, branch, head, pr } = fixture(t, false);
  git(root, 'worktree', 'remove', path);
  const result = mergePr(root, ['7'], mockGh(pr));
  assert.equal(result.worktreePath, null);
  assert.equal(result.managed, false);
  const steps = result.steps.join('\n');
  const removeRef = `git -C "${root}" update-ref -d "refs/heads/${branch}" ${head}`;
  assert.ok(steps.includes(removeRef));
  assert.doesNotMatch(steps, /git branch -d/);
  assert.doesNotMatch(steps, /orca worktree rm/);
});

test('rejects fork, wrong base, closed PR, mismatched SHA and bad arguments', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  for (const [object, key, value] of [
    [pr.head, 'repo', null],
    [pr.base, 'ref', 'release'],
    [pr, 'merged', true],
    [pr, 'state', 'closed'],
    [pr.head, 'sha', 'bad'],
  ]) {
    const saved = object[key];
    object[key] = value;
    assert.throws(() => mergePr(root, ['7'], mockGh(pr, calls)), /Неверный PR|Ожидался открытый PR/);
    object[key] = saved;
  }
  assert.throws(() => mergePr(root, ['abc'], mockGh(pr)), /merge-pr/);
  assert.throws(() => mergePr(root, ['7', '--delete-branch'], mockGh(pr)), /merge-pr/);
  assert.ok(calls.every((call) => call[0] === 'api'));
});

test('fails without confirmation and does not claim success', (t) => {
  const { root, pr } = fixture(t);
  const gh = (...args) => {
    if (args[0] === 'api') return JSON.stringify(pr);
    if (args[1] === 'checks') return JSON.stringify([{ name: 'checks', state: 'SUCCESS' }]);
    return '';
  };
  assert.throws(() => mergePr(root, ['7'], gh), /Нет подтверждения merge/);
  assert.equal(pr.state, 'open');
});

test('blocks invalid titles and missing or unsuccessful required checks before merge', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  const ok = { name: 'checks', state: 'SUCCESS' };
  for (const checks of [
    [],
    [{ ...ok, name: 'other' }],
    ...['IN_PROGRESS', 'FAILURE', 'CANCELLED', 'SKIPPED'].map((state) => [ok, { name: 'other', state }]),
  ]) {
    assert.throws(() => mergePr(root, ['7'], mockGh(pr, calls, checks)), /обязательных проверок/);
  }
  pr.title = 'Добавить иконки';
  assert.throws(() => mergePr(root, ['7'], mockGh(pr, calls)), /Conventional Commits/);
  assert.ok(!calls.some((call) => call[1] === 'merge'));
});

test('explains missing required checks and action_required release PRs', (t) => {
  const { root, pr } = fixture(t);
  const missing = (...args) => {
    if (args[0] === 'api') return JSON.stringify(pr);
    if (args[1] === 'checks') throw new Error('no checks reported on the branch');
    throw new Error('Неожиданный вызов gh: ' + args.join(' '));
  };
  assert.throws(
    () => mergePr(root, ['7'], missing),
    (error) => /нет обязательных проверок/i.test(error.message) && /RELEASE_PLEASE_TOKEN/.test(error.message),
  );
  const required = mockGh(pr, [], [{ name: 'checks', state: 'ACTION_REQUIRED' }]);
  assert.throws(
    () => mergePr(root, ['7'], required),
    (error) => /action_required/.test(error.message) && /RELEASE_PLEASE_TOKEN/.test(error.message),
  );
  pr.head.ref = 'release-please--branches--main';
  const releaseRequired = mockGh(pr, [], [{ name: 'other', state: 'SUCCESS' }]);
  assert.throws(
    () => mergePr(root, ['7'], releaseRequired),
    (error) => /release-please--branches--main|RELEASE_PLEASE_TOKEN/.test(error.message),
  );
});
