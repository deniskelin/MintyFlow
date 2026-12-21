import { expect, test } from 'vitest';
import { cardTemplateSchema, preferencesSchema, creditSaveInputSchema } from '@mintyflow/contracts';
import { applyCardTemplate, cardAvailability, summarizeCards } from './card-summary';

test('only applicable active withdrawal rules contribute, with no negative credit', () => {
  const usage = { used: '0', free: '500', planned: '200', after: '300', next: '' };
  const card = {
    limit: '400',
    balance: '0',
    credit: {
      start: '2026-01-01',
      mode: 'EACH' as const,
      eligible: ['WITHDRAW'],
      applies: ['TRANSFER'],
      interestLimit: {
        start: '2026-02-01',
        applies: ['WITHDRAW' as const],
        cap: '500',
        period: 'ONCE' as const,
        cycle: 30,
        days: 30,
        monthDay: 1,
      },
    },
    report: { available: '400', withdrawalUsage: { fee: usage, interest: usage } },
  };
  expect(cardAvailability(card, '2026-01-31')).toMatchObject({ fee: null, interest: null });
  expect(cardAvailability(card, '2026-02-01')).toMatchObject({ fee: null, interest: 400n });
  expect(cardAvailability({ ...card, report: { ...card.report, available: '-10' } }, '2026-02-01')).toMatchObject({
    available: 0n,
    interest: 0n,
  });
});

test('limits each allowance before adding cards, counts zero but marks incomplete totals', () => {
  const policy = {
    mode: 'EACH' as const,
    eligible: ['WITHDRAW'],
    applies: ['WITHDRAW'],
    start: '2026-01-01',
    interestLimit: 'LINKED' as const,
  };
  const usage = (free: string) => ({ free, used: '0', next: '', planned: '0', after: free });
  const row = (available: string, free: string) => ({
    limit: available,
    balance: '0',
    credit: policy,
    report: { available, withdrawalUsage: { fee: usage(free), interest: usage(free) } },
  });
  const summary = summarizeCards(
    [row('100', '500'), row('500', '0'), { limit: '200', balance: '-50', credit: null }],
    '2026-12-01',
  );
  expect(summary.available).toBe(750n);
  expect(summary.interest).toEqual({ amount: 100n, count: 2 });
  expect(summary.fee).toEqual({ amount: 100n, count: 2 });
  expect(summary.rows.map((r) => r.interest)).toEqual([100n, 0n, null]);
});

test('personal templates keep independent rules but neither counter nor card history', () => {
  const conditions = {
    cap: '10000000',
    applies: ['WITHDRAW'],
    days: 30,
    cycle: 30,
    monthDay: 1,
    period: 'MONTH',
    start: '2026-01-01',
    reset: '2026-01-02',
    used: '5000000',
  };
  const template = cardTemplateSchema.parse({
    ...conditions,
    name: 'Карта',
    interestLimit: { ...conditions, period: 'YEAR' },
    annual: 1000,
    feeRate: 300,
    low: '0',
    high: '0',
    basis: 'ALL',
    mode: 'CALENDAR',
    closingDay: 18,
    paymentDay: 11,
    grace: 50,
    eligible: ['WITHDRAW'],
    strategy: 'GRACE',
    rate: 500,
    minimum: '0',
    percent: 10000,
    fixed: '0',
    manual: [{ amount: '99' }],
    interest: '555',
    source: 'old',
    draws: [{}],
    targets: {},
    paymentDue: '2026-01-12',
  });
  const saved = preferencesSchema.parse({ cardTemplates: [template], cardLimits: true });
  expect(saved.cardTemplates).toEqual([template]);
  expect(template).toMatchObject({ mode: 'CALENDAR', closingDay: 18, paymentDay: 11 });
  const next = creditSaveInputSchema.parse(applyCardTemplate(template, '2026-12-01', 2));
  expect(next).toMatchObject({
    revision: 2,
    cap: '10000000',
    start: '2026-12-01',
    planning: 'ONLY',
    mode: 'CALENDAR',
    closingDay: 18,
    paymentDay: 11,
    interestLimit: { period: 'YEAR', start: '2026-12-01', cap: '10000000' },
  });
  for (const field of ['used', 'reset', 'manual', 'interest', 'draws', 'source', 'targets', 'paymentDue']) {
    expect(template).not.toHaveProperty(field);
    expect(template.interestLimit).not.toHaveProperty(field);
  }
});
