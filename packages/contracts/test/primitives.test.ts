import { describe, expect, test } from 'vitest';
import { operationKinds as coreOperationKinds } from '@mintyflow/core';
import {
  apiContracts,
  createOperationInputSchema,
  dateSchema,
  entrySchema,
  findContract,
  forecastQuerySchema,
  idSchema,
  importPreviewResponseSchema,
  moneySchema,
  operationKinds,
  portfolioSettingsInputSchema,
  registerInputSchema,
  scheduleSchema,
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
    expect(forecastQuerySchema.safeParse({ start: '2026-12-01' }).success).toBe(false);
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
    expect(importPreviewResponseSchema.safeParse({ token: 'a'.repeat(64), duplicates: [1] }).success).toBe(true);
    expect(entrySchema.safeParse({ id: 'bad' }).success).toBe(false);
    expect(workspaceDataSchema.safeParse({ onboarded: false }).success).toBe(false);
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
    expect(apiContracts).toHaveLength(93);
  });

  test('routes use supported methods', () => {
    expect(apiContracts.every((contract) => contract.method === 'GET' || contract.method === 'POST')).toBe(true);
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
  });
});
