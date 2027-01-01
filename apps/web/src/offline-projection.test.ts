import { expenseInsights } from '@mintyflow/core';
import { accountSchema, workspaceDataSchema, type WorkspaceData } from '@mintyflow/contracts';
import { describe, expect, test } from 'vitest';
import {
  offlineCommandPath,
  offlineCommandRequestFromPath,
  offlineRead,
  offlineReadPath,
  parseOfflineCommand,
  projectOfflineSnapshot,
  type OfflineCommandRequest,
  type OfflineReadRequest,
  type OfflineSnapshot,
  type OutboxCommand,
  type ParsedOfflineCommand,
} from './offline-projection';
import { applyCommandEdit, commandStillPermitted, labelForAction } from './offline/engine';
import { loanPlanRu } from './loan-plan-ru';
import { ru } from './ru';

const portfolioId = '10000000-0000-4000-8000-000000000001';
const otherPortfolioId = '10000000-0000-4000-8000-000000000002';
const debitTypeId = '20000000-0000-4000-8000-000000000001';
const loanTypeId = '20000000-0000-4000-8000-000000000002';
const expenseAccountId = '30000000-0000-4000-8000-000000000001';
const incomeAccountId = '30000000-0000-4000-8000-000000000002';
const loanAccountId = '30000000-0000-4000-8000-000000000003';
const operationId = '40000000-0000-4000-8000-000000000001';
const incomeOperationId = '40000000-0000-4000-8000-000000000002';
const openOperationId = '40000000-0000-4000-8000-000000000003';
const transferGroup = '50000000-0000-4000-8000-000000000001';
const transferOutId = '40000000-0000-4000-8000-000000000004';
const transferInId = '40000000-0000-4000-8000-000000000005';
const generatedId = '60000000-0000-4000-8000-000000000001';
const categoryId = '70000000-0000-4000-8000-000000000001';
const paymentId = '80000000-0000-4000-8000-000000000001';
const incomePaymentId = '80000000-0000-4000-8000-000000000002';

type RawAccount = {
  id: string;
  typeId: string;
  name: string;
  bank: { id: string; name: string } | null;
  currency: string;
  opening: string;
  balance: string;
  limit: string;
  overdueIncome: boolean;
  overdueExpense: boolean;
  forbidNegative: boolean;
  archivedOn: string | null;
  credit: null;
  creditRevision: number;
  statements: unknown[];
  createdAt: string;
  rules: unknown[];
};

function account(id: string, typeId: string, name: string, balance: string): RawAccount {
  return {
    id,
    typeId,
    name,
    bank: null,
    currency: 'RUB',
    opening: '2026-12-01',
    balance,
    limit: '0',
    overdueIncome: false,
    overdueExpense: true,
    forbidNegative: false,
    archivedOn: null,
    credit: null,
    creditRevision: 0,
    statements: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    rules: [],
  };
}

function operation(overrides: Record<string, unknown>) {
  return {
    portfolioId,
    authorId: null,
    kind: 'EXPENSE',
    group: null,
    transfer: null,
    loanPenalty: null,
    detached: false,
    cancelled: false,
    sourceId: null,
    name: '',
    comment: '',
    categoryId: null,
    accountId: expenseAccountId,
    planned: '2026-12-12',
    due: '2026-12-12',
    amount: '10000',
    position: '1',
    revision: 1,
    closed: false,
    tags: [],
    initialPlan: null,
    creditKey: null,
    creditTransfer: false,
    seriesId: null,
    slot: null,
    scheduled: null,
    manualDate: false,
    provisional: false,
    exception: false,
    suspended: false,
    payments: [],
    splits: [],
    ...overrides,
  };
}

