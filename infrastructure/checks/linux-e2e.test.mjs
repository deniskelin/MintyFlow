import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';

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
