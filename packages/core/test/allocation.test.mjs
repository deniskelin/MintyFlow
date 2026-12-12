import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../dist/index.js';
test('each kopeck is allocated once, even when a refund is partial', () => {
  const weights = [500000n, 150000n, 200000n];
  assert.deepEqual(allocate(-425000n, weights), [-250000n, -75000n, -100000n]);
  for (const total of [1n, 2n, 0n, 10000n, -12437n, 999999999999999999n]) {
    const parts = allocate(total, weights);
    assert.equal(
      parts.reduce((a, b) => a + b),
      total,
    );
    assert.deepEqual(
      allocate(-total, weights),
      parts.map((n) => -n),
    );
  }
});
