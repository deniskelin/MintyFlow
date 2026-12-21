import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loanPrepayment } from '../dist/index.js';

const loan = {
  principal: 120000n,
  start: '2027-01-01',
  annual: 0,
  method: 'ANNUITY',
  firstDue: '2027-02-01',
  months: 4,
};
test('extra principal shortens the term or lowers the instalment on the same dates', () => {
  const options = loanPrepayment(loan, '2027-01-15', 60000n);
  assert.deepEqual(
    options.term.map((r) => r.payment),
    [30000n, 30000n],
  );
  assert.deepEqual(
    options.payment.map((r) => r.payment),
    [15000n, 15000n, 15000n, 15000n],
  );
});
test('full payoff includes accrued interest up to the date only and handles rate changes', () => {
  const c = {
    ...loan,
    method: 'DIFFERENTIAL',
    annual: 1200,
    basis: 360,
    rates: [{ from: '2027-01-11', annual: 2400 }],
  };
  const result = loanPrepayment(c, '2027-01-21', 120000n);
  assert.equal(result.extra.payment, 121200n);
  assert.deepEqual(result.term, []);
  assert.deepEqual(result.payment, []);
  const partial = loanPrepayment(c, '2027-01-21', 60000n);
  assert.equal(partial.payment[0].interest, 440n);
  assert.equal(partial.term.length, 2);
  assert.equal(loanPrepayment(c, c.start, 120000n).extra.interest, 0n);
  for (const value of [0n, 120001n]) assert.throws(() => loanPrepayment(c, c.start, value), RangeError);
  assert.throws(() => loanPrepayment(c, '2027-05-01', 1n), RangeError);
});
test('a later payoff keeps earlier instalments and the contractual month end', () => {
  const c = { ...loan, firstDue: '2027-01-31' };
  const result = loanPrepayment(c, '2027-02-01', 30000n);
  assert.equal(result.extra.balance, 60000n);
  assert.deepEqual(
    result.payment.map((r) => r.due),
    ['2027-02-28', '2027-03-31', '2027-04-30'],
  );
});
test('a payment on the due date includes the regular principal once and settles contractual interest', () => {
  const c = { ...loan, method: 'DIFFERENTIAL', annual: 1200, basis: 360 };
  const result = loanPrepayment(c, c.firstDue, 60000n);
  assert.equal(result.extra.interest, 1240n);
  assert.equal(result.extra.balance, 60000n);
  assert.deepEqual(
    result.payment.map((r) => r.principal),
    [20000n, 20000n, 20000n],
  );
  assert.throws(() => loanPrepayment(c, c.firstDue, 10000n), RangeError);
});
test('a one kopek remainder cannot generate empty transfers', () => {
  const result = loanPrepayment(loan, loan.start, 119999n);
  assert.deepEqual(
    result.payment.map((r) => r.principal),
    [1n],
  );
  assert.deepEqual(
    result.term.map((r) => r.principal),
    [1n],
  );
});
