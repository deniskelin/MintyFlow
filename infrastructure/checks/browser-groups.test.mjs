import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BROWSER_SHARD_COUNT, distribute } from './browser-groups.mjs';

test('Длинные сценарии распределяются первыми, новые файлы получают вес', () => {
  const groups = distribute(['new', 'c', 'b', 'a'], { a: 9000, b: 7000, c: 6000 });
  assert.equal(groups.length, BROWSER_SHARD_COUNT);
  assert.deepEqual(
    groups.map((group) => group.load),
    [9000, 7000, 6000, 3000, 0],
  );
});

test('Каждый сценарий Playwright входит ровно в одну группу с подготовкой', () => {
  const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
  function list(group) {
    const output = execFileSync(process.execPath, [cli, 'test', '--list', '--reporter=list'], {
      encoding: 'utf8',
      env: { ...process.env, E2E_GROUP: group, FORCE_COLOR: '0' },
    });
    const lines = output.split(/\r?\n/).map((line) => line.trim());
    assert.ok(lines.some((line) => line.startsWith('[setup]')));
    return lines.filter((line) => line.startsWith('[scenarios]'));
  }
  const all = list('');
  assert.ok(all.length);
  assert.deepEqual(
    Array.from({ length: BROWSER_SHARD_COUNT }, (_, index) => String(index + 1))
      .flatMap(list)
      .sort(),
    all.sort(),
  );
});
