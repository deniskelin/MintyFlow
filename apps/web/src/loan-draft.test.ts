import { expect, test } from 'vitest';
import { loanTemplateSchema, preferencesSchema, type LoanDraft } from '@mintyflow/contracts';
import { asTemplate, initialDraft, reviewDraft, totals } from './loan-draft';

const start = '2026-01-01',
  debt = '1000000';
const quick = { ...initialDraft(debt, start), firstDue: '2026-01-31', months: '3' };
function check(changes: Partial<LoanDraft>, source?: string) {
  return reviewDraft({ ...quick, ...changes }, debt, start, source);
}

test('quick entry is an explicit estimate while the annual rate and payment are unknown', () => {
  expect(quick.method).toBe('ANNUITY');
  const estimate = check({});
  expect(estimate.errors).toEqual([]);
  expect(estimate.warnings).toHaveLength(2);
  expect(estimate.rows.map((r) => r.principal)).toEqual(['333333', '333333', '333334']);
  expect(check({ annual: '0', payment: '3333,33' }).warnings).toEqual([]);
  expect(check({ annual: '12', payment: '3333,33' }).warnings).toHaveLength(1);
});

test('terms are loan-specific and accrual is independent of payment shifts', () => {
  const first = check({ basis: '360', annual: '12', weekend: 'NEXT', method: 'BULLET', payment: '10100' });
  expect(first.rows).toEqual([
    { due: '2026-02-02', scheduled: '2026-01-31', principal: debt, interest: '10000', fee: '0' },
  ]);
  expect(initialDraft(debt, start, first.terms)).toEqual(first.terms);
  expect(initialDraft(debt, '2026-02-01', { ...first.terms, amount: '10000.00' }).start).toBe(start);
  expect(check({ annual: '12', method: 'BULLET' }).rows[0]?.interest).toBe('9863');
  expect(check({ annual: '12', method: 'BULLET', rates: '16.01.2026;0', basis: '360' }).rows[0]?.interest).toBe(
    '5000',
  );
});
test('past payments reconcile outstanding debt without new historical operations', () => {
  const detail = {
    mode: 'detail',
    issued: '2025-11-30',
    original: '12000',
    history: '30.12.2025;2000;500;20',
  } as const;
  const result = check(detail);
  expect(result.errors).toEqual([]);
  expect(result.rows).toHaveLength(3);
  expect(totals(result.rows).principal).toBe(BigInt(debt));
  expect(result.terms.history).toBe(detail.history);
  expect(check({ ...detail, original: '11000' }).errors).toHaveLength(1);
  expect(check({ ...detail, issued: '2025-12-31' }).errors).toHaveLength(1);
  expect(check({ ...detail, mode: 'quick' }).terms.history).toBe('');
});
test.each([
  { annual: '12', payment: '1' },
  { firstDue: start },
  { amount: '99' },
  { months: '0' },
  { months: '1201' },
  { rates: '01.01.2028;12' },
  { rates: '01.01.2026;15' },
])('flags inconsistent conditions %j before preview', (fields) => {
  expect(check(fields).errors.length).toBeGreaterThan(0);
});
test('bank upload normalizes kopeks, gives reproducible replacement rows and reports invalid lines', () => {
  const csv = 'Дата;Долг;Проценты;Комиссия\r\n20.02.2026;5 000;12,35;5\n2026-03-20\t5000\t5\t0';
  const input = { mode: 'import' } as const;
  const report = check(input, csv);
  expect(report.errors).toEqual([]);
  expect(totals(report.rows)).toEqual({ principal: 1000000n, interest: 1735n, fee: 500n, total: 1002235n });
  expect(check(input, csv).rows).toEqual(report.rows);
  const invalid = check(input, csv + '\n31.02.2026;5;4;3\n2026-03-20;4;2;3');
  expect(invalid.errors[0]).toContain('Строка 4');
  expect(invalid.errors[1]).toContain('Строка 5');
  expect(invalid.rows).toHaveLength(2);
  expect(check(input, '2026-03-20,500,40,1').errors).toHaveLength(1);
});
test('templates only contain reusable terms', () => {
  const item = asTemplate(
    { ...quick, annual: '8,75', history: 'private', original: '20000', payment: '1000' },
    ' Семейная ипотека ',
  );
  expect(item).toEqual({
    name: 'Семейная ипотека',
    annual: '8,75',
    method: 'ANNUITY',
    basis: '365',
    weekend: 'KEEP',
    rounding: 'HALF_UP',
  });
  expect(preferencesSchema.parse({ loanTemplates: [item] }).loanTemplates).toEqual([item]);
  for (const key of ['id', 'accountId', 'amount', 'history', 'payment', 'issued', 'rates']) {
    expect(loanTemplateSchema.safeParse({ ...item, [key]: 'sensitive' }).success).toBe(false);
  }
});