function makeSnapshot(): OfflineSnapshot {
  const typeRules = [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'OWN' }];
  const debitType = {
    id: debitTypeId,
    name: 'Дебетовая',
    base: 'DEBIT',
    color: '#059669',
    icon: '●',
    rules: typeRules,
    accounts: [
      account(expenseAccountId, debitTypeId, 'Карта', '1000000'),
      account(incomeAccountId, debitTypeId, 'Зарплатный', '500000'),
    ],
  };
  const loanType = {
    id: loanTypeId,
    name: 'Кредит',
    base: 'LOAN',
    color: '#dc2626',
    icon: '●',
    rules: typeRules,
    accounts: [account(loanAccountId, loanTypeId, 'Заём', '-200000')],
  };
  return {
    userId: 'user-1',
    version: 'v1',
    today: '2026-12-12',
    onboarded: true,
    allSelected: true,
    selection: [portfolioId],
    trash: [],
    portfolios: [
      {
        id: portfolioId,
        name: 'Семья',
        color: '#059669',
        minimum: '0',
        archived: false,
        role: 'OWNER',
        calendar: { loaded: true, available: true, offer: false, changes: [] },
        series: [],
        templates: [],
        categories: [{ id: categoryId, name: 'Еда', archived: false }],
        cancelledTransfers: 0,
        envelopes: [],
        credits: [],
        banks: [],
        types: [debitType, loanType],
        operations: [
          operation({
            id: operationId,
            name: 'Продукты',
            kind: 'EXPENSE',
            amount: '10000',
            due: '2026-12-05',
            closed: true,
            branch: 'payment',
            payments: [
              {
                id: paymentId,
                operationId,
                accountId: expenseAccountId,
                date: '2026-12-05',
                amount: '10000',
                batch: null,
              },
            ],
          }),
          operation({
            id: incomeOperationId,
            name: 'Зарплата',
            kind: 'INCOME',
            accountId: incomeAccountId,
            amount: '50000',
            due: '2026-12-10',
            position: '2',
            closed: true,
            payments: [
              {
                id: incomePaymentId,
                operationId: incomeOperationId,
                accountId: incomeAccountId,
                date: '2026-12-10',
                amount: '50000',
                batch: null,
              },
            ],
          }),
          operation({
            id: openOperationId,
            name: 'Подписка',
            amount: '10000',
            due: '2026-12-20',
            position: '3',
            closed: false,
          }),
          operation({
            id: transferOutId,
            kind: 'TRANSFER_OUT',
            group: transferGroup,
            accountId: expenseAccountId,
            amount: '5000',
            due: '2026-12-12',
            position: '4',
            revision: 2,
            closed: false,
          }),
          operation({
            id: transferInId,
            kind: 'TRANSFER_IN',
            group: transferGroup,
            accountId: incomeAccountId,
            amount: '5000',
            due: '2026-12-12',
            position: '5',
            revision: 2,
            closed: false,
          }),
        ],
        loanPlans: {
          [loanAccountId]: {
            revision: 2,
            sourceId: null,
            terms: { start: '2026-12-01' },
            rows: [{ group: transferGroup }],
          },
        },
      },
      {
        id: otherPortfolioId,
        name: 'Чужой',
        color: '#000000',
        minimum: '0',
        archived: false,
        role: 'OWNER',
        calendar: { loaded: true, available: true, offer: false, changes: [] },
        series: [],
        templates: [],
        categories: [],
        cancelledTransfers: 0,
        envelopes: [],
        banks: [],
        types: [],
        operations: [],
        credits: [],
      },
    ],
  } as unknown as OfflineSnapshot;
}

function snapshot(): OfflineSnapshot {
  return JSON.parse(JSON.stringify(makeSnapshot())) as OfflineSnapshot;
}

function command(parsed: ParsedOfflineCommand, id = 'cmd-' + parsed.action): OutboxCommand {
  return {
    id,
    userId: 'user-1',
    createdAt: 1,
    action: parsed.action,
    portfolioId: parsed.portfolioId,
    endpoint: parsed.endpoint,
    body: parsed.body,
    summary: parsed.summary,
    targetIds: parsed.targetIds,
    ...(parsed.targetGroup === undefined ? {} : { targetGroup: parsed.targetGroup }),
    dependsOn: parsed.dependsOn,
    status: 'pending',
    attempts: 0,
  };
}

