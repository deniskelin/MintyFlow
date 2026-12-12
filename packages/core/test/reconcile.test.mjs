import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledger, totals } from '../dist/index.js';

test('brokerage revaluation changes net worth on the selected date and never counts as income or spending', () => {
  const account = {
    id: 'a',
    base: 'BROKERAGE',
    balance: 450000n,
    opening: '2026-01-01',
    limit: 0n,
    rules: [],
    typeRules: [],
    overdueExpense: true,
    overdueIncome: false,
  };
  const ops = ['ADJUST_UP', 'ADJUST_DOWN'].map((kind, i) => {
    const date = '2026-12-' + (10 + i),
      amount = i ? 150000n : 200000n;
    return {
      id: String(i),
      position: BigInt(i),
      kind,
      accountId: 'a',
      due: date,
      amount,
      closed: true,
      payments: [{ date, amount, accountId: 'a' }],
    };
  });
  for (const [date, value] of [
    ['2026-12-09', 450000n],
    ['2026-12-10', 650000n],
    ['2026-12-11', 500000n],
  ]) {
    const result = ledger([account], ops, date);
    assert.equal(totals(result.accounts, date).net, value);
    for (const row of result.rows) {
      assert.equal(row.income, 0n);
      assert.equal(row.expense, 0n);
      assert.equal(row.free, 0n);
    }
  }
});
test('archive preserves historical flags and excludes a zero-balance credit line from the archive date', () => {
  const account = {
    base: 'CREDIT',
    balance: 0n,
    limit: 3000000n,
    opening: '2026-01-01',
    archivedOn: '2026-12-12',
    rules: [{ since: '2026-01-01', free: true, creditMode: 'LIMIT' }],
    typeRules: [],
  };
  assert.equal(totals([account], '2026-12-11').borrowed, 3000000n);
  assert.equal(totals([account], '2026-12-12').borrowed, 0n);
});
