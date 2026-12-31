import { expect, test } from 'vitest';
import { notificationRules, type NotificationContext } from '../../src/notification-rules.js';
import {
  filterSchedulePortfolios,
  patchSchedule,
  quietExit,
  readSchedule,
  subscribed,
} from '../../src/notification-schedule.js';

const now = new Date('2026-12-29T23:00:00Z');
const connected = { available: true, connected: true };
const context: NotificationContext = {
  timezone: 'UTC',
  now,
  importance: 'critical',
  push: connected,
  telegram: connected,
  preferences: [
    { scope: {}, values: { weekly: [{ day: 2, start: '22:00', end: '06:00' }] } },
    { scope: { channel: 'push' }, values: { mode: 'immediate' } },
    { scope: { channel: 'telegram' }, values: { mode: 'immediate' } },
  ],
};

test('только явное исключение для критических событий обходит тишину, пауза остаётся в силе', () => {
  const schedule = { allowCriticalDuringQuiet: true };
  const rule = (override: Partial<NotificationContext>) =>
    notificationRules({ ...context, ...override }).resolve('credit', 'push');
  expect(rule({}).reasons).toEqual(['quietHours']);
  expect(rule({ schedule, importance: 'important' }).reasons).toEqual(['quietHours']);
  expect(rule({ schedule }).mode).toBe('immediate');
  expect(
    rule({ schedule, preferences: [...context.preferences, { scope: {}, values: { pause: 'indefinite' } }] })
      .reasons,
  ).toEqual(['paused']);
  expect(notificationRules({ ...context, schedule }).resolve('credit', 'telegram').reasons).toEqual(['quietHours']);
});

test('отпуск сохраняет обязательные сообщения центра и заканчивается точно в указанный момент', () => {
  const until = '2026-12-30T00:00:00Z';
  const schedule = readSchedule({ vacation: { until, allowedTypes: ['overdue'] } });
  const { resolve } = notificationRules({ ...context, schedule });
  expect(resolve('credit', 'center').reasons).toEqual(['disabled']);
  expect(resolve('credit', 'push').reasons).toContain('disabled');
  expect(resolve('credit', 'telegram').reasons).toEqual(['quietHours']);
  expect(resolve('newLogin', 'center').mode).toBe('immediate');
  expect(resolve('overdue', 'center').mode).toBe('immediate');
  expect(notificationRules({ ...context, schedule, now: new Date(until) }).resolve('credit', 'center').mode).toBe(
    'immediate',
  );
  expect(() => patchSchedule({}, { version: 0, changes: [], schedule }, new Set(), new Date(until))).toThrow();
});

test('отзыв последнего портфеля убирает только выбранную сводку и не расширяет её на все', () => {
  const first = 'aaaaaaaa-1111-4111-8111-111111111111';
  const other = 'bbbbbbbb-1111-4111-8111-111111111111';
  const digest = { time: '09:00', channels: ['center'], sections: ['today'], splitByPortfolio: false };
  const schedule = readSchedule({
    digests: [
      { ...digest, frequency: 'daily', portfolioIds: [first] },
      { ...digest, frequency: 'weekly', day: 2, portfolioIds: [first, other] },
      { ...digest, frequency: 'monthly', day: 15, portfolioIds: [] },
    ],
  });
  expect(filterSchedulePortfolios(schedule, (id) => id !== first).digests).toMatchObject([
    { frequency: 'weekly', portfolioIds: [other] },
    { frequency: 'monthly', portfolioIds: [] },
  ]);
});

test('новости требуют отдельного согласия, ручная правка меняет профиль, null сбрасывает параметр', () => {
  expect(quietExit(readSchedule({}))).toBe('individual');
  expect(subscribed(readSchedule(undefined), 'maintenance')).toBe(false);
  const subscriptions = { maintenance: true, changes: false, features: false, recommendations: false };
  const selected = readSchedule({ profile: 'maximum', subscriptions, quietExit: 'digest' });
  expect(subscribed(selected, 'maintenance')).toBe(true);
  expect(subscribed(selected, 'features')).toBe(false);
  expect(quietExit(selected)).toBe('digest');
  const edited = patchSchedule(
    selected,
    { version: 1, changes: [], schedule: { quietExit: 'skip', subscriptions: null } },
    new Set(),
    now,
  );
  expect(edited).toEqual({ profile: 'custom', quietExit: 'skip' });
  expect(quietExit(edited)).toBe('skip');
  expect(subscribed(edited, 'maintenance')).toBe(false);
});
