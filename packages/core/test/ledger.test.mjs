import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledger } from '../dist/index.js';
const cash = {
  id: 'a',
  opening: '2026-12-01',
  base: 'CASH',
  rules: [],
  typeRules: [],
  balance: 30000000n,
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
};
const plan = {
  id: 'salary',
  position: 1n,
  kind: 'INCOME',
  accountId: null,
  due: '2026-12-10',
  amount: 16000000n,
  closed: false,
  payments: [],
};
const food = { ...plan, id: 'food', kind: 'EXPENSE', position: 2n, amount: 5000000n };
test('a plan without an account affects the forecast only and actual amounts replace it once', () => {
  const projected = ledger([cash], [food, plan], '2026-12-09');
  assert.equal(projected.accounts[0].balance, 30000000n);
  assert.deepEqual(
    projected.rows.map((r) => r.free),
    [46000000n, 41000000n],
  );
  const salary = { ...plan, closed: true, payments: [{ date: '2026-12-11', amount: 14500000n, accountId: 'a' }] };
  const before = ledger([cash], [salary], '2026-12-10');
  assert.equal(before.accounts[0].balance, 30000000n);
  const result = ledger([cash], [salary, food], '2026-12-11');
  assert.equal(result.accounts[0].balance, 44500000n);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows.at(-1).free, 39500000n);
});
test('overdue defaults exclude unpaid income, keep expenses and honor per-account exceptions', () => {
  const income = { ...plan, accountId: 'a' };
  const expense = { ...food, accountId: 'a' };
  const pending = ledger([cash], [income, expense], '2026-12-12');
  assert.equal(pending.rows.at(-1).free, 25000000n);
  const reversed = ledger(
    [{ ...cash, overdueIncome: true, overdueExpense: false }],
    [income, expense],
    '2026-12-12',
  );
  assert.equal(reversed.rows.at(-1).free, 46000000n);
  const paid = ledger(
    [cash],
    [{ ...expense, closed: true, payments: [{ date: '2026-12-10', amount: 5000000n, accountId: 'a' }] }],
    '2026-12-12',
  );
  assert.equal(paid.accounts[0].balance, 25000000n);
});
