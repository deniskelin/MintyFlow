import { describe, expect, test } from 'vitest';
import {
  scenarioCompareSchema,
  scenarioTemplatePreviewInputSchema,
  scenarioTemplatePreviewSchema,
} from '../src/index.js';

const portfolioId = '00000000-0000-4000-8000-000000000001';
const operationId = '00000000-0000-4000-8000-000000000002';
const accountId = '00000000-0000-4000-8000-000000000003';

describe('scenario templates contract', () => {
  test('accepts delay, reduction and expense template inputs', () => {
    for (const template of [
      { type: 'DELAY_INCOME', operationId, days: 7 },
      { type: 'REDUCE_INCOME', operationIds: [operationId], percent: 20 },
      {
        type: 'EXTRA_EXPENSE',
        name: 'Ремонт',
        amount: '1000000',
        date: '2026-12-15',
        accountId,
      },
    ]) {
      expect(
        scenarioTemplatePreviewInputSchema.safeParse({ template, today: '2026-12-01', horizon: '12' }).success,
      ).toBe(true);
    }
  });

  test('rejects invalid template ranges and dates', () => {
    for (const template of [
      { type: 'DELAY_INCOME', operationId, days: 0 },
      { type: 'DELAY_INCOME', operationId, days: 1.5 },
      { type: 'REDUCE_INCOME', operationIds: [], percent: 20 },
      { type: 'REDUCE_INCOME', operationIds: [operationId], percent: 101 },
      {
        type: 'EXTRA_EXPENSE',
        name: '',
        amount: '1000000',
        date: '2026-12-15',
        accountId,
      },
      {
        type: 'EXTRA_EXPENSE',
        name: 'Ремонт',
        amount: '0',
        date: '2026-12-15',
        accountId,
      },
    ]) {
      expect(
        scenarioTemplatePreviewInputSchema.safeParse({ template, today: '2026-12-01', horizon: '12' }).success,
      ).toBe(false);
    }
    expect(
      scenarioTemplatePreviewInputSchema.safeParse({
        template: { type: 'DELAY_INCOME', operationId, days: 7 },
        today: '2026-12-01',
        horizon: '6',
      }).success,
    ).toBe(false);
  });

  test('accepts a ready preview with gap analysis and a problem response without dates', () => {
    const month = { baseFree: '100', scenarioFree: '90', delta: '-10' };
    const comparison = {
      today: '2026-12-01',
      through: '2026-12-31',
      summary: {
        baseFreeToday: '100',
        scenarioFreeToday: '100',
        baseline: '0',
        baseLow: '100',
        baseLowDate: '2026-12-01',
        scenarioLow: '-10',
        scenarioLowDate: '2026-12-12',
        totalDelta: '-10',
      },
      points: [{ date: '2026-12-31', ...month }],
      changes: [],
      analysis: {
        gap: {
          kind: 'NEW',
          date: '2026-12-12',
          shortfall: '10',
          baseShortfall: '0',
          operationId,
          operationName: 'Аренда',
        },
        minBalance: '-10',
        minDate: '2026-12-12',
        recovery: { status: 'RECOVERED', date: '2026-12-13', balance: '20' },
      },
    };
    expect(
      scenarioTemplatePreviewSchema.safeParse({
        status: 'READY',
        changes: [],
        affected: [],
        comparison,
      }).success,
    ).toBe(true);
    expect(scenarioTemplatePreviewSchema.safeParse({ status: 'INCOME_NOT_FOUND' }).success).toBe(true);
    expect(scenarioTemplatePreviewSchema.safeParse({ status: 'UNKNOWN' }).success).toBe(false);
    expect(
      scenarioCompareSchema.safeParse({
        scenario: {
          id: portfolioId,
          portfolioId,
          name: 'Сценарий',
          changes: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
        ...comparison,
      }).success,
    ).toBe(true);
  });
});
