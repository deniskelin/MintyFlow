import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledger, totals, feeAmount } from '../dist/index.js';
const day = '2026-12-13';
const cash = {
  id: 'cash',
  opening: '2026-12-01',
  base: 'CASH',
  rules: [],
  typeRules: [],
  balance: 30000000n,
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
};
const debit = { ...cash, id: 'debit', base: 'DEBIT' };
function leg(account, kind, amount, group = 'pair', date = day, position = 1n) {
  return {
    id: group + kind,
    position,
    kind,
    accountId: account.id,
    due: date,
    amount,
    closed: true,
    group,
    payments: [{ date, amount, accountId: account.id }],
  };
}
test('a same-day transfer is one event, preserves net worth and only subtracts fees once', () => {
  const fee = feeAmount(10000000n, 5000n, 150n);
  assert.equal(fee, 155000n);
  assert.equal(feeAmount(1n, 0n, 5000n), 1n);
  const legs = [leg(cash, 'TRANSFER_OUT', 10000000n), leg(debit, 'TRANSFER_IN', 10000000n)];
  const pair = ledger([cash, debit], legs, day);
  assert.equal(pair.rows.length, 1);
  assert.equal(pair.rows[0].free, 60000000n);
  assert.equal(totals(pair.accounts, day).net, 60000000n);
  const withFee = ledger([cash, debit], [...legs, leg(cash, 'FEE', fee)], day);
  assert.equal(withFee.rows.length, 1);
  assert.equal(withFee.rows[0].free, 59845000n);
  assert.equal(withFee.accounts[0].balance, 19845000n);
  assert.equal(withFee.accounts[1].balance, 40000000n);
});
test('December example detects negative intermediate free cash before a repeat withdrawal', () => {
  const card1 = { ...cash, id: 'card1', base: 'CREDIT', balance: -26000000n };
  const card2 = { ...card1, id: 'card2', balance: -20000000n };
  const events = [
    { ...leg(cash, 'INCOME', 16000000n, 'salary', '2026-12-10', 1n), group: null },
    { ...leg(cash, 'EXPENSE', 5000000n, 'food', '2026-12-10', 2n), group: null },
    ...[
      [cash, card1, 26000000n, '2026-12-11'],
      [cash, card2, 20000000n, day],
      [card2, cash, 10000000n, day],
      [card1, cash, 20000000n, '2026-12-18'],
    ].flatMap(([from, to, amount, date], index) => [
      leg(from, 'TRANSFER_OUT', amount, 't' + index, date, BigInt(index + 3)),
      leg(to, 'TRANSFER_IN', amount, 't' + index, date, BigInt(index + 3)),
    ]),
  ];
  const result = ledger([cash, card1, card2], events, '2026-12-31');
  assert.deepEqual(
    result.rows.map((row) => row.free),
    [46000000n, 41000000n, 15000000n, -5000000n, 5000000n, 25000000n],
  );
  assert.equal(totals(result.accounts, '2026-12-31').net, -5000000n);
});
