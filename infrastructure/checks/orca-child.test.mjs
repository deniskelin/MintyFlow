import assert from 'node:assert/strict';
import test from 'node:test';
import { startChild } from './orca-child.mjs';

function fixture(overrides = {}) {
  const root = import.meta.dirname;
  const parent = {
    id: 'main-session',
    path: root,
    branch: 'refs/heads/codex/feature',
    head: 'a'.repeat(40),
    repoId: 'repo',
    ...overrides.parent,
  };
  const child = {
    ...parent,
    id: 'child',
    path: 'mock-child',
    branch: 'refs/heads/feature/demo',
    parentWorktreeId: parent.id,
    ...overrides.child,
  };
  const calls = [];
  const run = (path, cmd) =>
    cmd === 'status'
      ? (overrides.dirty ?? '')
      : cmd === 'symbolic-ref'
        ? (path === root ? parent : child).branch
        : parent.head;
  const call = (args) => {
    calls.push(args);
    if (args[0] === 'orchestration') return { dispatchId: 'done' };
    return { worktree: args[1] === 'show' && args.at(-1) === 'active' ? parent : child };
  };
  const start = (...args) =>
    startChild(['--branch', 'feature/demo', '--spec-file', 'orca-child.test.mjs', ...args], {
      root,
      call,
      run,
      install: overrides.install ?? (() => {}),
    });
  return { calls, start, parent };
}

for (const options of [
  ['--agent', 'codex'],
  ['--agent', 'opencode2', '--model', 'provider/model', '--effort', 'high'],
  ['--agent', 'custom', '--parent', 'task-id'],
]) {
  test('pins the same parent and SHA for ' + options.join(' '), () => {
    const { start, calls, parent } = fixture();
    const result = start(...options);
    assert.equal(result.dispatch.dispatchId, 'done');
    const create = calls.find((args) => args[1] === 'create');
    assert.equal(create[create.indexOf('--parent-worktree') + 1], 'id:main-session');
    assert.equal(create[create.indexOf('--base-branch') + 1], parent.head);
    assert.ok(!create.includes('--no-parent'));
    const worker = calls.at(-1);
    assert.deepEqual(worker.slice(-2), ['--worktree', 'id:child']);
    for (const value of options) assert.ok(worker.includes(value));
    assert.equal(worker.includes('--model'), options.includes('--model'));
  });
}
test('installs dependencies in the created child before dispatch', () => {
  const installed = [];
  const { start, calls } = fixture({ install: (path) => installed.push(path) });
  start('--agent', 'custom');
  assert.deepEqual(installed, ['mock-child']);
  assert.equal(calls.at(-1)[0], 'orchestration');
});

test('does not dispatch when dependency installation fails', () => {
  const { start, calls } = fixture({
    install: () => {
      throw new Error('install failed');
    },
  });
  assert.throws(() => start('--agent', 'custom'), /install failed/);
  assert.ok(!calls.some((args) => args[0] === 'orchestration'));
});

test('dry run and invalid requests never dispatch', () => {
  const { start, calls } = fixture();
  start('--agent', 'custom', '--dry-run');
  assert.throws(() => start('--agent', 'x', '--worktree', 'current'));
  assert.ok(calls.every((args) => args[1] === 'show'));
});
test('refuses grandchildren, dirty parents, detached lineage and changed bases', () => {
  for (const data of [
    { parent: { parentWorktreeId: 'other' } },
    { dirty: ' M file' },
    { child: { parentWorktreeId: null } },
    { child: { head: 'b'.repeat(40) } },
    { child: { repoId: 'other' } },
    { child: { branch: 'refs/heads/main' } },
  ]) {
    const { start, calls } = fixture(data);
    assert.throws(() => start('--agent', 'custom'));
    assert.ok(!calls.some((args) => args[0] === 'orchestration'));
  }
});
