import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { paymentSignal, cardTransition } from '../../src/financial-notification-rules.js';
import type { Notification } from '../../src/generated/prisma/client.js';

const userId = randomUUID();
const row = {
  id: randomUUID(),
  portfolioId: randomUUID(),
  kind: 'EXPENSE' as const,
  payerId: null,
  creditKey: null,
  amount: 600000n,
  due: '2026-12-14',
  closed: false,
  cancelled: false,
  payments: [],
};
const rules = {
  daysBefore: 2,
  daysAhead: 7,
  dueTime: '09:00',
  onlyAssigned: false,
  enabled: { assigned: true, upcoming: true, dueToday: true, overdue: true, credit: true, cashGap: true },
};

test('границы окна, время срока и резервная подписка', () => {
  const at = (day: string, time = '09:00') => paymentSignal(row, userId, true, day, time, rules);
  expect(at('2026-12-11')).toBeUndefined();
  const first = at('2026-12-12')!;
  expect(first).toMatchObject({ type: 'upcoming', importance: 'normal' });
  expect(at('2026-12-13')).toMatchObject({ importance: 'important' });
  expect(at(row.due, '08:59')?.type).toBe('upcoming');
  expect(at(row.due)?.type).toBe('dueToday');
  expect(
    paymentSignal(row, userId, true, row.due, '09:00', { ...rules, enabled: { ...rules.enabled, dueToday: false } })
      ?.type,
  ).toBe('upcoming');
  expect(at('2026-12-15')).toMatchObject({ type: 'overdue', cardKey: first.cardKey });
  expect(paymentSignal({ ...row, id: randomUUID() }, userId, true, row.due, '09:00', rules)?.cardKey).not.toBe(
    first.cardKey,
  );
});

test('назначение учитывает право оплаты, перевод представлен расходной стороной', () => {
  const mine = { ...rules, onlyAssigned: true };
  const assigned = { ...row, payerId: userId };
  expect(paymentSignal(assigned, userId, false, row.due, '09:00', mine)).toBeUndefined();
  expect(paymentSignal(assigned, userId, true, '2026-12-01', '09:00', mine)?.type).toBe('assigned');
  expect(paymentSignal(assigned, userId, true, row.due, '09:00', mine)).toMatchObject({
    type: 'dueToday',
    assigned: true,
  });
  expect(paymentSignal({ ...row, kind: 'TRANSFER_IN' }, userId, true, row.due, '09:00', rules)).toBeUndefined();
  expect(paymentSignal({ ...row, kind: 'TRANSFER_OUT' }, userId, true, row.due, '09:00', rules)?.type).toBe(
    'dueToday',
  );
});

test('повышение важности возвращает архив, явная отсрочка сохраняется до окончания', () => {
  const now = new Date('2026-12-13T10:00Z');
  const signal = paymentSignal(row, userId, true, '2026-12-12', '09:00', rules)!;
  const card: Notification = {
    ...signal,
    signal: signal.signal ?? null,
    initialImportance: signal.importance,
    stageStartedAt: now,
    id: randomUUID(),
    userId,
    portfolioId: row.portfolioId,
    version: 1,
    sourceVersion: 1,
    status: 'active',
    readAt: now,
    saved: true,
    placement: 'archive',
    snoozedUntil: null,
    updatedAt: now,
  };
  expect(cardTransition(card, signal, now)).toBeUndefined();
  const higher = { ...signal, importance: 'important' as const };
  expect(cardTransition(card, higher, now)).toMatchObject({ placement: 'inbox', readAt: null });
  const snoozedUntil = new Date(now.getTime() + 1000);
  const later = { ...card, placement: 'snoozed', snoozedUntil };
  expect(cardTransition(later, higher, now)).not.toHaveProperty('placement');
  expect(cardTransition(later, signal, snoozedUntil)).toMatchObject({ placement: 'inbox', readAt: null });
});
