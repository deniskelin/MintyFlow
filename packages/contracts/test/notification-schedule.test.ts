import { expect, test } from 'vitest';
import {
  defaultNotificationDelivery,
  notificationSettingsPatchSchema,
  notificationSettingsSchema,
  type NotificationSettings,
} from '../src/index.js';

const id = 'aaaaaaaa-1111-4111-8111-111111111111';
const digest = {
  frequency: 'daily',
  time: '09:00',
  channels: ['center', 'push'],
  portfolioIds: [id],
  sections: ['today', 'goals'],
  splitByPortfolio: false,
};
const center = { channel: 'center', delayMinutes: 0, condition: 'unread' };
const push = { channel: 'push', delayMinutes: 10, condition: 'unread' };
const email = { channel: 'email', delayMinutes: 30, condition: 'importanceIncreased' };
const vacation = { until: '2027-01-03T00:00:00Z', allowedTypes: ['overdue'] };
const subscriptions = { features: false, changes: true, maintenance: true, recommendations: false };
const settings: NotificationSettings = {
  version: 1,
  timezone: 'Europe/Moscow',
  channels: [],
  catalog: ['overdue'],
  preferences: [{ scope: {}, values: { enabled: false } }],
  effective: [{ type: 'overdue', channel: 'push', mode: 'off', values: {}, reasons: [] }],
};

function patch(schedule: unknown) {
  return notificationSettingsPatchSchema.safeParse({ version: 1, changes: [], schedule });
}

test('Старый ответ сохраняет поля P1 и параллельную доставку', () => {
  const parsed = notificationSettingsSchema.parse(settings);
  expect(parsed).toEqual(settings);
  expect(parsed.schedule?.delivery ?? defaultNotificationDelivery).toEqual({ mode: 'parallel' });
  expect(patch(undefined).success).toBe(false);
  expect(patch({}).success).toBe(false);
  expect(patch({ delivery: { mode: 'parallel' } }).success).toBe(true);
});

test('PATCH и GET принимают расписание, ступени, отпуск и явные подписки', () => {
  const values = {
    digests: [
      digest,
      { ...digest, frequency: 'weekly', day: 7, portfolioIds: [] },
      { ...digest, frequency: 'monthly', day: 31, skipEmpty: false },
    ],
    grouping: { enabled: true, windowMinutes: 15 },
    delivery: { mode: 'sequential', stages: [center, push, email] },
    profile: 'dailyDigest',
    vacation,
    subscriptions,
    quietExit: 'individual',
    allowCriticalDuringQuiet: false,
  };
  const { schedule } = notificationSettingsPatchSchema.parse({
    version: 1,
    changes: settings.preferences,
    schedule: values,
  });
  expect(schedule?.digests?.map((item) => item.skipEmpty)).toEqual([true, true, false]);
  const response = { ...settings, schedule };
  expect(notificationSettingsSchema.parse(response)).toEqual(response);
  expect(patch(Object.fromEntries(Object.keys(values).map((field) => [field, null]))).success).toBe(true);
});

test('Частота задаёт допустимый день, списки не допускают повторов и посторонних значений', () => {
  for (const change of [
    { day: 1 },
    { frequency: 'weekly' },
    { frequency: 'weekly', day: 8 },
    { frequency: 'monthly', day: 0 },
    { frequency: 'monthly', day: 32 },
    { time: '24:00' },
    { channels: [] },
    { channels: ['telegram'] },
    { channels: ['push', 'push'] },
    { sections: [] },
    { sections: ['today', 'today'] },
    { sections: ['other'] },
    { portfolioIds: ['unknown'] },
    { portfolioIds: [id, id.toUpperCase()] },
    { extra: true },
  ])
    expect(patch({ digests: [{ ...digest, ...change }] }).success).toBe(false);
  expect(patch({ digests: [digest, digest] }).success).toBe(false);
});

test('Ступени строго упорядочены от начала и не меняют параллельный режим', () => {
  for (const stages of [
    [],
    [push, center],
    [push, { ...email, delayMinutes: 10 }],
    [push, { ...push, delayMinutes: 20 }],
    [{ ...push, delayMinutes: -1 }],
    [{ ...push, delayMinutes: 1.5 }],
    [{ ...push, delayMinutes: 1441 }],
    [{ ...push, condition: 'always' }],
    [{ ...push, channel: 'toast' }],
    [{ ...push, extra: true }],
  ])
    expect(patch({ delivery: { mode: 'sequential', stages } }).success).toBe(false);
  expect(patch({ delivery: { mode: 'parallel', stages: [push] } }).success).toBe(false);
  expect(patch({ delivery: { mode: 'sequential', stages: [push, email] } }).success).toBe(true);
});

test('Личные настройки проверяются при записи и чтении', () => {
  for (const values of [
    { profile: 'all' },
    { grouping: { enabled: true, windowMinutes: 60 } },
    { vacation: { ...vacation, until: '2027-01-01' } },
    { vacation: { ...vacation, allowedTypes: ['unknown'] } },
    { vacation: { ...vacation, allowedTypes: ['overdue', 'overdue'] } },
    { subscriptions: { ...subscriptions, other: true } },
    { subscriptions: { features: true } },
    { quietExit: 'all' },
    { allowCriticalDuringQuiet: 1 },
  ]) {
    expect(patch(values).success).toBe(false);
    expect(notificationSettingsSchema.safeParse({ ...settings, schedule: values }).success).toBe(false);
  }
  expect(patch({ vacation, portfolioId: id }).success).toBe(false);
});
