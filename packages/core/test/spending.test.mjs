import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spendingRoom, ledger } from '../dist/index.js';
const today = '2026-12-12',
  end = '2026-12-31';
const cash = {
  id: 'a',
  base: 'CASH',
  opening: '2026-01-01',
  balance: 20000000n,
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
  rules: [],
  typeRules: [],
};
const expense = {
  id: 'food',
  kind: 'EXPENSE',
  position: 1n,
  due: today,
  amount: 15000000n,
  closed: false,
  payments: [],
  accountId: 'a',
};
const salary = { ...expense, id: 'pay', kind: 'INCOME', position: 2n, amount: 16000000n };
test('spendable amount takes the intraday minimum before salary and clips it at zero', () => {
  const ops = [expense, salary];
  const result = spendingRoom([cash], ops, today, end, 3000000n);
  assert.equal(result.own, 2000000n);
  assert.equal(result.withCredit, null);
  assert.equal(result.low, 5000000n);
  assert.equal(spendingRoom([cash], ops, today, end, 6000000n).own, 0n);
  assert.equal(
    spendingRoom(
      [cash],
      [...ops, { ...expense, id: 'late', position: 3n, amount: 30000000n }],
      today,
      today,
      0n,
      'pay',
    ).own,
    5000000n,
  );
});
test('current cash includes today’s actual payments once, keeps overdue expenses and excludes late income', () => {
  const paid = { ...salary, closed: true, payments: [{ date: today, amount: salary.amount, accountId: 'a' }] };
  const past = '2026-12-10';
  const ops = [
    { ...expense, due: past },
    paid,
    { ...salary, id: 'missed', due: past },
    { ...expense, id: 'later', due: '2027-01-01' },
  ];
  assert.equal(spendingRoom([cash], ops, today, end, 0n).own, 21000000n);
  assert.equal(spendingRoom([cash], [{ ...expense, accountId: null }], today, end, 0n).own, 5000000n);
  assert.equal(spendingRoom([{ ...cash, rules: [{ since: end, free: false }] }], [], today, end, 0n).lowDate, end);
});
test('recompute optional credit room after a transfer and keep credit out of the own-money limit', () => {
  const card = {
    ...cash,
    id: 'b',
    base: 'CREDIT',
    limit: 34000000n,
    balance: -4000000n,
    rules: [{ since: today, free: true, creditMode: 'LIMIT' }],
  };
  const small = { ...cash, balance: 10000000n };
  const ops = [{ ...expense, amount: 7000000n }];
  const result = spendingRoom([small, card], ops, today, end, 1000000n);
  assert.equal(result.own, 2000000n);
  assert.equal(result.withCredit, 32000000n);
  const out = { ...expense, kind: 'TRANSFER_OUT', amount: 4000000n, group: 'both' };
  const incoming = { ...out, id: 'credit', kind: 'TRANSFER_IN', accountId: 'b' };
  const after = spendingRoom([small, card], [out, incoming], today, end, 0n);
  assert.equal(after.own, 6000000n);
  assert.equal(after.withCredit, 40000000n);
});
test('account shortfall differs from a portfolio gap and includes a credit limit', () => {
  const small = { ...cash, balance: 10000000n };
  const other = { ...cash, id: 'b' };
  const result = ledger([small, other], [expense], today);
  assert.equal(result.rows[0].free, 15000000n);
  assert.deepEqual(result.rows[0].shortfalls, [{ accountId: 'a', amount: 5000000n }]);
  assert.deepEqual(
    ledger([{ ...small, base: 'CREDIT', limit: 5000000n }], [expense], today).rows[0].shortfalls,
    [],
  );
  assert.equal(spendingRoom([small], [expense], today, end, 0n).own, 0n);
});

test('a dated archive removes the credit alternative from the closing date', () => {
  const card = {
    ...cash,
    id: 'b',
    base: 'CREDIT',
    limit: 30000000n,
    balance: 0n,
    archivedOn: end,
    rules: [{ since: today, free: true, creditMode: 'LIMIT' }],
  };
  assert.equal(spendingRoom([cash, card], [], today, today, 0n).withCredit, 50000000n);
  assert.equal(spendingRoom([cash, card], [], today, end, 0n).withCredit, 20000000n);
  assert.equal(spendingRoom([cash, card], [], end, end, 0n).withCredit, null);
});
