import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledger, totals } from '../dist/index.js';
const day = '2026-12-11',
  next = '2026-12-18';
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
const expense = {
  id: 'food',
  kind: 'EXPENSE',
  position: 1n,
  due: next,
  amount: 10000000n,
  accountId: 'a',
  closed: false,
  payments: [{ date: day, accountId: 'a', amount: 3000000n }],
};
test('only the unpaid part moves to a later date, closure and cancellation keep actual payments', () => {
  const partial = ledger([cash], [expense], day);
  assert.equal(partial.accounts[0].balance, 27000000n);
  assert.deepEqual(
    partial.rows.map((r) => r.delta),
    [-3000000n, -7000000n],
  );
  assert.equal(partial.rows[1].date, next);
  assert.equal(partial.rows[1].free, 20000000n);
  for (const op of [
    { ...expense, cancelled: true },
    { ...expense, closed: true },
    { ...expense, amount: 2000000n },
  ]) {
    const result = ledger([cash], [op], next);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].free, 27000000n);
  }
});
test('a refund offsets an expense without new income', () => {
  const refund = {
    ...expense,
    id: 'refund',
    kind: 'REFUND',
    amount: 2000000n,
    position: 2n,
    closed: true,
    payments: [{ date: next, accountId: 'a', amount: 2000000n }],
  };
  const result = ledger([cash], [{ ...expense, cancelled: true }, refund], next);
  assert.equal(result.accounts[0].balance, 29000000n);
  assert.equal(
    result.rows.reduce((acc, r) => acc + r.expense, 0n),
    1000000n,
  );
  assert.equal(
    result.rows.reduce((acc, r) => acc + r.income, 0n),
    0n,
  );
});
test('partial transfer installments are atomic, each with its own source and date', () => {
  const b = { ...cash, id: 'b' };
  const c = { ...cash, id: 'c', base: 'CREDIT', balance: -10000000n };
  const principal = {
    ...expense,
    kind: 'TRANSFER_OUT',
    group: 'g',
    payments: [{ date: day, accountId: 'b', amount: 3000000n, batch: 'first' }],
  };
  const credit = {
    ...principal,
    kind: 'TRANSFER_IN',
    accountId: 'c',
    payments: [{ date: day, accountId: 'c', amount: 3000000n, batch: 'first' }],
  };
  const result = ledger([cash, b, c], [principal, credit], day);
  assert.deepEqual(
    result.rows.map((row) => row.free),
    [57000000n, 50000000n],
  );
  assert.equal(totals(result.accounts, day).net, 50000000n);
});
