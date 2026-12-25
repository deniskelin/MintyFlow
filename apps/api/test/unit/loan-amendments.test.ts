import { test, expect } from 'vitest';
import { amendLoan } from '../../src/loan-amendments';

const rows = ['2027-01-31', '2027-02-28', '2027-03-31'].map((due) => ({
  due,
  principal: '100000',
  interest: '0',
  fee: '0',
}));
const effective = '2027-02-01';
test.each(['INSURANCE', 'COMMISSION', 'PENALTY'] as const)('adds %s only to the next due payment', (kind) => {
  const next = amendLoan(rows, {}, { kind, effective, amount: '550' }).rows;
  expect(next.map((r) => r.fee)).toEqual(['0', '550', '0']);
  expect(next[1]?.penalty).toBe(kind === 'PENALTY' ? '550' : undefined);
  expect(rows[1]?.fee).toBe('0');
});
test('move keeps the accrual date, interest-free holiday shifts all remaining dates', () => {
  const moved = amendLoan(rows, {}, { kind: 'MOVE', effective, due: '2027-03-01' });
  expect(moved.rows[1]).toMatchObject({ due: '2027-03-01', scheduled: '2027-02-28' });
  expect(amendLoan(rows, {}, { kind: 'HOLIDAY', effective, months: 1 }).rows.map((r) => r.due)).toEqual([
    '2027-01-31',
    '2027-03-28',
    '2027-04-30',
  ]);
});
const terms = {
  mode: 'quick',
  method: 'DIFFERENTIAL',
  annual: '0',
  basis: '360',
  rounding: 'HALF_UP',
  weekend: 'KEEP',
  start: '2027-01-01',
  firstDue: '2027-01-31',
  amount: '3000',
  months: '3',
  payment: '',
  issued: '',
  original: '',
  history: '',
  rates: '',
} as const;
test('splits the accrual period at the rate change', () => {
  const next = amendLoan(rows, terms, { kind: 'RATE', effective, annual: 1800 });
  expect(next.rows.map((r) => r.interest)).toEqual(['0', '2700', '1550']);
});
test.each(['REFINANCE', 'RESTRUCTURE'] as const)('replaces only the outstanding schedule for %s', (kind) => {
  const next = amendLoan(rows, terms, {
    kind,
    effective,
    annual: 0,
    months: 4,
    firstDue: '2027-03-01',
    method: 'ANNUITY',
    name: 'Новый',
  });
  expect(next.rows.map((r) => r.principal)).toEqual(['100000', '50000', '50000', '50000', '50000']);
  expect(next.terms).toMatchObject({ start: effective, amount: '2000.00' });
});
test('a later rate change starts at the new contract, excluding the previous contract period', () => {
  const next = amendLoan(rows, terms, {
    kind: 'REFINANCE',
    effective,
    annual: 1800,
    months: 2,
    firstDue: '2027-03-01',
    method: 'DIFFERENTIAL',
    name: 'Новый',
  });
  const changed = amendLoan(next.rows, next.terms, { kind: 'RATE', effective: '2027-02-11', annual: 0 });
  expect(changed.rows.map((r) => r.interest)).toEqual(['0', '1000', '0']);
});

test('rejects duplicate bank penalties, invalid dates and replacement of a pinned instalment', () => {
  const penalty = { kind: 'PENALTY', effective, amount: '550' } as const;
  const first = amendLoan(rows, {}, penalty);
  expect(() => amendLoan(first.rows, {}, penalty)).toThrow();
  expect(() => amendLoan(rows, {}, { kind: 'MOVE', effective, due: '2027-03-31' })).toThrow();
  expect(() =>
    amendLoan(
      rows.map((r) => ({ ...r, pinned: true })),
      terms,
      { kind: 'RESTRUCTURE', effective, annual: 0, months: 1, method: 'ANNUITY', firstDue: '2027-04-01' },
    ),
  ).toThrow();
});
