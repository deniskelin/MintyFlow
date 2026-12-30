import { randomBytes } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { generateRequestDetails, generateVAPIDKeys, type sendNotification } from 'web-push';
import {
  createWebPush,
  webPushSubscriptionSchema,
  type WebPushAttempt,
  type WebPushStore,
} from '../../src/web-push';

const config = { ...generateVAPIDKeys(), subject: 'mailto:admin@example.org' };
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/device:abc',
  keys: { auth: randomBytes(16).toString('base64url'), p256dh: generateVAPIDKeys().publicKey },
};
const notificationId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const attempt: WebPushAttempt = {
  kind: 'notification',
  userId: 'me',
  subscriptionId: 'phone',
  version: 1,
  notificationId,
  attemptId: '1',
};

function setup() {
  const active = new Set(['phone', 'desktop']);
  const claimed = new Set<string>();
  const store = {
    claimAuthorized: vi.fn<WebPushStore['claimAuthorized']>((job) => {
      if (job.userId !== 'me' || !active.has(job.subscriptionId) || claimed.has(job.attemptId))
        return Promise.resolve('cancelled' as const);
      claimed.add(job.attemptId);
      return Promise.resolve(subscription);
    }),
    disable: vi.fn<WebPushStore['disable']>((target) => {
      active.delete(target.subscriptionId);
      return Promise.resolve();
    }),
    disableSession: vi.fn<WebPushStore['disableSession']>((userId, sessionId) => {
      if (userId === 'me') active.delete(sessionId);
      return Promise.resolve();
    }),
  };
  const send = vi.fn<typeof sendNotification>().mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
  return { store, send, push: createWebPush(store, config, send) };
}

test('Шифрует минимальный пакет без сети, не отправляет повторно и учитывает выход только с одного устройства', async () => {
  const { push, send } = setup();
  expect(await push.deliver(attempt)).toBe('accepted');
  expect(await push.deliver(attempt)).toBe('cancelled');
  await push.logout('me', 'phone');
  expect(await push.deliver({ ...attempt, attemptId: '2' })).toBe('cancelled');
  expect(await push.deliver({ ...attempt, subscriptionId: 'desktop', attemptId: '3' })).toBe('accepted');
  expect(send).toHaveBeenCalledTimes(2);
  const payload = JSON.stringify({ notificationId });
  expect(send).toHaveBeenCalledWith(subscription, payload, expect.objectContaining({ vapidDetails: config }));
  const request = generateRequestDetails(subscription, payload, { vapidDetails: config });
  expect(request.body.includes(notificationId)).toBe(false);
});

test('Без VAPID, после отзыва прав и с чужим идентификатором отправки нет', async () => {
  const { store, send, push } = setup();
  expect(await createWebPush(store, undefined, send).deliver(attempt)).toBe('disabled');
  expect(store.claimAuthorized).not.toHaveBeenCalled();
  expect(await push.deliver({ ...attempt, userId: 'other' })).toBe('cancelled');
  vi.mocked(store.claimAuthorized).mockResolvedValueOnce('cancelled');
  expect(await push.deliver(attempt)).toBe('cancelled');
  expect(send).not.toHaveBeenCalled();
});

test('Тест без данных карточки учитывает лимит и отключение', async () => {
  const { store, send, push } = setup();
  const target = { userId: 'me', subscriptionId: 'phone', version: 1 };
  const job = { ...target, kind: 'test', sessionId: 'desktop', attemptId: '1' } as const;
  expect(await push.deliver(job)).toBe('accepted');
  expect(send).toHaveBeenCalledWith(subscription, '{"test":true}', expect.anything());
  vi.mocked(store.claimAuthorized).mockResolvedValueOnce('rateLimited');
  expect(await push.deliver({ ...job, attemptId: '2' })).toBe('rateLimited');
  await push.disconnect(target);
  expect(await push.deliver({ ...job, attemptId: '3' })).toBe('cancelled');
  expect(send).toHaveBeenCalledTimes(1);
});

test.each([
  [404, 'expired'],
  [410, 'expired'],
  [429, 'temporary'],
  [503, 'temporary'],
  [403, 'failed'],
  [undefined, 'unknown'],
] as const)('Обрабатывает отказ %s без утечки ответа', async (statusCode, result) => {
  const { store, send, push } = setup();
  send.mockRejectedValueOnce({ statusCode, body: subscription.endpoint });
  expect(await push.deliver(attempt)).toBe(result);
  if (result === 'expired')
    expect(store.disable).toHaveBeenCalledWith({ userId: 'me', subscriptionId: 'phone', version: 1 }, 'expired');
  else expect(store.disable).not.toHaveBeenCalled();
});

test.each([
  'http://fcm.googleapis.com/fcm/send/a',
  'https://localhost/a',
  'https://169.254.169.254/a',
  'https://fcm.googleapis.com@localhost/fcm/send/a',
  'https://web.push.apple.com.example.org/a',
  'https://web.push.apple.com:8443/a',
  'https://web.push.apple.com/../x',
  'https://web.push.apple.com/a?url=x',
  'https://fcm.googleapis.com/other/a',
])('Отклоняет %s при сохранении и отправке', async (endpoint) => {
  const { store, send, push } = setup();
  const invalid = { ...subscription, endpoint };
  expect(webPushSubscriptionSchema.safeParse(invalid).success).toBe(false);
  vi.mocked(store.claimAuthorized).mockResolvedValueOnce(invalid);
  expect(await push.deliver(attempt)).toBe('failed');
  expect(send).not.toHaveBeenCalled();
});
