import test from 'node:test';
import assert from 'node:assert/strict';
import { financialStats, comparePlan } from '../dist/index.js';
test('only completed months contribute to average and runway; repayments are not expenses', () => {
  const rows = [
    { date: '2026-11-30', kind: 'EXPENSE', amount: 1000n },
    { date: '2026-12-01', kind: 'INCOME', amount: 160000n },
    { date: '2026-12-02', kind: 'EXPENSE', amount: 80000n },
    { date: '2026-12-03', kind: 'REFUND', amount: 20000n },
    { date: '2026-12-04', kind: 'FEE', amount: 2000n },
    { date: '2026-12-05', kind: 'INTEREST', amount: 3000n },
    { date: '2026-12-05', kind: 'TRANSFER_OUT', transfer: 'REPAY', amount: 75000n },
    { date: '2026-12-05', kind: 'TRANSFER_IN', transfer: 'REPAY', amount: 75000n },
    { date: '2027-01-02', kind: 'ADJUST_UP', amount: 9000n },
  ];
  assert.deepEqual(financialStats(rows, '2026-11-20', '2027-01-15', 130000n), {
    income: 160000n,
    expense: 66000n,
    cost: 5000n,
    service: 80000n,
    flow: 94000n,
    rate: 5875n,
    load: 5000n,
    average: 65000n,
    runway: 200n,
    adjustments: 9000n,
  });
  const extra = financialStats(
    [
      { date: '2025-01-01', kind: 'EXPENSE', amount: 100n },
      { date: '2026-12-15', kind: 'ADJUST_DOWN', amount: 2n },
      { date: '2026-12-05', kind: 'TRANSFER_OUT', transfer: 'LOAN_PAYMENT', amount: 75n },
      { date: '2026-12-05', kind: 'TRANSFER_OUT', transfer: 'TRANSFER', amount: 100n },
      { date: '2026-12-05', kind: 'FEE', transfer: 'TRANSFER', amount: 5n },
    ],
    '2026-12-01',
    '2026-12-31',
    0n,
  );
  assert.equal(extra.service, 75n);
  assert.equal(extra.expense, 5n);
  assert.equal(extra.adjustments, -2n);
  const empty = financialStats([], '2026-12-02', '2026-12-05', 0n);
  for (const k of ['rate', 'load', 'average', 'runway']) assert.equal(empty[k], null);
  assert.equal(financialStats([], '2026-12-01', '2026-12-31', 0n).runway, null);
});
test('plan variance is positive for higher earnings or lower expenses', () => {
  assert.deepEqual(comparePlan(160000n, 175000n, true), { diff: 15000n, percent: 10938n });
  assert.deepEqual(comparePlan(50000n, 58000n, false), { diff: -8000n, percent: 11600n });
  assert.equal(comparePlan(0n, 100n, true).percent, null);
});
