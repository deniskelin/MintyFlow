import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loanSchedule } from '../dist/index.js';
const loan = {
  principal: 1000000n,
  start: '2024-01-01',
  firstDue: '2024-01-31',
  months: 3,
  annual: 0,
  method: 'ANNUITY',
};
test('zero interest keeps the original payment day and settles rounding in the last payment', () => {
  assert.deepEqual(
    loanSchedule(loan).map((r) => [r.due, r.principal, r.balance]),
    [
      ['2024-01-31', 333333n, 666667n],
      ['2024-02-29', 333333n, 333334n],
      ['2024-03-31', 333334n, 0n],
    ],
  );
});
test('equal principal uses contractual 30 days at 12% on 360 basis and shifts only collection', () => {
  const rows = loanSchedule({
    ...loan,
    method: 'DIFFERENTIAL',
    principal: 10000000n,
    annual: 1200,
    basis: 360,
    months: 2,
    weekend: 'NEXT',
    start: '2024-02-01',
    firstDue: '2024-03-02',
  });
  assert.deepEqual(
    rows.map((r) => [r.scheduled, r.due, r.interest, r.payment]),
    [
      ['2024-03-02', '2024-03-04', 100000n, 5100000n],
      ['2024-04-02', '2024-04-02', 51667n, 5051667n],
    ],
  );
});
test('equal annuity for two 30-day periods at 1% per period', () => {
  const c = {
    ...loan,
    principal: 2010000n,
    start: '2026-03-31',
    firstDue: '2026-04-30',
    months: 2,
    annual: 1200,
    basis: 360,
  };
  assert.deepEqual(
    loanSchedule(c).map((r) => [r.interest, r.payment, r.balance]),
    [
      [20100n, 1020100n, 1010000n],
      [10100n, 1020100n, 0n],
    ],
  );
});
test('single maturity splits ACT/ACT at new year and at rate change; end is exclusive', () => {
  const c = {
    principal: 13359000n,
    start: '2023-12-31',
    annual: 1000,
    method: 'BULLET',
    maturity: '2024-01-03',
    basis: 'ACTUAL',
    rates: [{ from: '2024-01-02', annual: 2000 }],
  };
  assert.deepEqual(
    loanSchedule(c).map((r) => [r.interest, r.payment]),
    [[14610n, 13373610n]],
  );
});
test('custom principal dates support irregular intervals and per-contract interest rounding', () => {
  const c = {
    principal: 15000n,
    annual: 365,
    method: 'CUSTOM',
    start: '2026-01-01',
    rows: [
      { scheduled: '2026-01-02', principal: 5000n },
      { scheduled: '2026-01-04', principal: 10000n },
    ],
  };
  assert.deepEqual(
    loanSchedule(c).map((r) => r.payment),
    [5002n, 10002n],
  );
  assert.equal(loanSchedule({ ...c, rounding: 'DOWN' })[0].payment, 5001n);
  assert.deepEqual(loanSchedule({ ...c, rows: c.rows.map((row) => ({ ...row })) }), loanSchedule(c));
});
test('invalid loans cannot create negative principal or unbalanced cash flows', () => {
  for (const c of [
    { months: 0 },
    { months: 1.5 },
    { annual: -1 },
    { principal: 0n },
    { firstDue: loan.start },
    { rates: [{ from: loan.start, annual: 100 }] },
    { method: 'CUSTOM', rows: [{ scheduled: '2024-01-31', principal: 10n }] },
    { method: 'CUSTOM', rows: [] },
    { annual: 100000, months: 3, firstDue: '2025-01-01' },
  ]) {
    assert.throws(() => loanSchedule({ ...loan, ...c }), RangeError);
  }
});
test('monthly anchors are real calendar days, even for February', () => {
  assert.throws(() => loanSchedule({ ...loan, firstDue: '2024-02-31' }), RangeError);
});
