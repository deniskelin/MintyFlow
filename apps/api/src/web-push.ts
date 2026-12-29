import { idSchema } from '@mintyflow/contracts';
import { sendNotification, type PushSubscription, type VapidKeys } from 'web-push';
import { z } from 'zod';

// Только канонические URL служб доставки. Путь не может содержать URL, параметры или сегменты обхода.
const endpoint =
  /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm|wp)\/send|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[A-Za-z0-9_:-]+$/;
export const webPushSubscriptionSchema = z.strictObject({
  endpoint: z.string().max(4096).regex(endpoint),
  keys: z.strictObject({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^B[ABCDEFGHIJKLMNOP][\w-]{85}$/),
  }),
});

export type WebPushConfig = VapidKeys & { subject: string };
export type WebPushTarget = { userId: string; subscriptionId: string; version: number };
export type WebPushAttempt = WebPushTarget & { attemptId: string } & (
    { kind: 'test'; sessionId: string } | { kind: 'notification'; notificationId: string }
  );
export interface WebPushStore {
  // Атомарно резервирует попытку один раз, проверяя владельца, версию, активный сеанс
  // привязки и актуальные права на карточку. Для теста проверяет и сеанс инициатора,
  // и ограничение одного теста канала на пользователя в минуту.
  claimAuthorized(attempt: WebPushAttempt): Promise<PushSubscription | 'cancelled' | 'rateLimited'>;
  // Условное обновление по владельцу, id и версии защищает новую привязку от запоздалого ответа.
  disable(target: WebPushTarget, reason: 'expired' | 'invalid' | 'manual'): Promise<void>;
  disableSession(userId: string, sessionId: string): Promise<void>;
}

export type WebPushResult =
  'disabled' | 'cancelled' | 'rateLimited' | 'accepted' | 'expired' | 'failed' | 'temporary' | 'unknown';

export function createWebPush(store: WebPushStore, config?: WebPushConfig, send = sendNotification) {
  const enabled = config?.subject && config.publicKey && config.privateKey;
  return {
    publicKey: enabled ? config.publicKey : null,
    disconnect: (target: WebPushTarget) => store.disable(target, 'manual'),
    logout: (userId: string, sessionId: string) => store.disableSession(userId, sessionId),
    async deliver(attempt: WebPushAttempt): Promise<WebPushResult> {
      if (!enabled || !config) return 'disabled';
      if (attempt.kind === 'notification' && !idSchema.safeParse(attempt.notificationId).success)
        return 'cancelled';
      const subscription = await store.claimAuthorized(attempt);
      if (typeof subscription === 'string') return subscription;
      const parsed = webPushSubscriptionSchema.safeParse(subscription);
      const { userId, subscriptionId, version } = attempt;
      const target = { userId, subscriptionId, version };
      if (!parsed.success) {
        await store.disable(target, 'invalid');
        return 'failed';
      }
      const payload = attempt.kind === 'test' ? { test: true } : { notificationId: attempt.notificationId };
      try {
        await send(parsed.data, JSON.stringify(payload), { vapidDetails: config, TTL: 300, timeout: 10000 });
        return 'accepted';
      } catch (error) {
        // Исключения транспорта содержат адрес и ответ провайдера. Наружу отдаём только статус.
        const status = error instanceof Object && 'statusCode' in error ? error.statusCode : undefined;
        if (status === 404 || status === 410) {
          await store.disable(target, 'expired');
          return 'expired';
        }
        if (typeof status !== 'number') return 'unknown';
        return status === 429 || status >= 500 ? 'temporary' : 'failed';
      }
    },
  };
}