describe('offline projection reads', () => {
  test('Старый снимок RUB и оценённый валютный остаток имеют одинаковый вклад в капитал', () => {
    const source = snapshot();
    const date = '2026-12-12';
    const read = () =>
      (offlineRead(source, { kind: 'workspace', date, today: date }) as WorkspaceData).portfolios[0]!;
    const before = read();
    const raw = source.portfolios[0]!.types[0]!.accounts[0]!;
    const fx = {
      version: 1,
      rates: [{ currency: 'USD', date: '2026-12-01', micros: '100000000' }],
      entries: [
        {
          id: 'opening',
          kind: 'OPEN',
          date: '2026-12-01',
          minor: '10000',
          rub: '1000000',
          micros: '100000000',
          rateDate: '2026-12-01',
          name: 'Карта',
        },
      ],
    };
    Object.assign(raw, { currency: 'USD', fx });
    const after = read();
    expect(after.totals).toEqual(before.totals);
    const result = after.accounts.find((a) => a.id === raw.id)!;
    expect(accountSchema.safeParse({ ...result, fx: { ...fx, version: 2 } }).success).toBe(false);
    expect(accountSchema.safeParse({ ...result, fx: null }).success).toBe(false);
    expect(after.accounts.find((a) => a.id === raw.id)).toMatchObject({ fx, currency: 'USD' });
    expect(() =>
      parseOfflineCommand(
        { snapshot: source, base: source, outbox: [], newId: () => generatedId },
        {
          kind: 'operation.create',
          portfolioId,
          input: { accountId: raw.id, date, amount: '100', kind: 'EXPENSE', done: true },
        },
      ),
    ).toThrow(ru.offlineQueueInvalid);
  });
  test('расчёт по снимку учитывает только факт выбранных портфелей', () => {
    const source = snapshot();
    const portfolio = source.portfolios[0]!;
    Object.assign(portfolio.operations[0]!, { categoryId });
    Object.assign(portfolio, {
      envelopes: [
        {
          id: 'budget',
          categoryId,
          month: '2026-12',
          amount: '20000',
          portfolioId,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const today = '2026-12-12';
    const read = (snapshot: OfflineSnapshot) => {
      const data = offlineRead(snapshot, { kind: 'workspace', date: today, today }) as WorkspaceData;
      return expenseInsights(data.rows, portfolio.envelopes, { from: '2026-12-01', to: '2026-12-31' }, today);
    };
    expect(read(source).pace).toEqual([
      { categoryId, budget: 20000n, spent: 10000n, forecast: 25833n, exhaustion: '2026-12-24' },
    ]);
    expect(read({ ...source, selection: [], allSelected: false }).pace).toEqual([]);
  });
  test('offline reports enforce calendar limits before looking up the portfolio', () => {
    const source = snapshot();
    const today = '2026-01-15';
    const portfolio = '99999999-0000-4000-8000-000000000009';
    const input = { from: '2024-01-31', today, portfolio };
    expect(() => offlineRead(source, { kind: 'analytics', input: { ...input, to: '2026-12-31' } })).toThrow(
      ru.denied,
    );
    expect(() => offlineRead(source, { kind: 'analytics', input: { ...input, to: '2027-01-01' } })).toThrow(
      ru.badData,
    );
    const forecast = { metric: 'free', start: '2026-01-01', today, portfolio };
    expect(() => offlineRead(source, { kind: 'forecast', input: { ...forecast, months: 36 } })).toThrow(ru.denied);
    expect(() => offlineRead(source, { kind: 'forecast', input: { ...forecast, months: 37 } })).toThrow(ru.badData);
  });

  test('reports ignore saved snapshot selection when no portfolio is requested', () => {
    const source = { ...snapshot(), selection: [], allSelected: false };
    const today = '2026-12-12';
    const input = { from: '2026-12-01', to: '2026-12-31', today };
    expect(offlineRead(source, { kind: 'workspace', date: today, today })).toMatchObject({
      selection: [],
      allSelected: false,
      rows: [],
    });
    expect(offlineRead(source, { kind: 'analytics', input })).toMatchObject({
      stats: { income: '50000', expense: '10000' },
    });
    expect(offlineRead(source, { kind: 'analytics', input: { ...input, portfolio: portfolioId } })).toMatchObject({
      stats: { income: '50000', expense: '10000' },
    });
  });

  test('explicit forecast can read an archive but analytics cannot fall back to another portfolio', () => {
    const source = snapshot();
    source.portfolios[0]!.archived = true;
    const today = '2026-12-12';
    const from = '2026-12-01';
    const forecast = { metric: 'free', start: from, months: 1, today };
    expect(offlineRead(source, { kind: 'forecast', input: { ...forecast, portfolio: portfolioId } })).toHaveLength(
      31,
    );
    expect(() =>
      offlineRead(source, { kind: 'analytics', input: { from, to: today, today, portfolio: portfolioId } }),
    ).toThrow(ru.denied);
    expect(() =>
      offlineRead(source, {
        kind: 'forecast',
        input: { ...forecast, portfolio: '99999999-0000-4000-8000-000000000009' },
      }),
    ).toThrow(ru.denied);
  });

  test('workspace selection excludes stale and archived ids, with no fallback to all', () => {
    const source = snapshot();
    source.portfolios[0]!.archived = true;
    source.selection = [portfolioId, '99999999-0000-4000-8000-000000000009'];
    source.allSelected = false;
    const today = '2026-12-12';
    expect(offlineRead(source, { kind: 'workspace', date: today, today })).toMatchObject({
      selection: [],
      allSelected: false,
      rows: [],
    });
  });

  const cases: {
    name: string;
    request: OfflineReadRequest;
    verify: (result: unknown) => void;
  }[] = [
    {
      name: 'workspace',
      request: { kind: 'workspace', date: '2026-12-12', today: '2026-12-12' },
      verify: (result) => {
        const data = result as WorkspaceData;
        expect(data.portfolios).toHaveLength(2);
        expect(data.portfolios[0]).toMatchObject({ id: portfolioId, role: 'OWNER' });
        expect(data.portfolios[0]!.accounts).toHaveLength(3);
        expect(data.summary).toBeDefined();
        expect(data.rows.length).toBeGreaterThan(0);
      },
    },
    {
      name: 'forecast',
      request: {
        kind: 'forecast',
        input: { metric: 'free', months: 12, start: '2026-12-01', today: '2026-12-12', portfolio: portfolioId },
      },
      verify: (result) => {
        const days = result as { date: string; open: string }[];
        expect(days.length).toBeGreaterThan(0);
        expect(days[0]!.date).toBe('2026-12-01');
        expect(typeof days[0]!.open).toBe('string');
      },
    },
    {
      name: 'analytics',
      request: {
        kind: 'analytics',
        input: { from: '2026-12-01', to: '2026-12-31', today: '2026-12-12', portfolio: portfolioId },
      },
      verify: (result) => {
        const report = result as { stats: { income: string; expense: string }; lines: unknown[] };
        expect(report.stats).toMatchObject({ income: '50000', expense: '10000' });
        expect(report.lines.length).toBeGreaterThan(0);
      },
    },
    {
      name: 'spending',
      request: { kind: 'spending', today: '2026-12-12', through: '2026-12-31' },
      verify: (result) => {
        const value = result as { own: string; low: string; lowDate: string; minimum: string };
        expect(typeof value.own).toBe('string');
        expect(typeof value.low).toBe('string');
        expect(typeof value.lowDate).toBe('string');
        expect(value.minimum).toBe('0');
        expect(Object.keys(value).sort()).toEqual(['low', 'lowDate', 'minimum', 'own']);
      },
    },
    {
      name: 'portfolio spending',
      request: {
        kind: 'portfolioSpending',
        portfolioId,
        today: '2026-12-12',
        through: '2026-12-31',
      },
      verify: (result) => {
        const value = result as {
          own: string;
          low: string;
          lowDate: string;
          minimum: string;
          withCredit: string | null;
        };
        expect(typeof value.own).toBe('string');
        expect(typeof value.low).toBe('string');
        expect(typeof value.lowDate).toBe('string');
        expect(value.minimum).toBe('0');
        expect(value).toHaveProperty('withCredit');
      },
    },
    {
      name: 'purchase check',
      request: {
        kind: 'purchaseCheck',
        portfolioId,
        today: '2026-12-12',
        through: '2026-12-31',
        price: '5000',
        accountId: expenseAccountId,
      },
      verify: (result) => {
        const value = result as {
          status: string;
          token: string | null;
          nearest: { date: string; low: string } | null;
        };
        expect(value.status).toBe('OK');
        expect(value.token).toBeNull();
        expect(value.nearest).toMatchObject({ date: '2026-12-12' });
        expect(typeof value.nearest!.low).toBe('string');
      },
    },
    {
      name: 'loan plan',
      request: { kind: 'loanPlan', portfolioId, accountId: loanAccountId },
      verify: (result) => {
        expect(result).toMatchObject({
          revision: 2,
          history: [],
          rows: [{ group: transferGroup, locked: false }],
        });
      },
    },
    {
      name: 'portfolio projection',
      request: { kind: 'projection', portfolioId, date: '2026-12-12', today: '2026-12-12' },
      verify: (result) => {
        expect(result).toMatchObject({ id: portfolioId });
        expect(result).toHaveProperty('accounts');
        expect(result).toHaveProperty('rows');
      },
    },
    {
      name: 'account balance',
      request: {
        kind: 'accountBalance',
        portfolioId,
        accountId: expenseAccountId,
        date: '2026-12-12',
      },
      verify: (result) => {
        const workspace = offlineRead(snapshot(), {
          kind: 'workspace',
          date: '2026-12-12',
          today: '2026-12-12',
        }) as WorkspaceData;
        const expected = workspace.portfolios[0]!.accounts.find((a) => a.id === expenseAccountId)!;
        expect(result).toEqual({
          accountId: expenseAccountId,
          date: '2026-12-12',
          balance: expected.balance,
        });
      },
    },
  ];
  test.each(cases)('$name read', ({ request, verify }) => {
    verify(offlineRead(snapshot(), request));
  });

  test.each(cases)('$name read path', ({ request }) => {
    expect(offlineReadPath(request)).toMatch(/^[/?]/);
  });

  test('offline workspace materialises the canonical portfolio shape and keeps read parity', () => {
    const source = snapshot();
    const data = offlineRead(source, {
      kind: 'workspace',
      date: '2026-12-12',
      today: '2026-12-12',
    }) as WorkspaceData;
    const wire = JSON.parse(JSON.stringify(data)) as unknown;
    expect(workspaceDataSchema.parse(wire)).toMatchObject({
      onboarded: true,
      selection: [portfolioId],
      allSelected: true,
    });
    const portfolio = data.portfolios.find((item) => item.id === portfolioId)!;
    const offline = source.portfolios.find((item) => item.id === portfolioId)!;
    expect(portfolio).toMatchObject({
      id: offline.id,
      name: offline.name,
      color: offline.color,
      minimum: offline.minimum,
      archived: offline.archived,
      calendar: offline.calendar,
      series: offline.series,
      templates: offline.templates,
      categories: offline.categories,
      envelopes: offline.envelopes,
      credits: offline.credits,
      role: offline.role,
    });
    expect(portfolio.loanRules).toEqual({ [loanAccountId]: {} });
    expect(portfolio).not.toHaveProperty('operations');
    expect(portfolio).not.toHaveProperty('loanPlans');
    const projection = offlineRead(source, {
      kind: 'projection',
      portfolioId,
      date: '2026-12-12',
      today: '2026-12-12',
    });
    expect(projection).toEqual(portfolio);
    const second = data.portfolios.find((item) => item.id === otherPortfolioId)!;
    expect(second.loanRules).toEqual({});
  });

  test('builds byte-identical offline read paths and query order', () => {
    expect(offlineReadPath({ kind: 'workspace', date: '2026-12-12', today: '2026-12-12' })).toBe(
      '?date=2026-12-12&today=2026-12-12',
    );
    expect(
      offlineReadPath({
        kind: 'projection',
        portfolioId,
        date: '2026-12-12',
        today: '2026-12-12',
      }),
    ).toBe('/' + portfolioId + '/projection?date=2026-12-12&today=2026-12-12');
    expect(
      offlineReadPath({
        kind: 'accountBalance',
        portfolioId,
        accountId: expenseAccountId,
        date: '2026-12-12',
      }),
    ).toBe('/' + portfolioId + '/accounts/' + expenseAccountId + '/balance?date=2026-12-12');
    expect(offlineReadPath({ kind: 'loanPlan', portfolioId, accountId: loanAccountId })).toBe(
      '/' + portfolioId + '/loans/' + loanAccountId,
    );
    expect(
      offlineReadPath({
        kind: 'forecast',
        input: { metric: 'free', start: '2026-12-01', today: '2026-12-12' },
      }),
    ).toBe('/forecast?metric=free&start=2026-12-01&today=2026-12-12');
    expect(
      offlineReadPath({
        kind: 'forecast',
        input: {
          metric: 'free',
          months: 12,
          start: '2026-12-01',
          today: '2026-12-12',
          portfolio: portfolioId,
        },
      }),
    ).toBe('/forecast?metric=free&months=12&start=2026-12-01&today=2026-12-12&portfolio=' + portfolioId);
    expect(
      offlineReadPath({
        kind: 'analytics',
        input: { from: '2026-12-01', to: '2026-12-31', today: '2026-12-12', portfolio: portfolioId },
      }),
    ).toBe('/analytics?from=2026-12-01&to=2026-12-31&today=2026-12-12&portfolio=' + portfolioId);
    expect(
      offlineReadPath({
        kind: 'forecast',
        input: {
          metric: 'free',
          months: 12,
          start: '2026-12-01',
          today: '2026-12-12',
          portfolios: [portfolioId, otherPortfolioId],
        },
      }),
    ).toBe(
      '/forecast?metric=free&months=12&start=2026-12-01&today=2026-12-12&portfolio=' +
        portfolioId +
        '&portfolio=' +
        otherPortfolioId,
    );
    expect(
      offlineReadPath({
        kind: 'analytics',
        input: {
          from: '2026-12-01',
          to: '2026-12-31',
          today: '2026-12-12',
          portfolios: [portfolioId, otherPortfolioId],
        },
      }),
    ).toBe(
      '/analytics?from=2026-12-01&to=2026-12-31&today=2026-12-12&portfolio=' +
        portfolioId +
        '&portfolio=' +
        otherPortfolioId,
    );
    expect(offlineReadPath({ kind: 'spending', today: '2026-12-12', through: '2026-12-31' })).toBe(
      '/spending?today=2026-12-12&through=2026-12-31',
    );
    expect(
      offlineReadPath({
        kind: 'spending',
        today: '2026-12-12',
        through: '2026-12-31',
        portfolios: [portfolioId, otherPortfolioId],
      }),
    ).toBe(
      '/spending?today=2026-12-12&through=2026-12-31&portfolio=' + portfolioId + '&portfolio=' + otherPortfolioId,
    );
    expect(
      offlineReadPath({
        kind: 'portfolioSpending',
        portfolioId,
        today: '2026-12-12',
        through: '2026-12-31',
        before: operationId,
      }),
    ).toBe('/' + portfolioId + '/spending?today=2026-12-12&through=2026-12-31&before=' + operationId);
    expect(
      offlineReadPath({
        kind: 'purchaseCheck',
        portfolioId,
        today: '2026-12-12',
        through: '2026-12-31',
        price: '5000',
        accountId: expenseAccountId,
      }),
    ).toBe('/' + portfolioId + '/purchase-check');
  });

  test('read validation rejects invalid dates, foreign portfolios and archived accounts', () => {
    expect(() => offlineRead(snapshot(), { kind: 'workspace', date: '2026-02-29', today: '2026-12-12' })).toThrow(
      ru.badData,
    );
    expect(() =>
      offlineRead(snapshot(), {
        kind: 'analytics',
        input: { from: '2026-12-31', to: '2026-12-01', today: '2026-12-12' },
      }),
    ).toThrow(ru.badData);
    expect(() =>
      offlineRead(snapshot(), {
        kind: 'portfolioSpending',
        portfolioId: '99999999-0000-4000-8000-000000000009',
        today: '2026-12-12',
        through: '2026-12-31',
      }),
    ).toThrow(ru.denied);
    const archived = snapshot();
    archived.portfolios[0]!.types[0]!.accounts[0]!.archivedOn = '2026-12-10';
    expect(() =>
      offlineRead(archived, {
        kind: 'accountBalance',
        portfolioId,
        accountId: expenseAccountId,
        date: '2026-12-12',
      }),
    ).toThrow(ru.denied);
    expect(() =>
      offlineRead(snapshot(), {
        kind: 'accountBalance',
        portfolioId: otherPortfolioId,
        accountId: expenseAccountId,
        date: '2026-12-12',
      }),
    ).toThrow(ru.denied);
  });
});

describe('offline command parsing and optimistic projection', () => {
  const cases: {
    name: string;
    request: OfflineCommandRequest;
    verify: (parsed: ParsedOfflineCommand, projected: OfflineSnapshot) => void;
  }[] = [
    {
      name: 'create',
      request: {
        kind: 'operation.create',
        portfolioId,
        input: {
          date: '2026-12-12',
          amount: '5000',
          kind: 'EXPENSE',
          name: 'Кофе',
          accountId: expenseAccountId,
          done: true,
        },
      },
      verify: (parsed, projected) => {
        expect(parsed).toMatchObject({
          action: 'create',
          portfolioId,
          endpoint: '/' + portfolioId + '/operations',
          targetIds: [generatedId],
          dependsOn: [],
          result: { id: generatedId },
        });
        expect(parsed.summary).toContain('Кофе');
        const created = projected.portfolios[0]!.operations.find((op) => op.id === generatedId);
        expect(created).toMatchObject({
          kind: 'EXPENSE',
          name: 'Кофе',
          amount: '5000',
          closed: true,
          accountId: expenseAccountId,
        });
        expect(created?.payments).toHaveLength(1);
      },
    },
    {
      name: 'confirm',
      request: {
        kind: 'operation.confirm',
        portfolioId,
        operationId: openOperationId,
        input: {
          date: '2026-12-12',
          amount: '4000',
          accountId: expenseAccountId,
          remainder: 'MOVE',
          nextDate: '2026-12-25',
        },
      },
      verify: (parsed, projected) => {
        expect(parsed).toMatchObject({
          action: 'confirm',
          targetIds: [openOperationId],
          body: { baseRevisions: { [openOperationId]: 1 } },
        });
        const row = projected.portfolios[0]!.operations.find((op) => op.id === openOperationId);
        expect(row?.closed).toBe(false);
        expect(row?.due).toBe('2026-12-25');
        expect(row?.payments).toHaveLength(1);
        expect(row?.payments?.[0]).toMatchObject({
          accountId: expenseAccountId,
          amount: '4000',
          date: '2026-12-12',
        });
      },
    },
    {
      name: 'confirm finishes the remainder',
      request: {
        kind: 'operation.confirm',
        portfolioId,
        operationId: openOperationId,
        input: { date: '2026-12-12', amount: '10000', accountId: expenseAccountId },
      },
      verify: (parsed, projected) => {
        expect(parsed.action).toBe('confirm');
        expect(projected.portfolios[0]!.operations.find((op) => op.id === openOperationId)?.closed).toBe(true);
      },
    },
    {
      name: 'cancel',
      request: {
        kind: 'operation.cancel',
        portfolioId,
        operationId: openOperationId,
        input: {},
      },
      verify: (parsed, projected) => {
        expect(parsed).toMatchObject({
          action: 'cancel',
          targetIds: [openOperationId],
          body: { baseRevisions: { [openOperationId]: 1 } },
        });
        expect(projected.portfolios[0]!.operations.find((op) => op.id === openOperationId)?.cancelled).toBe(true);
      },
    },
    {
      name: 'refund',
      request: {
        kind: 'operation.refund',
        portfolioId,
        operationId: operationId,
        input: { date: '2026-12-13', amount: '2000', cancelRemainder: true },
      },
      verify: (parsed, projected) => {
        expect(parsed).toMatchObject({
          action: 'refund',
          targetIds: [operationId, generatedId],
          body: { id: generatedId },
          result: { id: generatedId },
        });
        const rows = projected.portfolios[0]!.operations;
        expect(rows.find((op) => op.id === operationId)?.cancelled).toBe(true);
        expect(rows.find((op) => op.id === generatedId)).toMatchObject({
          kind: 'REFUND',
          amount: '2000',
          sourceId: operationId,
        });
      },
    },
    {
      name: 'transfer-create',
      request: {
        kind: 'transfer.create',
        input: {
          from: expenseAccountId,
          to: incomeAccountId,
          date: '2026-12-12',
          amount: '5000',
          done: true,
        },
      },
      verify: (parsed, projected) => {
        expect(parsed).toMatchObject({
          action: 'transfer-create',
          portfolioId,
          targetGroup: generatedId,
          result: { group: generatedId },
        });
        const legs = projected.portfolios[0]!.operations.filter((op) => op.group === generatedId);
        expect(legs.map((op) => op.kind).sort()).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
        expect(legs.every((op) => op.closed && op.payments?.length === 1)).toBe(true);
      },
    },
    {
      name: 'transfer-confirm',
      request: {
        kind: 'transfer.confirm',
        groupId: transferGroup,
        input: { date: '2026-12-12', amount: '7000' },
      },
      verify: (parsed, projected) => {
        expect(parsed).toMatchObject({
          action: 'transfer-confirm',
          targetGroup: transferGroup,
          targetIds: [transferOutId, transferInId],
          body: { baseRevisions: { [transferOutId]: 2, [transferInId]: 2 } },
        });
        const rows = projected.portfolios[0]!.operations.filter((op) => op.group === transferGroup);
        expect(rows.every((row) => row.closed && row.amount === '7000' && row.payments?.length === 1)).toBe(true);
      },
    },
  ];
  test.each(cases)('$name command', ({ request, verify }) => {
    const current = snapshot();
    const parsed = parseOfflineCommand(
      { snapshot: current, base: current, outbox: [], newId: () => generatedId },
      request,
    );
    expect(parsed.endpoint).toBe(offlineCommandPath(request));
    verify(parsed, projectOfflineSnapshot(current, [command(parsed)]));
  });

  test('builds byte-identical offline command endpoints for stored outbox commands', () => {
    expect(offlineCommandPath({ kind: 'operation.create', portfolioId, input: {} })).toBe(
      '/' + portfolioId + '/operations',
    );
    expect(
      offlineCommandPath({
        kind: 'operation.confirm',
        portfolioId,
        operationId: openOperationId,
        input: {},
      }),
    ).toBe('/' + portfolioId + '/operations/' + openOperationId + '/confirm');
    expect(
      offlineCommandPath({
        kind: 'operation.cancel',
        portfolioId,
        operationId: openOperationId,
        input: {},
      }),
    ).toBe('/' + portfolioId + '/operations/' + openOperationId + '/cancel');
    expect(
      offlineCommandPath({
        kind: 'operation.refund',
        portfolioId,
        operationId: operationId,
        input: {},
      }),
    ).toBe('/' + portfolioId + '/operations/' + operationId + '/refund');
    expect(offlineCommandPath({ kind: 'transfer.create', input: {} })).toBe('/transfers');
    expect(offlineCommandPath({ kind: 'transfer.confirm', groupId: transferGroup, input: {} })).toBe(
      '/transfers/' + transferGroup + '/confirm',
    );
    expect(offlineCommandRequestFromPath('/' + portfolioId + '/operations', { name: 'Кофе' })).toEqual({
      kind: 'operation.create',
      portfolioId,
      input: { name: 'Кофе' },
    });
    expect(
      offlineCommandRequestFromPath('/' + portfolioId + '/operations/' + openOperationId + '/confirm', {}),
    ).toEqual({
      kind: 'operation.confirm',
      portfolioId,
      operationId: openOperationId,
      input: {},
    });
    expect(offlineCommandRequestFromPath('/transfers/' + transferGroup + '/confirm', {})).toEqual({
      kind: 'transfer.confirm',
      groupId: transferGroup,
      input: {},
    });
    expect(offlineCommandRequestFromPath('/' + portfolioId + '/operations/batch', {})).toBeUndefined();
  });

  test('rejects unsupported access, invalid bodies and expired/read-only portfolios', () => {
    const current = snapshot();
    current.portfolios[0]!.role = 'VIEWER';
    expect(() =>
      parseOfflineCommand(
        { snapshot: current, base: current, outbox: [], newId: () => generatedId },
        {
          kind: 'operation.create',
          portfolioId,
          input: { date: '2026-12-12', amount: '5000', kind: 'EXPENSE', accountId: expenseAccountId },
        },
      ),
    ).toThrow(ru.offlineReadOnly);
    expect(() =>
      parseOfflineCommand(
        { snapshot: snapshot(), base: snapshot(), outbox: [], newId: () => generatedId },
        {
          kind: 'operation.create',
          portfolioId,
          input: { date: 'bad', amount: '5000', kind: 'EXPENSE' },
        },
      ),
    ).toThrow(ru.offlineQueueInvalid);
    expect(() =>
      parseOfflineCommand(
        { snapshot: snapshot(), base: snapshot(), outbox: [], newId: () => generatedId },
        { kind: 'operation.cancel', portfolioId, operationId: operationId, input: {} },
      ),
    ).toThrow(ru.offlineQueueInvalid);
  });

  test('each command builds its own label and shares the loan payment override', () => {
    const create = labelForAction('create', {
      kind: 'INCOME',
      name: ' Зарплата ',
      amount: '500000',
      date: '2026-12-10',
    });
    expect(create).toContain('Доход');
    expect(create).toContain('«Зарплата»');
    expect(create).toContain('10.12.2026');
    expect(create).toContain('₽');

    const expense = labelForAction('create', {
      kind: 'EXPENSE',
      amount: '5000',
      date: '2026-12-12',
    });
    expect(expense).not.toContain('«');
    expect(expense).toContain('Расход');

    const confirm = labelForAction('confirm', { amount: '4000', date: '2026-12-12' }, 'Подписка');
    expect(confirm).toContain('Подтверждение операции');
    expect(confirm).toContain('Подписка');
    expect(confirm).toContain('12.12.2026');

    expect(labelForAction('cancel', {}, 'Подписка')).toBe('Отмена плана операции · Подписка');

    const refund = labelForAction('refund', { amount: '2000', date: '2026-12-13' }, 'Продукты');
    expect(refund).toContain('Возврат');
    expect(refund).toContain('Продукты');
    expect(refund).toContain('13.12.2026');

    const transfer = labelForAction('transfer-create', {
      amount: '5000',
      date: '2026-12-12',
    });
    expect(transfer).toContain('Перевод');
    expect(transfer).toContain('12.12.2026');

    const transferConfirm = labelForAction('transfer-confirm', {
      amount: '7000',
      date: '2026-12-12',
    });
    expect(transferConfirm).toContain('Подтверждение перевода');
    expect(transferConfirm).not.toContain('операции');

    const loanCreate = labelForAction('transfer-create', {
      amount: '10000',
      date: '2026-12-12',
      transfer: 'LOAN_PAYMENT',
    });
    expect(loanCreate).toContain(ru.transferTypes.LOAN_PAYMENT);
    expect(loanCreate).not.toContain('Перевод ·');

    const loanConfirm = labelForAction('transfer-confirm', {
      amount: '10000',
      date: '2026-12-12',
      loanRevision: 2,
    });
    expect(loanConfirm).toContain(ru.transferTypes.LOAN_PAYMENT);
    expect(loanConfirm).toContain(loanPlanRu.version + 2);
    expect(loanConfirm).not.toContain('Подтверждение перевода');
  });

  test('operation dependencies chain onto locally created operations', () => {
    const base = snapshot();
    const createParsed = parseOfflineCommand(
      { snapshot: base, base, outbox: [], newId: () => generatedId },
      {
        kind: 'operation.create',
        portfolioId,
        input: {
          date: '2026-12-12',
          amount: '5000',
          kind: 'EXPENSE',
          name: 'Кофе',
          accountId: expenseAccountId,
        },
      },
    );
    const createCommand = command(createParsed, 'cmd-create');
    const projected = projectOfflineSnapshot(base, [createCommand]);

    const confirm = parseOfflineCommand(
      { snapshot: projected, base, outbox: [createCommand], newId: () => generatedId },
      {
        kind: 'operation.confirm',
        portfolioId,
        operationId: generatedId,
        input: { date: '2026-12-12', amount: '5000', accountId: expenseAccountId },
      },
    );
    expect(confirm.dependsOn).toEqual(['cmd-create']);
    expect(confirm.body.baseRevisions).toBeUndefined();

    const cancel = parseOfflineCommand(
      { snapshot: projected, base, outbox: [createCommand], newId: () => generatedId },
      { kind: 'operation.cancel', portfolioId, operationId: generatedId, input: {} },
    );
    expect(cancel.dependsOn).toEqual(['cmd-create']);
    expect(cancel.body.baseRevisions).toBeUndefined();

    const refundId = '60000000-0000-4000-8000-000000000002';
    const refund = parseOfflineCommand(
      { snapshot: projected, base, outbox: [createCommand], newId: () => refundId },
      {
        kind: 'operation.refund',
        portfolioId,
        operationId: generatedId,
        input: { date: '2026-12-13', amount: '1000' },
      },
    );
    expect(refund.dependsOn).toEqual(['cmd-create']);
    expect(refund.body.baseRevisions).toBeUndefined();
  });

  test('transfer confirmation depends on a locally created transfer', () => {
    const base = snapshot();
    const createParsed = parseOfflineCommand(
      { snapshot: base, base, outbox: [], newId: () => generatedId },
      {
        kind: 'transfer.create',
        input: {
          from: expenseAccountId,
          to: incomeAccountId,
          date: '2026-12-12',
          amount: '5000',
        },
      },
    );
    const createCommand = command(createParsed, 'cmd-transfer');
    const projected = projectOfflineSnapshot(base, [createCommand]);
    const confirm = parseOfflineCommand(
      { snapshot: projected, base, outbox: [createCommand], newId: () => generatedId },
      {
        kind: 'transfer.confirm',
        groupId: generatedId,
        input: { date: '2026-12-12', amount: '5000' },
      },
    );
    expect(confirm.dependsOn).toEqual(['cmd-transfer']);
    expect(confirm.body.baseRevisions).toBeUndefined();
    expect(confirm.targetIds).toEqual(['cmd-transfer-0', 'cmd-transfer-1']);
  });

  test('queue edits keep command-specific fields', () => {
    const created = applyCommandEdit(
      'create',
      { date: '2026-12-12', amount: '5000', kind: 'EXPENSE', name: 'Кофе', comment: 'Утро' },
      { amount: '6000', name: 'Чай', comment: 'Вечер', date: '2026-12-13' },
    );
    expect(created).toEqual({
      date: '2026-12-13',
      amount: '6000',
      kind: 'EXPENSE',
      name: 'Чай',
      comment: 'Вечер',
    });
    const confirm = applyCommandEdit(
      'confirm',
      { date: '2026-12-12', amount: '5000', name: 'Кофе', comment: 'Утро' },
      { amount: '6000', name: 'Чай', comment: 'Вечер', date: '2026-12-13' },
    );
    expect(confirm).toEqual({
      date: '2026-12-13',
      amount: '6000',
      name: 'Кофе',
      comment: 'Утро',
    });
  });

  test('loan payment transfers require the destination portfolio to stay available', () => {
    const base = snapshot();
    const parsed = parseOfflineCommand(
      { snapshot: base, base, outbox: [], newId: () => generatedId },
      {
        kind: 'transfer.create',
        input: {
          from: expenseAccountId,
          to: incomeAccountId,
          date: '2026-12-12',
          amount: '5000',
          transfer: 'LOAN_PAYMENT',
        },
      },
    );
    const loanTransfer = command(parsed, 'cmd-loan-transfer');
    expect(commandStillPermitted(loanTransfer, base, new Set([portfolioId]))).toBe(true);
    expect(commandStillPermitted(loanTransfer, base, new Set([otherPortfolioId]))).toBe(false);

    const plainParsed = parseOfflineCommand(
      { snapshot: base, base, outbox: [], newId: () => generatedId },
      {
        kind: 'transfer.create',
        input: {
          from: expenseAccountId,
          to: incomeAccountId,
          date: '2026-12-12',
          amount: '5000',
        },
      },
    );
    const plainTransfer = command(plainParsed, 'cmd-plain-transfer');
    expect(commandStillPermitted(plainTransfer, base, new Set([otherPortfolioId]))).toBe(true);
  });
});

test('offline workspace and forecast carry the same capped reserve across New Year', () => {
  const source = snapshot();
  const item = source.portfolios[0]!;
  item.operations = [];
  const workspace = (date: string) =>
    offlineRead(source, { kind: 'workspace', date, today: '2026-12-31' }) as WorkspaceData;
  const baseline = BigInt(workspace('2027-01-01').summary.free);
  item.envelopes = [
    {
      id: generatedId,
      portfolioId,
      categoryId,
      month: '2026-12',
      amount: '30000',
      rollover: 'CAP',
      cap: '8000',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];
  expect(BigInt(workspace('2026-12-31').summary.free)).toBe(baseline - 30000n);
  const january = workspace('2027-01-01');
  expect(BigInt(january.summary.free)).toBe(baseline - 8000n);
  expect(january.portfolios[0]!.totals.free).toEqual(january.summary.free);
  const days = offlineRead(source, {
    kind: 'forecast',
    input: { portfolio: portfolioId, start: '2026-12-01', today: '2026-12-31', months: 2, metric: 'free' },
  }) as { close: string }[];
  expect(days[31]!.close).toEqual(january.summary.free);
});
