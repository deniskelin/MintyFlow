import type { activityCategories } from '@mintyflow/contracts';
import { notificationRules, type NotificationContext } from './notification-rules.js';
import { systemDeliveryAllowed } from './system-notifications.js';

type Type = keyof typeof activityCategories;
type External = 'telegram' | 'email' | 'push';
type Participant = {
  [K in Type]: (typeof activityCategories)[K] extends 'membership' | 'activity' ? K : never;
}[Type];
type Candidate = (
  | {
      type: Participant;
      portfolioId: string;
      hasAccess: boolean;
      activity: NonNullable<NotificationContext['activity']>;
    }
  | { type: Exclude<Type, Participant>; reason: string | null }
) & { active: boolean; importance: NonNullable<NotificationContext['importance']> };

// Очередь повторяет проверку непосредственно перед отправкой по текущим правам
// и настройкам получателя. Отсутствие решения запрещает внешнюю доставку.
export function activityDeliveryRule(
  context: Omit<NotificationContext, 'portfolioId' | 'hasAccess' | 'activity'>,
  event: Candidate,
  channel: External,
) {
  if ('reason' in event && !systemDeliveryAllowed(event.type, event.reason, channel)) return;
  const rule = notificationRules({ ...context, ...event }).resolve(event.type, channel);
  return rule.mode === 'immediate' ? rule : undefined;
}
