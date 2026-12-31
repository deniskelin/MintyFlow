import { activityCategories } from '../src/activity-notifications.js';
import { expect, test } from 'vitest';
import {
  apiContracts,
  channelConnectionsSchema,
  financialSignalSchema,
  notificationCardKey,
  notificationCommandSchema,
  notificationQuerySchema,
  notificationStateSchema,
  notificationSettingsPatchSchema,
  telegramNotificationTypes,
  notificationCategories,
  notificationCardSchema,
} from '../src/index.js';
const id = '11111111-1111-4111-8111-111111111111';
const instant = '2026-12-29T21:00:00Z';
test('Список подключений не раскрывает адрес, сеанс или данные подписки', () => {
  const device = { id, version: 1, name: 'Телефон', state: 'active', current: true };
  const email = { available: false, verified: true };
  const view = { email, publicKey: null, devices: [device] };
  expect(channelConnectionsSchema.parse(view)).toEqual(view);
  for (const key of ['userId', 'sessionId', 'endpoint', 'fingerprint', 'material']) {
    expect(channelConnectionsSchema.safeParse({ ...view, devices: [{ ...device, [key]: id }] }).success).toBe(
      false,
    );
  }
  expect(
    channelConnectionsSchema.safeParse({ ...view, email: { ...email, address: 'a@example.test' } }).success,
  ).toBe(false);
});

test('17. Перерасход отделён от процентного порога и адресован конкретному периоду', () => {
  const target = { kind: 'budget', categoryId: id, month: '2027-01' };
  const signal = { target, currency: 'RUB', threshold: 100, overspent: '500' };
  expect(financialSignalSchema.parse(signal)).toEqual(signal);
  for (const invalid of [
    { threshold: 105 },
    { overspent: '-500' },
    { target: { ...target, month: '2027-13' } },
    { target: { ...target, action: 'contribute' } },
  ])
    expect(financialSignalSchema.safeParse({ ...signal, ...invalid }).success).toBe(false);
});

test('catalogue retains the six Telegram codes without subscribing new types', () => {
  expect(telegramNotificationTypes.options.sort()).toEqual([
    'cashGap',
    'credit',
    'overdue',
    'ownership',
    'portfolioDeleted',
    'upcoming',
  ]);
  expect(notificationCategories.news).toBe('system');
  expect(notificationCategories.digest).toBe('system');
  expect(Object.keys(notificationCategories)).toHaveLength(43 + Object.keys(activityCategories).length);
  expect(notificationCategories).toMatchObject({
    newLogin: 'security',
    syncConflict: 'system',
    operationCreated: 'activity',
    invitationAccepted: 'membership',
  });
  expect(apiContracts.find((c) => c.path === '/api/system-notifications')).toMatchObject({
    method: 'POST',
    public: false,
  });
  const routes = apiContracts.filter((c) => c.id.startsWith('notifications.'));
  expect(routes).toHaveLength(10);
  expect(routes.every((c) => !c.public && c.response)).toBe(true);
});
test('card identity survives payment stages but separates occurrences, episodes and credit reasons', () => {
  const payment = { kind: 'payment', portfolioId: id, occurrenceId: 'one' } as const;
  expect(notificationCardKey(payment)).toBe(
    notificationCardKey({ occurrenceId: 'one', portfolioId: id, kind: 'payment' }),
  );
  expect(notificationCardKey(payment)).not.toBe(notificationCardKey({ ...payment, occurrenceId: 'two' }));
  const gap = { kind: 'gap', portfolioId: id, episodeId: 'one' } as const;
  expect(notificationCardKey(gap)).not.toBe(notificationCardKey({ ...gap, episodeId: 'two' }));
  const credit = { ...gap, kind: 'credit', accountId: id, reason: 'limit' } as const;
  expect(notificationCardKey(credit)).not.toBe(notificationCardKey({ ...credit, reason: 'payment' }));
});
test('pagination accepts only bounded decimal text and calendar dates', () => {
  expect(notificationQuerySchema.parse({}).limit).toBe(30);
  expect(notificationQuerySchema.parse({ limit: '100', from: '2028-02-29' }).limit).toBe(100);
  for (const input of [
    { limit: '0' },
    { limit: '101' },
    { limit: '1e1' },
    { from: '2026-02-29' },
    { from: '2026-12-30', to: '2026-12-29' },
    { userId: id },
  ])
    expect(notificationQuerySchema.safeParse(input).success).toBe(false);
});
test('reading, saving and snoozing do not complete the underlying task', () => {
  const state = { readAt: instant, saved: true, status: 'active', placement: { kind: 'snoozed', until: instant } };
  expect(notificationStateSchema.parse(state)).toEqual(state);
  expect(
    notificationStateSchema.safeParse({ ...state, placement: { kind: 'archive', until: instant } }).success,
  ).toBe(false);
  const revoked = {
    ...state,
    id,
    version: 1,
    type: 'accessRevoked',
    importance: 'important',
    updatedAt: instant,
    title: 'Доступ отозван',
    message: '',
    subscriptionReason: 'Доступ',
    actions: [],
    requiresAction: false,
    status: 'informational',
    placement: { kind: 'inbox' },
  };
  expect(notificationCardSchema.parse(revoked)).toEqual(revoked);
  expect(notificationCardSchema.safeParse({ ...revoked, portfolioId: id }).success).toBe(false);
});
test('commands target a snapshot or a bounded set of versioned cards and require UTC for snooze', () => {
  const item = { id, version: 1 };
  const read = { command: 'read', requestId: id, targets: { items: [item] } };
  expect(notificationCommandSchema.parse(read)).toEqual(read);
  const later = { ...read, command: 'snooze', until: instant, targets: { filter: {}, snapshot: 'one' } };
  expect(notificationCommandSchema.parse(later)).toEqual(later);
  for (const input of [
    { ...later, until: '2026-12-30' },
    { ...later, until: undefined },
    { ...read, until: instant },
    { ...read, targets: { filter: {} } },
    { ...read, targets: { items: [item, item] } },
    { ...read, targets: { items: [] } },
  ])
    expect(notificationCommandSchema.safeParse(input).success).toBe(false);
});
test('patch preserves explicit false and inheritance, validates thresholds and quiet hours', () => {
  const patch = (values: unknown) =>
    notificationSettingsPatchSchema.safeParse({ version: 0, changes: [{ scope: { portfolioId: id }, values }] })
      .success;
  expect(patch({ enabled: false, daysBefore: null, quiet: { start: '22:00', end: '08:00' } })).toBe(true);
  for (const values of [
    {},
    { daysBefore: 15 },
    { daysAhead: 0 },
    { daysAhead: 31 },
    { dueTime: '24:00' },
    { quiet: { start: '09:00', end: '09:00' } },
  ])
    expect(patch(values)).toBe(false);
});
