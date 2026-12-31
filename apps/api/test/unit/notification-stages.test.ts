import { expect, test } from 'vitest';
import {
  centerStageVisible,
  decideNotificationStage,
  planNotificationStages,
  type NotificationStage,
  type StageContext,
} from '../../src/notification-stages.js';

const at = (minutes: number) => new Date(Date.parse('2026-12-29T23:55:00Z') + minutes * 60_000);
const event = { occurredAt: at(0), importance: 'normal' } as const;
const stages: NotificationStage[] = [
  { channel: 'center', delayMinutes: 0, condition: 'unread' },
  { channel: 'push', delayMinutes: 10, condition: 'unread' },
  { channel: 'email', delayMinutes: 30, condition: 'unread' },
];
const plan = planNotificationStages(stages, event);
function current(minutes: number, patch: Partial<StageContext> = {}): StageContext {
  return {
    now: at(minutes),
    active: true,
    readAt: null,
    hasAccess: true,
    importance: 'normal',
    reasons: [],
    ...patch,
  };
}
const push = plan.find((s) => s.channel === 'push')!;
const email = plan.find((s) => s.channel === 'email')!;
const escalation = { ...email, condition: 'importanceIncreased' } as const;

test('Центр виден сразу по умолчанию, обязательные события не ждут повышения важности', () => {
  const current = { type: 'roleChanged', now: at(0), importance: 'normal' } as const;
  const delivery = {
    mode: 'sequential',
    stages: [{ channel: 'center', delayMinutes: 10, condition: 'importanceIncreased' }],
  };
  expect(centerStageVisible({}, event, current)).toBe(true);
  expect(centerStageVisible({ delivery }, event, { ...current, type: 'newLogin' })).toBe(true);
  expect(centerStageVisible({ delivery }, event, { ...current, importance: 'critical' })).toBe(false);
  expect(centerStageVisible({ delivery }, event, { ...current, now: at(10) })).toBe(false);
  expect(centerStageVisible({ delivery }, event, { ...current, now: at(10), importance: 'critical' })).toBe(true);
});

test('Сроки считаются от события, включая переход суток и перезапуск', () => {
  expect(plan.map((s) => s.runAt)).toEqual([at(0), at(10), at(30)]);
  expect(planNotificationStages(stages, event)).toEqual(plan);
  expect(planNotificationStages([], event)).toEqual([]);
  expect(plan.map((s) => decideNotificationStage(s, current(0)).action)).toEqual(['deliver', 'wait', 'wait']);
  expect(decideNotificationStage(push, current(10))).toEqual({ action: 'deliver' });
  expect(decideNotificationStage(push, current(10, { reasons: ['disabled'] }))).toEqual({
    action: 'cancel',
    reason: 'disabled',
  });
  expect(decideNotificationStage(email, current(29))).toEqual({ action: 'wait', reason: 'delay', runAt: at(30) });
  expect(decideNotificationStage(email, current(30))).toEqual({ action: 'deliver' });
});

test.each([
  [{ readAt: at(2) }, 'read'],
  [{ active: false }, 'inactive'],
  [{ hasAccess: false }, 'noAccess'],
] as const)('Отмена всех ожидающих ступеней до срока и при выходе из паузы — %s', (patch, reason) => {
  for (const stage of [push, email, escalation]) {
    for (const minute of [3, 35])
      expect(decideNotificationStage(stage, current(minute, { ...patch, reasons: ['paused'] }))).toEqual({
        action: 'cancel',
        reason,
      });
  }
});

test('Рост важности сравнивается с исходным событием, не отменяет задержку и отсрочку', () => {
  for (const importance of ['info', 'normal'] as const)
    expect(decideNotificationStage(escalation, current(30, { importance }))).toEqual({
      action: 'wait',
      reason: 'importanceIncreased',
      runAt: at(31),
    });
  const raised = { importance: 'important' } as const;
  expect(decideNotificationStage(escalation, current(29, raised)).action).toBe('wait');
  expect(decideNotificationStage(escalation, current(31, { ...raised, snoozedUntil: at(32) })).action).toBe('wait');
  expect(decideNotificationStage(escalation, current(32, { ...raised, snoozedUntil: at(32) })).action).toBe(
    'deliver',
  );
});

