import { describe, expect, test } from 'vitest';
import {
  auditEventSchema,
  auditOwnResponseSchema,
  auditQuerySchema,
  entrySchema,
  workspaceDataSchema,
} from '../src/index.js';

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

describe('audit device contract', () => {
  test('accepts device id, none, forgotten and empty filter', () => {
    const id = '00000000-0000-0000-0000-000000000001';
    for (const device of [id, 'none', 'forgotten', '']) {
      expect(auditQuerySchema.safeParse({ device }).success).toBe(true);
    }
    expect(auditQuerySchema.safeParse({ device: 'unknown' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ device: 'bad' }).success).toBe(false);
  });

  test('requires device fields on audit events and page device list', () => {
    const event = {
      id: '1',
      createdAt: '2026-12-21T10:00:00.000Z',
      actorId: '00000000-0000-0000-0000-000000000001',
      actorLabel: 'user@example.test',
      category: 'operations',
      action: 'operation.create',
      targetUserId: null,
      portfolioIds: [],
      entityId: null,
      result: 'SUCCESS',
      metadata: {},
      ip: null,
      userAgent: null,
      deviceId: '00000000-0000-0000-0000-000000000002',
      device: {
        id: '00000000-0000-0000-0000-000000000002',
        platform: 'PC',
        browser: 'Chrome',
        name: null,
        forgotten: false,
      },
    };
    expect(auditEventSchema.safeParse(event).success).toBe(true);
    expect(auditEventSchema.safeParse({ ...event, deviceId: undefined }).success).toBe(false);
    expect(auditEventSchema.safeParse({ ...event, device: { ...event.device, platform: 'Unknown' } }).success).toBe(
      false,
    );
    expect(
      auditQuerySchema.safeParse({ actor: 'self,admins,system', targetType: 'device,operation' }).success,
    ).toBe(true);
    expect(auditQuerySchema.safeParse({ actor: 'someone' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ targetType: 'unknown' }).success).toBe(false);
    const page = {
      events: [{ ...event, deviceId: null, device: null }],
      devices: [event.device],
      actors: [{ value: '00000000-0000-0000-0000-000000000001', label: 'user@example.test' }],
      targetTypes: [{ value: 'device', label: 'Устройство' }],
      retentionDays: null,
      page: 1,
      limit: 50,
      total: 1,
      totalPages: 1,
      availableRange: null,
      fullRange: { from: '2026-12-21', to: '2026-12-21' },
    };
    expect(auditOwnResponseSchema.safeParse({ ...page, portfolios: [] }).success).toBe(true);
    expect(auditOwnResponseSchema.safeParse({ ...page, portfolios: [], fullRange: undefined }).success).toBe(false);
    expect(auditOwnResponseSchema.safeParse({ ...page, devices: undefined, portfolios: [] }).success).toBe(false);
  });
});
