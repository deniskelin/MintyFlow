import { describe, expect, test } from 'vitest';
import { routeBaseline } from './routes.baseline';
import { operationKinds as coreOperationKinds } from '@mintyflow/core';
import {
  apiContracts,
  createOperationInputSchema,
  creditSaveInputSchema,
  creditSpendInputSchema,
  creditStatementInputSchema,
  dateSchema,
  entrySchema,
  exportInputSchema,
  findContract,
  forecastQuerySchema,
  idSchema,
  importInputSchema,
  importPreviewResponseSchema,
  importRuleInputSchema,
  importRuleListSchema,
  importRuleOrderInputSchema,
  importRuleSchema,
  moneySchema,
  moveInputSchema,
  operationKinds,
  portfolioSettingsInputSchema,
  purchaseCheckInputSchema,
  purchaseCheckResponseSchema,
  purchasePlanInputSchema,
  registerInputSchema,
  scheduleInputSchema,
  scheduleSchema,
  seriesCreateInputSchema,
  workspaceDataSchema,
} from '../src/index.js';

describe('primitives', () => {
  test('dates accept only real YYYY-MM-DD values', () => {
    expect(dateSchema.safeParse('2026-12-18').success).toBe(true);
    expect(dateSchema.safeParse('2024-02-29').success).toBe(true);
    expect(dateSchema.safeParse('2026-02-29').success).toBe(false);
    expect(dateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(dateSchema.safeParse('2026-1-1').success).toBe(false);
    expect(dateSchema.safeParse('0000-01-01').success).toBe(false);
  });

  test('money and identifiers keep their wire formats', () => {
    expect(moneySchema.safeParse('-150000').success).toBe(true);
    expect(moneySchema.safeParse('150000').success).toBe(true);
    expect(moneySchema.safeParse('1500.00').success).toBe(false);
    expect(moneySchema.safeParse('1e5').success).toBe(false);
    expect(idSchema.safeParse('00000000-0000-0000-0000-000000000001').success).toBe(true);
    expect(idSchema.safeParse('not-an-id').success).toBe(false);
  });

  test('operation kinds stay in sync with the core', () => {
    expect([...operationKinds]).toEqual([...coreOperationKinds]);
  });

  test('register validation follows server trim/lowercase rules', () => {
    expect(
      registerInputSchema.safeParse({
        email: ' User@Example.COM ',
        password: 'correct horse battery staple',
      }).success,
    ).toBe(true);
    expect(registerInputSchema.safeParse({ email: 'user', password: 'short' }).success).toBe(false);
    expect(registerInputSchema.safeParse({ email: 'user@example.com', password: 'too-short' }).success).toBe(false);
  });

  test('request schemas accept optional fields omitted and reject wrong types', () => {
    expect(portfolioSettingsInputSchema.safeParse({ name: 'Семья' }).success).toBe(true);
    expect(portfolioSettingsInputSchema.safeParse({ name: 1 }).success).toBe(false);
    expect(
      createOperationInputSchema.safeParse({
        kind: 'EXPENSE',
        date: '2026-12-18',
        amount: '10000',
      }).success,
    ).toBe(true);
    expect(createOperationInputSchema.safeParse({ kind: 'EXPENSE', date: 2026, amount: '10000' }).success).toBe(
      false,
    );
    expect(forecastQuerySchema.safeParse({ start: '2026-12-01', today: '2026-12-18' }).success).toBe(true);
    expect(forecastQuerySchema.safeParse({ start: '2026-12-01', today: '2026-12-18', portfolio: '' }).success).toBe(
      true,
    );
    expect(
      forecastQuerySchema.safeParse({
        start: '2026-12-01',
        today: '2026-12-18',
        portfolio: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'],
      }).success,
    ).toBe(true);
    expect(forecastQuerySchema.safeParse({ start: '2026-12-01' }).success).toBe(false);
    expect(
      moveInputSchema.safeParse({
        id: '00000000-0000-4000-8000-000000000001',
        combined: true,
        portfolios: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'],
      }).success,
    ).toBe(true);
    expect(
      moveInputSchema.safeParse({
        id: '00000000-0000-4000-8000-000000000001',
        combined: true,
        portfolios: ['bad'],
      }).success,
    ).toBe(false);
  });

  test('schedule and response schemas validate stored shapes', () => {
    expect(
      scheduleSchema.safeParse({
        start: '2026-12-01',
        unit: 'MONTH',
        interval: 1,
        weekdays: [],
        days: [1],
        ordinal: 1,
        weekday: 1,
        offset: 0,
        months: [],
        dates: [],
        missing: 'LAST',
        weekend: 'KEEP',
        calendar: 'WEEK',
      }).success,
    ).toBe(true);
    expect(
      importPreviewResponseSchema.safeParse({
        token: 'a'.repeat(64),
        duplicates: [1],
        rows: [
          {
            classification: 'new',
            duplicate: false,
            ambiguous: false,
            suggestedPlanId: null,
            plans: [],
            before: { categoryId: null, tags: [] },
            result: { categoryId: null, tags: [] },
            rule: null,
          },
        ],
      }).success,
    ).toBe(true);
    expect(importPreviewResponseSchema.safeParse({ token: 'a'.repeat(64), duplicates: [1] }).success).toBe(false);
    expect(entrySchema.safeParse({ id: 'bad' }).success).toBe(false);
    expect(workspaceDataSchema.safeParse({ onboarded: false }).success).toBe(false);
  });

  test('full operation input schemas validate ranges, required fields and relations', () => {
    const id = '00000000-0000-0000-0000-000000000001';
    const schedule = { start: '2027-01-02', unit: 'DAY', count: 3 };
    expect(scheduleInputSchema.safeParse(schedule).success).toBe(true);
    expect(scheduleInputSchema.safeParse({ ...schedule, unit: 'DATES' }).success).toBe(false);
    expect(scheduleInputSchema.safeParse({ ...schedule, until: '2027-02-01' }).success).toBe(false);
    expect(scheduleInputSchema.safeParse({ ...schedule, unit: 'NTH', missing: 'CARRY' }).success).toBe(false);
    expect(scheduleInputSchema.safeParse({ ...schedule, interval: 0 }).success).toBe(false);

    const credit = { revision: 0, source: id, start: '2026-12-01' };
    expect(creditSaveInputSchema.safeParse(credit).success).toBe(true);
    expect(
      creditSaveInputSchema.safeParse({ ...credit, mode: 'CALENDAR', closingDay: 18, paymentDay: 11 }).success,
    ).toBe(true);
    expect(creditSaveInputSchema.safeParse({ ...credit, closingDay: 0 }).success).toBe(false);
    expect(creditSaveInputSchema.safeParse({ ...credit, paymentDay: 32 }).success).toBe(false);
    expect(
      creditSaveInputSchema.safeParse({ ...credit, recurringDraw: { day: 18, destination: id } }).success,
    ).toBe(true);
    expect(
      creditSaveInputSchema.safeParse({ ...credit, recurringDraw: { day: 32, destination: id } }).success,
    ).toBe(false);
    expect(
      creditStatementInputSchema.safeParse({
        debt: '100',
        available: '50',
        interest: '0',
        free: '20',
        bills: [{ due: '2027-01-11', grace: '100', minimum: '10' }],
        revision: 0,
      }).success,
    ).toBe(true);
    expect(
      creditSpendInputSchema.safeParse({ date: '2026-12-12', available: '2500000', kind: 'EXPENSE' }).success,
    ).toBe(true);
    expect(
      creditSpendInputSchema.safeParse({ date: '2026-12-12', available: '2500000', kind: 'INCOME' }).success,
    ).toBe(false);
    expect(
      creditSaveInputSchema.safeParse({
        ...credit,
        mode: 'CALENDAR',
        period: 'MONTH_DAY',
        monthDay: 18,
        paidCap: '100000',
        minimumCap: 800,
        minimumStep: '10000',
        leadDays: 1,
        manual: [
          {
            due: '2027-01-11',
            amount: '32200000',
            minimum: '550000',
            asOf: '2026-12-12',
          },
        ],
      }).success,
    ).toBe(true);
    expect(creditSaveInputSchema.safeParse({ ...credit, period: 'MONTH_DAY', monthDay: 0 }).success).toBe(false);
    expect(creditSaveInputSchema.safeParse({ ...credit, minimumCap: 10001 }).success).toBe(false);
    expect(creditSaveInputSchema.safeParse({ ...credit, leadDays: -1 }).success).toBe(false);
    expect(creditSaveInputSchema.safeParse({ ...credit, start: 'bad' }).success).toBe(false);
    expect(creditSaveInputSchema.safeParse({ ...credit, planning: 'AUTO', source: '' }).success).toBe(false);
    expect(creditSaveInputSchema.safeParse({ ...credit, low: '2', high: '1' }).success).toBe(false);
    expect(
      creditSaveInputSchema.safeParse({
        ...credit,
        draws: [{ group: id, destination: id, kind: 'PERCENT', value: '10001' }],
      }).success,
    ).toBe(false);

    expect(
      seriesCreateInputSchema.safeParse({
        name: 'Платеж',
        kind: 'EXPENSE',
        amount: '10000',
        schedule,
      }).success,
    ).toBe(true);
    expect(
      seriesCreateInputSchema.safeParse({
        name: ' ',
        kind: 'EXPENSE',
        amount: '10000',
        schedule,
      }).success,
    ).toBe(false);

    expect(
      importInputSchema.safeParse({ rows: [{ kind: 'INCOME', date: '2027-01-10', amount: '1' }] }).success,
    ).toBe(true);
    expect(
      importInputSchema.safeParse({ rows: [{ kind: 'INCOME', date: '2027-01-10', amount: '1', splits: [] }] })
        .success,
    ).toBe(false);
    expect(
      importInputSchema.safeParse({
        rows: [{ kind: 'INCOME', date: '2027-01-10', amount: '1' }],
        selected: [1],
      }).success,
    ).toBe(false);
    expect(
      importInputSchema.safeParse({
        rows: [{ kind: 'INCOME', date: '2027-01-10', amount: '1' }],
        confirm: 'token',
        selected: [0],
        choices: [{ index: 0, action: 'create' }],
      }).success,
    ).toBe(true);
    expect(
      importInputSchema.safeParse({
        rows: [{ kind: 'INCOME', date: '2027-01-10', amount: '1' }],
        confirm: 'token',
        selected: [0],
        choices: [{ index: 0, action: 'confirm', planId: id, completion: 'finish' }],
      }).success,
    ).toBe(true);
    for (const invalid of [
      [{ index: 0, action: 'confirm', planId: id, completion: 'other' }],
      [{ index: 0, action: 'confirm', planId: id, completion: 'finish', nextDate: '2027-01-11' }],
      [{ index: 1, action: 'create' }],
      [
        { index: 0, action: 'create' },
        { index: 0, action: 'create' },
      ],
      [{ index: 0, action: 'confirm', planId: 'bad', completion: 'finish' }],
    ]) {
      expect(
        importInputSchema.safeParse({
          rows: [{ kind: 'INCOME', date: '2027-01-10', amount: '1' }],
          confirm: 'token',
          selected: [0],
          choices: invalid,
        }).success,
      ).toBe(false);
    }
    expect(
      importRuleInputSchema.safeParse({
        kind: 'EXPENSE',
        description: 'Метро',
        categoryId: id,
        tags: ['Поездки'],
      }).success,
    ).toBe(true);
    expect(importRuleInputSchema.safeParse({ kind: 'EXPENSE', description: 'Метро' }).success).toBe(false);
    expect(importRuleInputSchema.safeParse({ kind: 'EXPENSE', description: '   ', tags: ['X'] }).success).toBe(
      false,
    );
    expect(importRuleInputSchema.safeParse({ kind: 'TRANSFER', description: 'Метро', tags: ['X'] }).success).toBe(
      false,
    );
    expect(
      importRuleInputSchema.safeParse({ kind: 'EXPENSE', description: 'Кафе', accountId: id, tags: ['X'] }).success,
    ).toBe(true);
    expect(
      importRuleSchema.safeParse({
        id,
        kind: 'EXPENSE',
        accountId: null,
        description: 'Метро',
        categoryId: id,
        tags: ['Поездки'],
        enabled: true,
        position: 0,
      }).success,
    ).toBe(true);
    expect(importRuleListSchema.safeParse([]).success).toBe(true);
    expect(importRuleOrderInputSchema.safeParse({ ids: [id] }).success).toBe(true);
    expect(importRuleOrderInputSchema.safeParse({ ids: [id, id] }).success).toBe(false);
    expect(
      importInputSchema.safeParse({
        rows: [
          {
            kind: 'INCOME',
            date: '2027-01-10',
            amount: '1',
            manual: { category: true, tags: false },
          },
        ],
      }).success,
    ).toBe(true);
    expect(exportInputSchema.safeParse({ from: '2026-12-01', to: '2026-12-31', portfolios: [id] }).success).toBe(
      true,
    );
    expect(exportInputSchema.safeParse({ from: '2026-12-31', to: '2026-12-01', portfolios: [id] }).success).toBe(
      false,
    );
  });
});

describe('purchase check contracts', () => {
  const id = '00000000-0000-0000-0000-000000000001';
  test('validates preview and save inputs and response shape', () => {
    expect(
      purchaseCheckInputSchema.safeParse({
        today: '2026-12-12',
        through: '2026-12-31',
        price: '3000000',
        accountId: id,
        categoryId: null,
      }).success,
    ).toBe(true);
    expect(
      purchaseCheckInputSchema.safeParse({
        today: '2026-12-12',
        through: '2026-12-31',
        price: '0',
        accountId: id,
      }).success,
    ).toBe(false);
    expect(
      purchaseCheckInputSchema.safeParse({
        today: '2026-12-12',
        through: '2026-12-31',
        price: '3000000',
        accountId: 'not-an-id',
      }).success,
    ).toBe(false);
    const base = {
      today: '2026-12-12',
      through: '2026-12-31',
      price: '3000000',
      accountId: id,
      date: '2026-12-15',
      slot: 1,
      token: 'a'.repeat(64),
    };
    expect(purchasePlanInputSchema.safeParse(base).success).toBe(true);
    expect(purchasePlanInputSchema.safeParse({ ...base, slot: -1 }).success).toBe(false);
    expect(purchasePlanInputSchema.safeParse({ ...base, token: 'short' }).success).toBe(false);
    expect(
      purchaseCheckResponseSchema.safeParse({
        status: 'OK',
        complete: true,
        price: '3000000',
        accountId: id,
        categoryId: null,
        today: '2026-12-12',
        through: '2026-12-31',
        minimum: '500000',
        reason: null,
        issues: [],
        nearest: {
          date: '2026-12-15',
          slot: 0,
          beforeOperationId: null,
          afterOperationId: null,
          available: true,
          balanceAfter: '3500000',
          low: '3500000',
          lowDate: '2026-12-15',
          accountLow: '3500000',
          accountLowDate: '2026-12-15',
          blockers: [],
          condition: null,
          limiting: null,
        },
        requested: null,
        earlier: null,
        blockers: [],
        limiting: null,
        condition: null,
        token: 'a'.repeat(64),
      }).success,
    ).toBe(true);
  });
});

describe('route contracts', () => {
  test('every route has exactly one declaration and lookup works', () => {
    const seen = new Set<string>();
    for (const contract of apiContracts) {
      const key = `${contract.method} ${contract.path}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
      expect(contract.path.startsWith('/api/')).toBe(true);
      expect(findContract(contract.method, contract.path)).toBe(contract);
    }
    const routes = [...seen].sort();
    const added = routes.filter((route) => !routeBaseline.includes(route));
    const removed = routeBaseline.filter((route) => !routes.includes(route));
    expect(
      { added, removed, count: routes.length },
      [
        'Маршруты контрактов изменились.',
        added.length ? `Добавлены: ${added.join(', ')}.` : 'Добавленных маршрутов нет.',
        removed.length ? `Удалены: ${removed.join(', ')}.` : 'Удалённых маршрутов нет.',
        `Ожидалось ${routeBaseline.length}, получено ${routes.length}.`,
        'Осознанно обновите packages/contracts/test/routes.baseline.ts.',
      ].join(' '),
    ).toEqual({ added: [], removed: [], count: routeBaseline.length });
  });

  test('routes use supported methods', () => {
    expect(
      apiContracts.every(
        (contract) => contract.method === 'GET' || contract.method === 'POST' || contract.method === 'DELETE',
      ),
    ).toBe(true);
  });

  test('public routes are explicitly marked', () => {
    const publicRoutes = apiContracts
      .filter((contract) => contract.public)
      .map((contract) => `${contract.method} ${contract.path}`);
    expect(publicRoutes).toContain('GET /api/health');
    expect(publicRoutes).toContain('POST /api/auth/register');
    expect(publicRoutes).toContain('POST /api/auth/login');
    expect(publicRoutes).toContain('POST /api/internal/telegram/poll');
    expect(publicRoutes).not.toContain('POST /api/portfolios');
    expect(publicRoutes).toHaveLength(20);
    expect(publicRoutes).not.toContain('GET /api/admin/users');
    expect(publicRoutes).not.toContain('GET /api/audit');
  });
});