test('Тихие часы можно обойти только явно для критического события, ручная пауза сильнее', () => {
  const quiet = { reasons: ['quietHours'], importance: 'critical' } as const;
  const urgent = { ...quiet, allowCriticalDuringQuietHours: true };
  expect(decideNotificationStage(push, current(10, quiet)).action).toBe('wait');
  expect(decideNotificationStage(push, current(10, { ...urgent, importance: 'important' })).action).toBe('wait');
  expect(decideNotificationStage(push, current(10, urgent)).action).toBe('deliver');
  const paused = current(10, { ...urgent, reasons: ['quietHours', 'paused'] });
  expect(decideNotificationStage(push, paused)).toEqual({ action: 'wait', reason: 'paused', runAt: at(11) });
  expect(decideNotificationStage(plan[0]!, paused)).toEqual({ action: 'deliver' });
  expect(decideNotificationStage(push, current(11))).toEqual({ action: 'deliver' });
});

test.each(['rateLimited', 'portfolioDisabled', 'unverified', 'notResponsible', 'threshold'] as const)(
  'Повышение важности и выход из паузы не обходят ограничение %s',
  (reason) => {
    expect(
      decideNotificationStage(escalation, current(31, { importance: 'critical', reasons: ['paused', reason] })),
    ).toEqual({ action: 'cancel', reason });
  },
);

test('Очередь не оживляет истёкшее событие и соблюдает предел P1 в сутки', () => {
  const [short] = planNotificationStages([push], { ...event, expiresAt: at(12) });
  expect(decideNotificationStage(short!, current(12))).toEqual({ action: 'cancel', reason: 'expired' });
  expect(decideNotificationStage(email, current(1440))).toEqual({ action: 'cancel', reason: 'expired' });
});

test('После перезапуска сохраняется время повтора, чужие и завершённые попытки пропускаются', () => {
  const job = { state: 'pending', claimed: false, runAt: at(40) };
  expect(decideNotificationStage(email, current(31, { job }))).toEqual({
    action: 'wait',
    reason: 'delay',
    runAt: at(40),
  });
  for (const state of ['processing', 'accepted', 'unknown', 'failed', 'cancelled'])
    expect(decideNotificationStage(email, current(41, { job: { ...job, state } }))).toEqual({ action: 'ignore' });
  const owned = { ...job, state: 'processing', ownsReservation: true };
  expect(decideNotificationStage(email, current(31, { job: owned })).action).toBe('deliver');
  expect(decideNotificationStage(email, current(31, { job: owned, readAt: at(31) })).action).toBe('cancel');
  expect(decideNotificationStage(email, current(31, { job: { ...owned, claimed: true } })).action).toBe('ignore');
});

test('Отмена при отзыве доступа захватывает обработку только до передачи транспорту', () => {
  const job = { state: 'processing', claimed: false, runAt: at(32) };
  expect(decideNotificationStage(email, current(31, { job, hasAccess: false })).action).toBe('cancel');
  expect(
    decideNotificationStage(email, current(31, { job: { ...job, claimed: true }, hasAccess: false })).action,
  ).toBe('ignore');
});

test('До поздней ступени повторная проверка назначается не позже окончания события', () => {
  const [short] = planNotificationStages([email], { ...event, expiresAt: at(20) });
  expect(decideNotificationStage(short!, current(10))).toEqual({ action: 'wait', reason: 'delay', runAt: at(20) });
  expect(decideNotificationStage(plan[0]!, current(1440))).toEqual({ action: 'deliver' });
});
