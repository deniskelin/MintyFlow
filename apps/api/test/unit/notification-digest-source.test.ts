import { expect, expectTypeOf, test } from 'vitest';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { digestOperations, readDigestSource } from '../../src/notification-digest-source.js';
import { digestInterval } from '../../src/notification-digest-time.js';

const interval = digestInterval({ frequency: 'daily', time: '09:00' }, 'UTC', new Date('2026-12-30T09:00Z'));
const account = { id: 'rub', currency: 'RUB', fx: null, archivedOn: null };
const payment = { id: 'pay', accountId: 'rub', date: interval.from, amount: 2000n };
const op = {
  id: 'op',
  accountId: 'rub',
  kind: 'EXPENSE' as const,
  due: interval.date,
  creditKey: null,
  amount: 6000n,
  closed: false,
  cancelled: false,
  payments: [payment],
};

test('uses payment dates for facts and all confirmations for the open amount, skips completed and cancelled plans', () => {
  const rows = digestOperations(
    'p',
    interval,
    [account],
    [
      {
        ...op,
        payments: [
          payment,
          { ...payment, date: '2026-12-22', id: 'old' },
          { ...payment, date: interval.date, id: 'new', amount: 500n },
        ],
      },
      { ...op, id: 'tomorrow', due: '2026-12-31', payments: [] },
      { ...op, id: 'last', due: '2027-01-05', payments: [] },
      { ...op, id: 'later', due: '2027-01-06', payments: [] },
      { ...op, id: 'debt', due: '2026-12-28', payments: [] },
      { ...op, id: 'closed', closed: true, payments: [] },
      { ...op, id: 'cancelled', cancelled: true, payments: [] },
      { ...op, id: 'paid', amount: 2000n, payments: [{ ...payment, date: '2026-12-15' }] },
      { ...op, id: 'transfer', kind: 'TRANSFER_IN' },
      { ...op, id: 'refund', kind: 'REFUND', payments: [{ ...payment, id: 'back' }] },
    ],
  );
  expect(rows.map((r) => [r.id, r.section, r.money?.minor])).toEqual([
    ['pay', 'expenses', 2000n],
    ['op', 'week', 1500n],
    ['op', 'today', 1500n],
    ['tomorrow', 'week', 6000n],
    ['tomorrow', 'tomorrow', 6000n],
    ['last', 'week', 6000n],
    ['debt', 'debts', 6000n],
    ['back', 'expenses', -2000n],
  ]);
  expect(rows.find((r) => r.section === 'debts')?.importance).toBe('critical');
});

test('native amounts come from the FX book and never from the RUB valuation', () => {
  const id = 'aa999999-9999-4999-8999-999999999999';
  const base = { name: 'plan', rateDate: interval.from, micros: '90000000', revision: 1 };
  const usd = {
    ...account,
    id: 'usd',
    currency: 'USD',
    fx: {
      version: 1,
      rates: [],
      entries: [{ ...base, id: 'expense', date: interval.from, kind: 'EXPENSE', minor: '-20', rub: '-1800' }],
      plans: [{ ...base, id, date: interval.date, kind: 'INCOME', minor: '10', rub: '900' }],
    },
  };
  const rows = digestOperations(
    'p',
    interval,
    [usd],
    [
      {
        ...op,
        id: 'expense',
        accountId: 'usd',
        closed: true,
        payments: [{ ...payment, amount: 1800n, accountId: 'usd' }],
      },
      { ...op, id, accountId: 'usd', kind: 'INCOME', amount: 900n, payments: [] },
      { ...op, id: 'unknown', accountId: 'usd', payments: [] },
    ],
  );
  expect(rows.map((r) => [r.section, r.money])).toEqual([
    ['expenses', { currency: 'USD', minor: 20n }],
    ['week', { currency: 'USD', minor: 10n }],
    ['today', { currency: 'USD', minor: 10n }],
  ]);
});

test('reads only active membership and own signals, refreshes access on every assembly', async () => {
  expectTypeOf<Prisma.TransactionClient>().toMatchTypeOf<Parameters<typeof readDigestSource>[0]>();
  const input = { interval, timezone: 'UTC', userId: 'u', portfolioIds: ['p'] };
  let active = true;
  const reader: Parameters<typeof readDigestSource>[0] = {
    portfolio: {
      findMany: (query) => {
        expect(query.where).toEqual({
          id: { in: ['p'] },
          archived: false,
          purgeAt: null,
          OR: [
            { owner: { id: 'u', status: 'ACTIVE' } },
            { members: { some: { userId: 'u', user: { status: 'ACTIVE' } } } },
          ],
        });
        expect(query.select.operations.where).toMatchObject({ purgeAt: null, suspended: false });
        expect(query.select.notifications.where).toMatchObject({
          userId: 'u',
          OR: [
            { status: 'active' },
            { status: 'informational', updatedAt: { gte: new Date('2026-12-29'), lt: new Date('2026-12-30') } },
          ],
        });
        return Promise.resolve(
          active
            ? [
                {
                  id: 'p',
                  types: [{ accounts: [account] }],
                  operations: [op],
                  notifications: ['cashGap', 'budgetExceeded', 'goalDue', 'accessRevoked'].map((type) => ({
                    type,
                    id: type,
                    date: null,
                    importance: 'critical',
                  })),
                },
              ]
            : [],
        );
      },
    },
  };
  const result = await readDigestSource(reader, input);
  expect(result.accessiblePortfolioIds).toEqual(['p']);
  expect(result.items.map((r) => r.section)).toEqual(['expenses', 'week', 'today', 'risks', 'budgets', 'goals']);
  active = false;
  expect(await readDigestSource(reader, input)).toEqual({ accessiblePortfolioIds: [], items: [] });
});
