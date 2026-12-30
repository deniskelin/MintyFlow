import { notificationCategories, type NotificationType } from './contracts';

export function activityDestination(type: NotificationType) {
  if (notificationCategories[type] === 'activity') return 'history';
  if (type === 'importFinished' || type === 'exportReady') return 'exchange';
  if (['memberJoined', 'memberLeft', 'invitationAccepted', 'roleChanged'].includes(type)) return 'members';
  if (notificationCategories[type] === 'system' && type.startsWith('sync')) return 'queue';
  return undefined;
}
export function activityPath(type: NotificationType) {
  if (notificationCategories[type] === 'security') {
    if (type === 'emailChanged') return '/settings/account';
    return ['newLogin', 'trustExpired', 'sessionEnded'].includes(type) || type.startsWith('device')
      ? '/settings/devices'
      : '/settings/security';
  }
  if (notificationCategories[type] !== 'system') return;
  if (type === 'updateAvailable') return '/settings/about';
  if (activityDestination(type) === 'exchange') return '/operations';
  if (['deliveryFailed', 'reconnectRequired', 'channelRestored'].includes(type)) return '/settings/notifications';
  return '/settings/data';
}
