import { test } from 'node:test';
import assert from 'node:assert/strict';
import { obligations } from '../dist/index.js';
const config = {
  mode: 'MANUAL',
  manual: [{ due: '2026-12-11', amount: '26000000' }],
  strategy: 'GRACE',
  fixed: '6000000',
  percent: 2500,
  minimum: '10000',
  rate: 500,
  eligible: ['PURCHASE'],
  start: '2026-12-01',
  cycle: 30,
  grace: 20,
};
const pay = (amount, date, planned = false) => ({ date, amount: BigInt(amount), kind: 'REPAY', planned });
test('a manual plan converted into a payment leaves the same automatic remainder', () => {
  for (const planned of [true, false]) {
    const [bill] = obligations(config, 26000000n, [
      pay(10000000, '2026-12-05', planned),
      pay(10000000, '2026-12-10', true),
      pay(6000000, '2026-12-12', true),
    ]);
    assert.equal(bill.remaining, 6000000n);
  }
});
const spend = (date, amount, kind = 'PURCHASE') => ({ date, amount: BigInt(amount), kind, planned: false });
test('cycles allocate payments by due date, a chosen due date takes priority, first spend resets', () => {
  const t = { ...config, mode: 'CYCLE' };
  const events = [
    spend('2026-12-01', 100),
    spend('2027-01-01', 80),
    spend('2027-02-01', 50),
    pay(150, '2027-02-10'),
  ];
  const bills = obligations(t, 0n, events);
  assert.deepEqual(
    bills.map((b) => b.remaining),
    [0n, 30n, 50n],
  );
  assert.equal(bills[0].due, '2027-01-19');
  assert.equal(
    obligations(t, 0n, [...events, { ...pay(20, '2027-02-11'), target: bills[2].due }])[2].remaining,
    30n,
  );
  const first = obligations({ ...t, mode: 'FIRST' }, 100n, [
    spend('2026-12-02', 20),
    pay(120, '2026-12-04'),
    spend('2026-12-07', 90),
    spend('2026-12-09', 11, 'FEE'),
  ]);
  assert.deepEqual(
    first.map((b) => [b.due, b.remaining]),
    [
      ['2026-12-20', 0n],
      ['2026-12-09', 11n],
      ['2026-12-26', 90n],
    ].sort(),
  );
});
test('five strategies cap at debt and deduct factual payments once', () => {
  for (const [strategy, expected] of Object.entries({
    MIN: 1300000,
    GRACE: 26000000,
    FULL: 26000000,
    FIXED: 6000000,
    PERCENT: 6500000,
  })) {
    assert.equal(
      obligations({ ...config, strategy }, 26000000n, [pay(5000, '2026-12-02')])[0].remaining,
      BigInt(expected - 5000),
    );
  }
});
