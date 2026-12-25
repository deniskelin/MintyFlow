import { expect, test } from 'vitest';
import {
  cardTemplateSchema,
  preferencesSchema,
  creditSaveInputSchema,
  type CreditReport,
} from '@mintyflow/contracts';
import {
  allowanceUsage,
  applyCardTemplate,
  cardAvailability,
  nextPayment,
  openCardBills,
  paidUsage,
  portfolioOpenBills,
  summarizeCards,
  usageMeter,
  usagePercent,
} from './card-summary';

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

type Bill = CreditReport['bills'][number];
const bill = (patch: Partial<Bill>): Bill => ({
  due: '2026-01-10',
  amount: '1000',
  paid: '0',
  minimum: '500',
  target: '1000',
  covered: '0',
  remaining: '0',
  late: false,
  ...patch,
});
const usage = (used: string, planned: string, free: string) => ({
  used,
  planned,
  free,
  next: '',
  after: free,
});

test('open bills expose outstanding, minimum, planning gap and pending facts', () => {
  const bills = [
    bill({ due: '2026-01-10', amount: '1000', paid: '200', minimum: '500', covered: '100', remaining: '300' }),
    bill({ due: '2026-01-05', amount: '800', paid: '800', minimum: '100' }),
    bill({ due: '2026-01-15', amount: '600', paid: '300', minimum: '300', covered: '500', remaining: '100' }),
  ];
  const auto = openCardBills(bills, 'AUTO');
  expect(auto).toHaveLength(2);
  expect(auto[0]).toMatchObject({
    due: '2026-01-10',
    outstanding: 800n,
    minimumLeft: 300n,
    minimumDone: false,
    minimumPending: true,
    auto: 300n,
    gap: 400n,
  });
  expect(auto[1]).toMatchObject({
    due: '2026-01-15',
    outstanding: 300n,
    minimumLeft: 0n,
    minimumDone: true,
    minimumPending: false,
    auto: 100n,
    gap: 0n,
  });
  expect(openCardBills([bills[0]!], 'OFFER')[0]).toMatchObject({ auto: 0n, gap: 700n });
  expect(portfolioOpenBills([{ bills: [bills[2]!, bills[0]!] }, { bills: [bills[1]!] }]).map((b) => b.due)).toEqual(
    ['2026-01-10', '2026-01-15'],
  );
});

test('next payment sums open bills due within thirty days of the date', () => {
  const reports = [
    {
      bills: [
        bill({ due: '2025-12-31', amount: '100' }),
        bill({ due: '2026-01-01', amount: '200', paid: '50' }),
        bill({ due: '2026-01-31', amount: '300' }),
        bill({ due: '2026-02-01', amount: '400' }),
        bill({ due: '2026-01-15', amount: '500', paid: '500' }),
      ],
    },
    { bills: [bill({ due: '2026-01-20', amount: '150' })] },
  ];
  expect(nextPayment(reports, '2026-01-01')).toBe(600n);
  expect(nextPayment(reports, '2026-01-02')).toBe(850n);
});

test('usage percent floors debt and the meter clamps display', () => {
  expect(usagePercent(0n, 500n)).toBeNull();
  expect(usagePercent(1000n, 0n)).toBe(0);
  expect(usagePercent(1000n, 250n)).toBe(25);
  expect(usagePercent(1000n, 999n)).toBe(99);
  expect(usagePercent(1000n, 1250n)).toBe(125);
  expect(usageMeter(null)).toBe(0);
  expect(usageMeter(125)).toBe(100);
  expect(usageMeter(-3)).toBe(0);
  expect(usageMeter(42)).toBe(42);
});

test('summary totals debt, limit, available and usage across cards', () => {
  const policy = {
    mode: 'EACH' as const,
    eligible: ['WITHDRAW'],
    applies: ['WITHDRAW'],
    start: '2026-01-01',
    interestLimit: 'LINKED' as const,
    cap: '1000',
    paidCap: '500',
    planning: 'ONLY' as const,
  };
  const cards = [
    { limit: '1000', balance: '-250', credit: null },
    { limit: '500', balance: '100', credit: null },
    {
      limit: '2000',
      balance: '-1000',
      credit: policy,
      report: {
        available: '1000',
        withdrawalUsage: { fee: usage('700', '400', '0'), interest: null },
        bills: [
          bill({ due: '2026-01-12', amount: '900', paid: '400', minimum: '500' }),
          bill({ due: '2026-01-03', amount: '200', paid: '200', minimum: '0' }),
        ],
      },
    },
  ];
  const summary = summarizeCards(cards, '2026-01-15');
  expect(summary).toMatchObject({ limit: 3500n, debt: 1250n, available: 2250n, usagePercent: 35 });
  expect(summary.rows[2]).toMatchObject({
    debt: 1000n,
    limit: 2000n,
    usagePercent: 50,
    paid: { cap: 500n, used: 100n, left: 400n, exceeded: false },
  });
  expect(summary.rows[2]!.openBills?.map((entry) => entry.outstanding)).toEqual([500n]);
  expect(summary.rows[0]!.openBills).toBeNull();
  expect(summary.rows[0]!.paid).toBeNull();
});

test('paid usage and allowance progress derive from policy and usage', () => {
  expect(paidUsage({ cap: '1000', paidCap: '0' }, usage('0', '0', '1000'))).toBeNull();
  expect(paidUsage({ cap: '1000' }, usage('0', '0', '1000'))).toBeNull();
  expect(paidUsage({ cap: '1000', paidCap: '500' }, usage('700', '400', '0'))).toEqual({
    cap: 500n,
    used: 100n,
    left: 400n,
    exceeded: false,
  });
  expect(paidUsage({ cap: '1000', paidCap: '500' }, usage('1400', '200', '0'))).toEqual({
    cap: 500n,
    used: 600n,
    left: 0n,
    exceeded: true,
  });
  expect(allowanceUsage('1000', usage('400', '200', '600'), 600n)).toMatchObject({
    cap: 1000n,
    used: 400n,
    planned: 200n,
    excess: -400n,
    progress: 40,
    limited: false,
  });
  expect(allowanceUsage('1000', usage('1200', '100', '0'), 300n)).toMatchObject({
    cap: 1000n,
    excess: 300n,
    progress: 100,
    limited: true,
  });
  expect(allowanceUsage('0', usage('0', '0', '0'), null)).toEqual({
    cap: 0n,
    used: 0n,
    planned: 0n,
    excess: 0n,
    progress: 0,
    limited: true,
  });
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
