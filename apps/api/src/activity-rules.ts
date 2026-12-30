import {
  mandatorySecurityTypes,
  notificationCategories,
  type NotificationType,
  type NotificationSettings,
} from '@mintyflow/contracts';
import type { NotificationContext } from './notification-rules.js';

export function personalActivity(type: NotificationType) {
  return ['security', 'system'].includes(notificationCategories[type]);
}
export function mandatoryCenter(type: NotificationType) {
  return mandatorySecurityTypes.has(type);
}
export function activityAllowed(
  { activity, importance }: NotificationContext,
  values: NotificationSettings['preferences'][number]['values'],
) {
  if (!activity) return true;
  if (activity.own && !values.includeOwn) return false;
  if (values.activityScope === 'affected') return activity.affected;
  if (values.activityScope === 'important') return importance === 'important' || importance === 'critical';
  return true;
}
