export type WebPushSubscription = { endpoint: string; keys: { auth: string; p256dh: string } };
export type WebPushPermission = NotificationPermission | 'unsupported';

export function pushPermission(): WebPushPermission {
  if (!window.isSecureContext || !window.Notification || !window.PushManager || !navigator.serviceWorker)
    return 'unsupported';
  return Notification.permission;
}

export async function connectPush(publicKey: string, save: (value: WebPushSubscription) => Promise<void>) {
  const current = pushPermission();
  const permission = current === 'default' ? await Notification.requestPermission() : current;
  if (permission !== 'granted') return permission;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw new Error('worker');
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  const { auth, p256dh } = subscription.toJSON().keys ?? {};
  if (!auth || !p256dh) throw new Error('keys');
  await save({ endpoint: subscription.endpoint, keys: { auth, p256dh } });
  return permission;
}
