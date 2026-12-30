import { expect, test } from 'vitest';
import { activityDeliveryRule } from '../../src/activity-delivery.js';
import type { NotificationContext } from '../../src/notification-rules.js';

test('Очередь проверяет канал, участие и подписку независимо от центра', () => {
  const context: NotificationContext = {
    now: new Date(),
    timezone: 'UTC',
    telegram: { available: true, connected: true },
    preferences: [{ scope: { channel: 'telegram' }, values: { enabled: true, mode: 'immediate' } }],
  };
  const issue = { type: 'deliveryFailed', active: true, importance: 'important', reason: 'telegram' } as const;
  expect(activityDeliveryRule(context, issue, 'telegram')).toBeUndefined();
  expect(activityDeliveryRule(context, { ...issue, reason: 'email' }, 'telegram')?.values.privacy).toBe('minimal');
  const participant = {
    type: 'operationChanged',
    active: true,
    importance: 'normal',
    portfolioId: 'p',
    activity: { own: false, affected: false },
    hasAccess: true,
  } as const;
  expect(activityDeliveryRule(context, participant, 'telegram')?.mode).toBe('immediate');
  expect(activityDeliveryRule(context, { ...participant, hasAccess: false }, 'telegram')).toBeUndefined();
  expect(
    activityDeliveryRule(context, { ...participant, activity: { own: true, affected: false } }, 'telegram'),
  ).toBeUndefined();
});
