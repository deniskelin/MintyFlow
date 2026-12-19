import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totals } from '../dist/index.js';

const empty = { free: 0n, savings: 0n, net: 0n, borrowed: 0n };
const account = {
  base: 'SAVINGS',
  opening: '2026-01-01',
  balance: 50000000n,
  limit: 0n,
  typeRules: [{ since: '2026-07-01', free: true, savings: true, net: true }],
  rules: [],
};
test('inherited flags follow their effective date while explicit values persist', () => {
  const pair = [
    account,
    { ...account, rules: [{ since: account.opening, free: false, savings: null, net: null }] },
  ];
  assert.deepEqual(totals(pair, '2025-12-31'), empty);
  const before = { ...empty, net: 100000000n, savings: 100000000n };
  assert.deepEqual(totals(pair, '2026-06-30'), before);
  assert.deepEqual(totals(pair, '2026-07-01'), { ...before, free: 50000000n });
});
test('credit mode separates borrowed funds from free cash and never inflates net worth', () => {
  const date = '2026-01-01';
  const credit = { ...account, base: 'CREDIT', typeRules: [], balance: -26000000n, limit: 50000000n };
  const rule = { since: date, free: true, savings: false, net: true };
  const check = (creditMode, balance = credit.balance) =>
    totals([{ ...credit, balance, rules: [{ ...rule, creditMode }] }], date);
  const debt = { ...empty, net: credit.balance };
  assert.deepEqual(totals([credit], date), debt);
  assert.deepEqual(check('OWN'), debt);
  assert.deepEqual(check('BALANCE'), { ...debt, free: credit.balance });
  assert.deepEqual(check('LIMIT'), { ...debt, borrowed: 24000000n });
  assert.deepEqual(check('LIMIT', 2000000n), { free: 2000000n, savings: 0n, net: 2000000n, borrowed: 50000000n });
  assert.deepEqual(check('LIMIT', -52000000n), { ...empty, net: -52000000n });
});
test('overriding each flag independently preserves exact kopecks, including zero and negative values', () => {
  const balance = 999999999999999999n;
  const date = '2026-05-01';
  const all = { since: '2026-01-01', free: true, savings: true, net: true };
  const none = { since: date, free: false, savings: false, net: false };
  const future = { ...all, since: '2026-05-02' };
  const cash = { ...account, balance, base: 'CASH', rules: [future, none, all] };
  assert.deepEqual(totals([cash], date), empty);
  assert.deepEqual(totals([cash], future.since), { free: balance, net: balance, savings: balance, borrowed: 0n });
  assert.deepEqual(totals([{ ...cash, base: 'LOAN', balance: -1n, rules: [] }], date), { ...empty, net: -1n });
});

test('lending preserves net worth but principal is never spendable until repaid', () => {
  const date = '2026-01-01';
  const base = { ...account, typeRules: [], rules: [] };
  const assets = (cash, outstanding) =>
    totals(
      [
        { ...base, base: 'CASH', balance: cash },
        { ...base, base: 'RECEIVABLE', balance: outstanding },
      ],
      date,
    );
  assert.deepEqual(assets(0n, 10000000n), { ...empty, net: 10000000n });
  assert.deepEqual(assets(3000000n, 7000000n), { ...empty, free: 3000000n, net: 10000000n });
  assert.deepEqual(assets(3000000n, 0n), { ...empty, free: 3000000n, net: 3000000n });
});
