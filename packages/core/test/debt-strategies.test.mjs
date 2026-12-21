import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debtOrders, allocateDebt, permutationLimit } from '../dist/index.js';

const small = { id: 'small', annual: 500, principal: 10000n, interest: 50n, installment: 1000n };
const high = { id: 'high', annual: 2400, principal: 90000n, interest: 100n, installment: 3000n };
const heavy = { id: 'heavy', annual: 0, principal: 25000n, interest: 0n, installment: 12500n };
test('rate, principal, released instalment and manual rank independently', () => {
  const manual = [small, heavy, high];
  const orders = debtOrders(manual);
  assert.equal(orders.rate[0], high);
  assert.equal(orders.small[0], small);
  assert.equal(orders.relief[0], heavy);
  assert.deepEqual(orders.manual, [small, heavy, high]);
  assert.equal(orders.search.length, 6);
  assert.deepEqual(
    allocateDebt(manual, 20000n).map((d) => d.amount),
    [10000n, 9950n, 0n],
  );
  assert.deepEqual(
    allocateDebt([high], 100n).map((d) => d.amount),
    [0n],
  );
  assert.deepEqual(
    allocateDebt([high], 100000n).map((d) => d.amount),
    [90000n],
  );
});
test('bounded permutation search preserves all debts and includes other strategies', () => {
  const manual = Array.from({ length: 10 }, (_, i) => ({ ...small, id: String(i), annual: i }));
  const { search } = debtOrders(manual);
  assert.equal(permutationLimit, 4);
  assert.equal(search.length, 25);
  assert.deepEqual(search.at(-1), manual);
  assert.ok(search.every((order) => new Set(order).size === manual.length));
  assert.deepEqual(debtOrders([]).search, [[]]);
});
