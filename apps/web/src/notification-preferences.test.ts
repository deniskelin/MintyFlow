import { expect, test } from 'vitest';
import { morning, pauseInstant, resetPortfolio, update, type Preference } from './notification-preferences';

test('После конфликта отправляются только изменённые поля, наследование передаётся как null', () => {
  const scope = { portfolioId: 'family', type: 'upcoming', channel: 'telegram' } as const;
  const saved: Preference[] = [{ scope, values: { daysBefore: 2, mode: 'off' } }];
  const draft = update(saved, [], [{ scope, values: { daysBefore: 5 } }]);
  const latest: Preference[] = [{ scope, values: { daysBefore: 2, mode: 'immediate' } }];
  expect(update(latest, [], draft)).toEqual([{ scope, values: { daysBefore: 5 } }]);
  expect(update(latest, draft, [{ scope, values: { daysBefore: 2 } }])).toEqual([]);
  const reset = resetPortfolio(
    [
      ...latest,
      { scope: { channel: 'telegram' }, values: { enabled: true } },
      { scope: { portfolioId: 'work' }, values: { enabled: false } },
    ],
    draft,
    'family',
  );
  expect(reset).toEqual([{ scope, values: { daysBefore: null, mode: null } }]);
  expect(update(latest, draft, reset)).toEqual(reset);
});

test('Утро и понедельник определяются по часовому поясу профиля', () => {
  const now = new Date('2026-12-26T23:00:00Z');
  expect(morning(now, 'Europe/Moscow', false)).toBe('2026-12-28T09:00');
  expect(morning(now, 'Europe/Moscow', true)).toBe('2026-12-28T09:00');
  expect(pauseInstant('2026-12-28T09:00', 'Europe/Moscow')).toBe('2026-12-28T06:00:00.000Z');
  expect(pauseInstant('2026-03-29T02:30', 'Europe/Berlin')).toBe('2026-03-29T01:00:00.000Z');
  expect(pauseInstant('2026-10-25T02:30', 'Europe/Berlin')).toBe('2026-10-25T00:30:00.000Z');
});
