import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project } from '../dist/index.js';
const cash = {
  id: 'a',
  base: 'CASH',
  opening: '2026-12-01',
  balance: 15000000n,
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
  rules: [],
  typeRules: [],
};
const expense = {
  id: 'x',
  kind: 'EXPENSE',
  position: 1n,
  due: '2026-12-13',
  amount: 20000000n,
  closed: false,
  payments: [],
  accountId: null,
};
const income = { ...expense, id: 'y', kind: 'INCOME', position: 2n, amount: 10000000n, accountId: 'a' };
test('projects every day including the empty days, leap day and opening day; order changes the low but not the closing balance', () => {
  const start = '2026-12-01';
  const days = project([cash], [expense, income], start, 36, start);
  assert.equal(days.length, 1096);
  assert.equal(days.at(-1).date, '2029-11-30');
  assert.equal(days[12].low, -5000000n);
  assert.equal(days[12].close, 5000000n);
  assert.equal(days[12].expense, 20000000n);
  assert.equal(days[12].income, 10000000n);
  assert.equal(days[13].open, days[12].close);
  const reverse = project([cash], [expense, { ...income, position: 0n }], start, 12, start);
  assert.equal(reverse[12].low, 5000000n);
  assert.equal(reverse[12].close, days[12].close);
  assert.equal(reverse.length, 365);
});
test('honours dated flags, prior activity, past due exclusions and horizon boundaries', () => {
  const b = { ...cash, id: 'b', opening: '2027-01-02', rules: [{ since: '2027-01-03', free: false }] };
  const days = project(
    [cash, b],
    [
      {
        ...expense,
        accountId: 'a',
        amount: 2000n,
        closed: true,
        payments: [{ date: '2026-12-12', amount: 2000n, accountId: 'a' }],
      },
      income,
      { ...expense, due: '2028-01-01' },
    ],
    '2027-01-01',
    12,
    '2027-01-01',
  );
  assert.equal(days[0].income, 0n);
  assert.equal(days[0].open, 14998000n);
  assert.equal(days[1].close, 29998000n);
  assert.equal(days[2].close, 14998000n);
  assert.equal(days.at(-1).close, 14998000n);
});
