import { test, expect } from 'vitest';
import { snoozeOptions, targets, sourcePath, type Card } from './notification-feed';
import type { Portfolio } from './contracts';
test('Для отсрочки берём местную дату получателя и пропускаем прошедшие варианты', () => {
  const now = new Date('2026-12-31T15:00:00Z');
  expect(snoozeOptions(now, 'Europe/Moscow', '2026-12-31')).toEqual([
    { key: 'half', until: '2026-12-31T15:30:00.000Z' },
    { key: 'hour', until: '2026-12-31T16:00:00.000Z' },
    { key: 'three', until: '2026-12-31T18:00:00.000Z' },
    { key: 'evening', until: '2027-01-01T15:00:00.000Z' },
    { key: 'tomorrow', until: '2027-01-01T06:00:00.000Z' },
  ]);
  expect(snoozeOptions(now, 'America/New_York', '2027-01-03').at(-1)).toEqual({
    key: 'onDate',
    until: '2027-01-03T14:00:00.000Z',
  });
});
test('Команда содержит только исходные идентификаторы с версиями, переход перепроверяет портфель', () => {
  const card = { id: 'a', version: 4, portfolioId: 'p', operationId: 'op', actions: ['open'] } as Card;
  const p = { id: 'p', rows: [{ kind: 'EXPENSE', id: 'op' }] } as Portfolio;
  expect(targets([card])).toEqual({ items: [{ id: 'a', version: 4 }] });
  expect(sourcePath(card, [p])).toBe('/operations?operation=op&portfolio=p');
  expect(sourcePath(card, [{ ...p, archived: true }])).toBeUndefined();
  expect(sourcePath(card, [{ ...p, id: 'other' }])).toBeUndefined();
  expect(sourcePath({ ...card, actions: [] }, [p])).toBeUndefined();
});
