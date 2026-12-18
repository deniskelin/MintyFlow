import { describe, expect, test } from 'vitest';
import { entrySchema, workspaceDataSchema } from '../src/index.js';

describe('workspace response contract', () => {
  test('rejects an operation row with an unknown kind', () => {
    const row = {
      id: '00000000-0000-0000-0000-000000000001',
      position: '1',
      group: null,
      batch: null,
      paid: '0',
      outstanding: '0',
      kind: 'SOMETHING_ELSE',
      actual: false,
      accountId: null,
      date: '2026-12-18',
      at: '2026-12-18',
      delta: '0',
      shortfalls: [],
      parts: [],
      included: true,
      income: '0',
      expense: '0',
      free: '0',
      follows: null,
      seriesId: null,
      slot: null,
      scheduled: null,
      provisional: false,
      exception: false,
      tags: [],
      allocations: [],
      splits: [],
      sourceId: null,
      cancelled: false,
      transfer: null,
      detached: false,
      portfolioId: '00000000-0000-0000-0000-000000000002',
      planned: '2026-12-18',
      name: '',
      categoryId: null,
      comment: '',
      amount: '0',
    };
    expect(entrySchema.safeParse(row).success).toBe(false);
    expect(workspaceDataSchema.safeParse({ onboarded: false }).success).toBe(false);
  });
});
