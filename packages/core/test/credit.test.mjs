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
import { drawPlan, allowance } from '../dist/index.js';
test('linked draw moves with payment, fixed dates block after partial settlement and fees use either base', () => {
  const t = {
    period: 'MONTH',
    start: '2026-12-01',
    cycle: 30,
    days: 10,
    cap: '4000000',
    feeRate: 300,
    low: '0',
    high: '0',
    basis: 'EXCESS',
  };
  const d = { offset: 7, kind: 'FIXED', value: '10000000', condition: 'FULL', applyFee: true };
  const p = {
    due: '2026-12-15',
    amount: 26000000n,
    paid: 0n,
    planned: 26000000n,
    available: 30000000n,
    free: 4000000n,
  };
  assert.deepEqual(drawPlan(t, d, p), { date: '2026-12-22', value: 10000000n, blocked: false, fee: 180000n });
  assert.equal(drawPlan({ ...t, basis: 'ALL' }, d, p).fee, 300000n);
  assert.equal(
    drawPlan(t, { ...d, date: '2026-12-18' }, { ...p, due: '2026-12-20', paid: 10000000n }).blocked,
    true,
  );
  assert.equal(allowance(t, '2026-12-31', []).next, '2027-01-01');
});
test('limits reset at boundaries and amount rules respect available credit', () => {
  const t = {
    period: 'YEAR',
    start: '2026-12-01',
    cycle: 30,
    days: 10,
    cap: '4000',
    feeRate: 300,
    low: '100',
    high: '200',
    basis: 'ALL',
  };
  const p = { due: '2026-12-11', amount: 26000n, paid: 500n, planned: 0n, available: 30000n, free: 4000n };
  const d = { offset: 0, kind: 'PERCENT', value: '5000', condition: 'ANY', applyFee: true };
  assert.equal(drawPlan(t, d, p).fee, 200n);
  assert.equal(drawPlan(t, { ...d, kind: 'FREE', condition: 'NONE' }, p).value, 4000n);
  assert.equal(drawPlan(t, { ...d, kind: 'PAYMENT', condition: 'AMOUNT', threshold: '501' }, p).blocked, true);
  assert.equal(drawPlan(t, { ...d, kind: 'AVAILABLE' }, p).blocked, true);
  for (const [period, next] of Object.entries({
    YEAR: '2027-01-01',
    CYCLE: '2026-12-31',
    DAYS: '2026-12-21',
    MANUAL: '',
    ONCE: '',
  })) {
    const result = allowance({ ...t, period, reset: '2026-12-11', used: '100' }, '2026-12-15', [
      { date: '2026-12-11', amount: 500n },
      { date: '2026-12-12', amount: 200n },
    ]);
    assert.deepEqual(result, { used: 300n, free: 3700n, next });
  }
});
import { estimatedInterest, creditAlerts } from '../dist/index.js';
test('overdue estimates use only unpaid principal, reminder intervals can be disabled', () => {
  const bills = [
    { due: '2026-12-11', amount: 400000n, paid: 35000n },
    { due: '2026-12-15', amount: 100n, paid: 0n },
  ];
  assert.equal(estimatedInterest(bills, '2026-12-12', 3650), 365n);
  assert.deepEqual(creditAlerts(bills, '2026-12-12', '2026-12-19', [7, 3, 1], [14, 7, 3, 1]), [
    'PAYMENT',
    'OVERDUE',
    'GRACE',
  ]);
  assert.deepEqual(creditAlerts([], '2026-12-12', '2026-12-19', [], []), []);
});
test('the bank minimum replaces the formula for the reconciled deadline only', () => {
  const t = {
    ...config,
    minimum: '50',
    manual: [
      { due: '2026-12-15', amount: '10000' },
      { due: '2027-01-15', amount: '10000' },
    ],
  };
  assert.deepEqual(
    obligations(t, 0n, [], true).map((b) => b.minimum),
    [50n, 500n],
  );
});
test('each eligible purchase has its own grace deadline', () => {
  const bills = obligations({ ...config, mode: 'EACH' }, 0n, [
    spend('2026-12-01', 100),
    spend('2026-12-05', 75),
    spend('2026-12-06', 30, 'TRANSFER'),
  ]);
  assert.deepEqual(
    bills.map((b) => [b.due, b.amount]),
    [
      ['2026-12-06', 30n],
      ['2026-12-20', 100n],
      ['2026-12-24', 75n],
    ],
  );
});
import { withdrawalUsage } from '../dist/index.js';
const policy = {
  ...config,
  period: 'MONTH',
  cap: '100000',
  applies: ['WITHDRAW'],
  eligible: ['WITHDRAW', 'PURCHASE'],
};
const draw = (date, amount, planned = false) => ({ ...spend(date, amount, 'WITHDRAW'), planned });
test('cash limits separate paid from open plans, exclude other periods and preserve unknown vs zero', () => {
  const events = [
    draw('2026-12-01', 50000),
    draw('2026-12-12', 30000, true),
    pay(5000, '2026-12-02'),
    draw('2027-01-01', 40000, true),
  ];
  const usage = withdrawalUsage(policy, '2026-12-03', events);
  assert.equal(usage.interest, null);
  assert.deepEqual(usage.fee, { used: 50000n, free: 50000n, next: '2027-01-01', planned: 30000n, after: 20000n });
  assert.equal(
    withdrawalUsage({ ...policy, interestLimit: { ...policy, cap: '0' } }, '2026-12-03', events).interest.free,
    0n,
  );
});
test('interest allowance only defers eligible share and repayments never renew it', () => {
  const p = { ...policy, mode: 'EACH', interestLimit: { ...policy, cap: '100' } };
  const bills = obligations(p, 0n, [
    draw('2026-12-01', 90),
    pay(50, '2026-12-02'),
    draw('2026-12-03', 30),
    draw('2027-01-01', 40),
  ]);
  assert.deepEqual(
    bills.map((b) => [b.due, b.amount]),
    [
      ['2026-12-03', 20n],
      ['2026-12-20', 90n],
      ['2026-12-22', 10n],
      ['2027-01-20', 40n],
    ],
  );
});
test('linked limit uses a bank checkpoint once even when next operation is later', () => {
  const p = { ...policy, mode: 'EACH', interestLimit: 'LINKED', cap: '100', reset: '2026-12-10', used: '80' };
  const events = [draw('2026-12-03', 30), draw('2026-12-11', 25)];
  assert.equal(withdrawalUsage(p, '2026-12-11', events).interest.used, 105n);
  assert.equal(obligations(p, 0n, events).find((b) => b.due === '2026-12-11')?.amount, 5n);
});
test('interest limit starts on the configured date and follows the plan when moved across a boundary', () => {
  const p = {
    ...policy,
    mode: 'EACH',
    interestLimit: { ...policy, period: 'DAYS', days: 10, start: '2026-12-10', cap: '100' },
  };
  const events = [draw('2026-12-09', 100), draw('2026-12-11', 60), draw('2026-12-19', 30, true)];
  const usage = withdrawalUsage(p, '2026-12-12', events);
  assert.equal(usage.interest.used, 60n);
  assert.equal(usage.interest.after, 10n);
  assert.equal(usage.fee.used, 160n);
  const moved = [...events.slice(0, 2), draw('2026-12-20', 30, true)];
  assert.equal(withdrawalUsage(p, '2026-12-12', moved).interest.after, 40n);
  assert.equal(withdrawalUsage(p, '2026-12-20', moved).interest.after, 70n);
  const monthly = { ...p, interestLimit: { ...p.interestLimit, period: 'MONTH' } };
  assert.equal(withdrawalUsage(monthly, '2026-12-12', events).interest.used, 60n);
});
