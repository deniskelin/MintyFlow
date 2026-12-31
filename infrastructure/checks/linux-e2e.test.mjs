import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { groupProjectName, shouldRunParallel } from './linux-e2e.mjs';

test('linux-e2e --help prints usage without starting Docker', () => {
  const root = resolve(import.meta.dirname, '../..');
  const result = spawnSync(process.execPath, ['infrastructure/checks/linux-e2e.mjs', '--help'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Использование: node infrastructure\/checks\/linux-e2e\.mjs/);
  assert.equal(result.stderr, '');
});

test('linux-e2e parallelizes only a full run without CI shard or snapshot updates', () => {
  assert.equal(shouldRunParallel(['--parallel'], {}), true);
  assert.equal(shouldRunParallel(['--parallel', '--reporter=line'], {}), true);
  assert.equal(shouldRunParallel(['--parallel', '--reporter=dot,./timing.mjs'], {}), true);
  assert.equal(shouldRunParallel(['--parallel'], { E2E_GROUP: '2' }), false);
  assert.equal(shouldRunParallel(['--reporter=line'], {}), false);
  for (const args of [
    ['--parallel', 'e2e/devices.spec.mjs'],
    ['--parallel', '-g', 'устройства'],
    ['--parallel', '--grep=устройства'],
    ['--parallel', '--project=scenarios'],
    ['--parallel', '--shard=1/2'],
    ['--parallel', '--update-snapshots=all'],
    ['--parallel', '--update-snapshots'],
    ['--parallel', '--list'],
    ['--parallel', '--help'],
  ]) {
    assert.equal(shouldRunParallel(args, {}), false, args.join(' '));
  }
  assert.equal(groupProjectName('mintyflow-e2e-linux-test', 3), 'mintyflow-e2e-linux-test-g3');
});
