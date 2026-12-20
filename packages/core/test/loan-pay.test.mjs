import test from 'node:test';
import assert from 'node:assert/strict';
import { distributeLoan, lateCharge } from '../dist/index.js';
const debt = { principal: 2000000n, interest: 900000n, fee: 100000n };
test('only actual cash is allocated and contract order can be overridden', () => {
  assert.deepEqual(distributeLoan(debt, 800000n), { principal: 0n, interest: 700000n, fee: 100000n });
  assert.deepEqual(distributeLoan(debt, 800000n, 'INTEREST'), { principal: 0n, interest: 800000n, fee: 0n });
  assert.deepEqual(distributeLoan(debt, 800000n, 'PRINCIPAL'), { principal: 800000n, interest: 0n, fee: 0n });
  assert.deepEqual(distributeLoan(debt, 3000000n), debt);
  const manual = { principal: 400000n, interest: 400000n, fee: 0n };
  assert.deepEqual(distributeLoan(debt, 800000n, 'FEE', manual), manual);
  for (const amount of [0n, 3000001n]) assert.throws(() => distributeLoan(debt, amount));
  for (const change of [{ fee: 1n }, { interest: -1n, principal: 800001n }, { interest: 0n, fee: 400000n }])
    assert.throws(() => distributeLoan(debt, 800000n, 'FEE', { ...manual, ...change }));
});
test('fixed penalty plus daily amount is only an estimate until bank confirmation', () => {
  assert.equal(lateCharge(0, 100n, 20n), null);
  assert.equal(lateCharge(3), null);
  assert.equal(lateCharge(3, 100n, 20n), 160n);
  assert.equal(lateCharge(3, undefined, 20n), 60n);
  assert.equal(lateCharge(3, 100n, 20n, 0n), 0n);
  assert.equal(lateCharge(3, 100n, 20n, 170n), 170n);
});
