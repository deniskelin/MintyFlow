import { describe, expect, test } from 'vitest';
import type { WorkspaceData } from '@mintyflow/contracts';
import { offlineRead, type OfflineSnapshot } from './offline-projection';
import {
  portfoliosAnalytics,
  portfoliosForecast,
  portfoliosSpending,
  selectedActivePortfolios,
} from './selection-reports';

const portfolioId = '10000000-0000-4000-8000-000000000001';
const otherPortfolioId = '10000000-0000-4000-8000-000000000002';
const archivedPortfolioId = '10000000-0000-4000-8000-000000000003';
const debitTypeId = '20000000-0000-4000-8000-000000000001';
const expenseAccountId = '30000000-0000-4000-8000-000000000001';
const incomeAccountId = '30000000-0000-4000-8000-000000000002';
const operationId = '40000000-0000-4000-8000-000000000001';
const incomeOperationId = '40000000-0000-4000-8000-000000000002';
const openOperationId = '40000000-0000-4000-8000-000000000003';
const transferGroup = '50000000-0000-4000-8000-000000000001';
const transferOutId = '40000000-0000-4000-8000-000000000004';
const transferInId = '40000000-0000-4000-8000-000000000005';

function account(id: string, typeId: string, name: string, balance: string) {
  return {
    id,
    typeId,
    name,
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
  const rules = [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'OWN' }];
  const debitType = {
    id: debitTypeId,
    name: 'Дебетовая',
    base: 'DEBIT',
    color: '#059669',
    icon: '●',
    rules,
    accounts: [
      account(expenseAccountId, debitTypeId, 'Карта', '1000000'),
      account(incomeAccountId, debitTypeId, 'Зарплатный', '500000'),
    ],
  };
  const portfolioMeta = {
    color: '#059669',
    calendar: { loaded: true, offer: false, changes: [] },
    series: [],
    templates: [],
    categories: [{ id: '70000000-0000-4000-8000-000000000001', name: 'Еда', archived: false }],
    role: 'OWNER',
    envelopes: [],
    credits: [],
  };
  return {
    userId: 'user-1',
    version: 'v1',
    today: '2026-12-12',
    onboarded: true,
    allSelected: true,
    selection: [portfolioId, otherPortfolioId],
    trash: [],
    portfolios: [
      {
        id: portfolioId,
        name: 'Семья',
        minimum: '10000',
        archived: false,
        ...portfolioMeta,
        types: [debitType],
        operations: [
          operation({
            id: operationId,
            name: 'Продукты',
            kind: 'EXPENSE',
            amount: '10000',
            due: '2026-12-05',
            closed: true,
            payments: [
              {
                id: 'pay-1',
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
                id: 'pay-2',
                operationId: incomeOperationId,
                accountId: incomeAccountId,
                date: '2026-12-10',
                amount: '50000',
                batch: null,
              },
            ],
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
          operation({
            id: openOperationId,
            name: 'Подписка',
            amount: '10000',
            due: '2026-12-20',
            position: '3',
            closed: false,
          }),
        ],
      },
      {
        id: otherPortfolioId,
        name: 'Второй',
        minimum: '0',
        archived: false,
        ...portfolioMeta,
        types: [
          {
            ...debitType,
            id: '20000000-0000-4000-8000-000000000002',
            accounts: [],
          },
        ],
        operations: [],
      },
      {
        id: archivedPortfolioId,
        name: 'Архив',
        minimum: '0',
        archived: true,
        ...portfolioMeta,
        types: [],
        operations: [],
      },
    ],
  } as unknown as OfflineSnapshot;
}

function workspaceAt(snapshot: OfflineSnapshot, date: string, today = date): WorkspaceData {
  return offlineRead(snapshot, { kind: 'workspace', date, today }) as WorkspaceData;
}

describe('selection reports', () => {
  test('explicit selection keeps all active ids and ignores archived ids', () => {
    const snapshot = makeSnapshot();
    const ids = selectedActivePortfolios(snapshot.portfolios, [portfolioId, otherPortfolioId, archivedPortfolioId]);
    expect(ids.map((item) => item.id)).toEqual([portfolioId, otherPortfolioId]);
    expect(selectedActivePortfolios(snapshot.portfolios, [portfolioId]).map((item) => item.id)).toEqual([
      portfolioId,
    ]);
  });

  test('presented workspace reports match the offline snapshot for one and many portfolios', () => {
    const snapshot = makeSnapshot();
    const date = '2026-12-12';
    const data = workspaceAt(snapshot, date);
    const today = '2026-12-12';
    const forecastInput = { metric: 'free', months: 2, start: '2026-12-01', today };
    const analyticsInput = { from: '2026-12-01', to: '2026-12-31', today };
    const spendingInput = { today, through: '2026-12-31' };

    const rawForecast = offlineRead(snapshot, {
      kind: 'forecast',
      input: { ...forecastInput, portfolio: portfolioId },
    });
    expect(portfoliosForecast([data.portfolios[0]!], date, forecastInput)).toEqual(rawForecast);

    const rawAnalytics = offlineRead(snapshot, {
      kind: 'analytics',
      input: { ...analyticsInput, portfolio: portfolioId },
    });
    expect(portfoliosAnalytics([data.portfolios[0]!], date, analyticsInput)).toEqual(rawAnalytics);

    const selected = data.portfolios.filter((portfolio) => !portfolio.archived);
    const combinedForecast = offlineRead(snapshot, { kind: 'forecast', input: forecastInput });
    expect(portfoliosForecast(selected, date, forecastInput)).toEqual(combinedForecast);

    const combinedAnalytics = offlineRead(snapshot, { kind: 'analytics', input: analyticsInput });
    expect(portfoliosAnalytics(selected, date, analyticsInput)).toEqual(combinedAnalytics);

    const combinedSpending = offlineRead(snapshot, { kind: 'spending', ...spendingInput });
    expect(portfoliosSpending(selected, date, spendingInput)).toEqual(combinedSpending);
  });

  test('explicit selection is not affected by saved snapshot selection', () => {
    const snapshot = makeSnapshot();
    snapshot.selection = [];
    snapshot.allSelected = false;
    const date = '2026-12-12';
    const data = workspaceAt(snapshot, date);
    const portfolio = data.portfolios.find((item) => item.id === portfolioId)!;
    const report = portfoliosAnalytics([portfolio], date, {
      from: '2026-12-01',
      to: '2026-12-31',
      today: date,
    });
    expect(report.stats).toMatchObject({ income: '50000', expense: '10000' });

    const ignored = offlineRead(snapshot, {
      kind: 'analytics',
      input: { from: '2026-12-01', to: '2026-12-31', today: date },
    }) as { stats: { income: string; expense: string } };
    expect(ignored.stats).toMatchObject({ income: '50000', expense: '10000' });
  });

  test('forecast metric and period are validated for client reports', () => {
    const snapshot = makeSnapshot();
    const date = '2026-12-12';
    const portfolio = workspaceAt(snapshot, date).portfolios[0]!;
    expect(() =>
      portfoliosForecast([portfolio], date, {
        metric: 'free',
        months: 37,
        start: '2026-12-01',
        today: date,
      }),
    ).toThrow();
    expect(() =>
      portfoliosForecast([portfolio], date, {
        metric: '99999999-0000-4000-8000-000000000009',
        months: 1,
        start: '2026-12-01',
        today: date,
      }),
    ).toThrow();
  });
});
