import { Access, cookieName, newSession } from '../../src/access.js';
import { ConnectionsController } from '../../src/email-api.js';
import { NotificationsController } from '../../src/notifications.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { generateVAPIDKeys, type sendNotification } from 'web-push';
import { Database } from '../../src/database.js';
import { emailChannel } from '../../src/email.js';
import type { EmailTransport } from '../../src/email-transport.js';
import { emailStore } from '../../src/email-store.js';
import { drainChannels } from '../../src/email-queue.js';
import { pruneOldChannelQueue } from '../../src/retention.js';
import { enqueueExternal, enqueueExternalSignal } from '../../src/email-policy.js';
import { createWebPush } from '../../src/web-push.js';
import { connectPush, pushStore } from '../../src/web-push-store.js';

test('Общая очередь сохраняет привязки, повторяет только явный отказ и проверяет доступ', async () => {
  const db = new Database();
  const address = randomUUID() + '@example.test';
  const preferences = ['email', 'push'].map((channel) => ({
    scope: { channel },
    values: { enabled: true, mode: 'immediate' },
  }));
  const { id: userId } = await db.user.create({
    data: { email: address, timezone: 'UTC', notificationSettings: { create: { preferences } } },
  });
  const { id: portfolioId } = await db.portfolio.create({
    data: { name: 'Закрытый план', ownerId: userId, color: '#112233' },
  });
  const config = { ...generateVAPIDKeys(), subject: 'mailto:admin@example.test' };
  const mail = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const send = vi.fn<typeof sendNotification>().mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
  const email = emailChannel(emailStore(db), mail);
  const push = createWebPush(pushStore(db, config), config, send);
  const run = () => drainChannels(db, { email, push }, userId);
  const event = async (occurredAt = new Date()) => {
    const type = 'roleChanged',
      status = 'informational',
      cardKey = randomUUID();
    return db.notification.create({
      data: {
        userId,
        portfolioId,
        cardKey,
        type,
        status,
        importance: 'important',
        sourceVersion: 1,
        events: { create: { version: 1, type, status, source: cardKey, sourceVersion: 1, occurredAt } },
      },
    });
  };
  try {
    await email.request(userId);
    const code = mail.mock.calls[0]![1].match(/\d{8}/)![0];
    expect(await email.confirm(userId, code)).toBe(true);
    mail.mockClear().mockResolvedValueOnce('temporary');
    const sessions = [];
    const login = newSession();
    const cookie = cookieName + '=' + login.token;
    const controller = new ConnectionsController(db, new Access(db));
    for (let i = 0; i < 2; i++) {
      const { id: deviceId } = await db.device.create({ data: { userId, clientHash: randomUUID() } });
      const session = await db.session.create({
        data: {
          deviceId,
          userId,
          expiresAt: new Date(Date.now() + 3600000),
          tokenHash: i === 0 ? login.data.tokenHash : randomUUID(),
        },
      });
      sessions.push(session.id);
      const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(),
        keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
      };
      await connectPush(db, session, subscription, config);
      await connectPush(db, session, subscription, config);
    }
    const subscriptions = await db.pushSubscription.findMany({ where: { userId } });
    expect(subscriptions).toHaveLength(2);
    expect(JSON.stringify(subscriptions)).not.toContain('googleapis');
    const view = await controller.list(cookie);
    expect(view.devices.filter((d) => d.current)).toHaveLength(1);
    expect(JSON.stringify(view)).not.toMatch(/example.test|material|fingerprint|sessionId|endpoint|privateKey/);
    const target = view.devices.find((d) => d.current)!;
    const rename = { action: 'renamePush', id: target.id, version: target.version, name: 'Телефон' };
    expect(await controller.command(cookie, rename)).toEqual({ status: 'accepted' });
    await expect(controller.command(cookie, rename)).rejects.toMatchObject({ status: 409 });
    await expect(controller.command(cookie, { ...rename, id: randomUUID() })).rejects.toMatchObject({
      status: 404,
    });
    await expect(controller.command(cookie, { ...rename, endpoint: 'invalid' })).rejects.toMatchObject({
      status: 400,
    });
    await event(new Date(Date.now() - 86400001));
    await db.notificationSettings.update({ where: { userId }, data: { preferences: [] } });
    const skipped = await event();
    await db.notificationSettings.update({ where: { userId }, data: { preferences } });
    expect(await db.channelDelivery.count({ where: { notificationId: skipped.id } })).toBe(0);
    const first = await event();
    await db.$transaction((tx) => enqueueExternal(tx, first.id, 1, new Date()));
    const where = { notification: { userId } };
    expect(await db.channelDelivery.count({ where })).toBe(3);
    await Promise.all([run(), run()]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0]![1]).toBe('В MintyFlow есть важное уведомление');
    await db.channelDelivery.updateMany({ where: { ...where, state: 'pending' }, data: { runAt: new Date() } });
    await run();
    expect(mail).toHaveBeenCalledTimes(2);
    expect(await db.deliveryAttempt.count({ where: { userId, status: 'accepted' } })).toBe(3);
    const cardController = new NotificationsController(db, new Access(db));
    expect((await cardController.detail(cookie, first.id)).id).toBe(first.id);
    await db.session.delete({ where: { id: sessions[0]! } });
    expect(await db.pushSubscription.count({ where: { userId } })).toBe(1);
    send.mockRejectedValueOnce(new Error('private'));
    await event();
    await run();
    await run();
    expect(mail).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(3);
    const attempts = await db.deliveryAttempt.findMany({ where: { userId } });
    expect(attempts.some((a) => a.status === 'unknown')).toBe(true);
    expect(JSON.stringify(attempts)).not.toMatch(/private|example.test|googleapis/);
    await db.user.update({ where: { id: userId }, data: { email: null } });
    await db.user.update({ where: { id: userId }, data: { email: address } });
    expect((await email.status(userId)).verified).toBe(false);
    const muted = [...preferences, { scope: { channel: 'center' }, values: { enabled: false, mode: 'off' } }];
    await db.notificationSettings.update({ where: { userId }, data: { preferences: muted } });
    const signal = {
      userId,
      portfolioId,
      type: 'roleChanged' as const,
      sourceVersion: 1,
      eventId: randomUUID(),
      occurredAt: new Date(),
      source: {},
    };
    await db.$transaction(async (tx) => {
      await enqueueExternalSignal(tx, signal);
      await enqueueExternalSignal(tx, signal);
    });
    await run();
    expect(send).toHaveBeenCalledTimes(4);
    expect(await db.notification.count({ where: { id: signal.eventId } })).toBe(0);
    const abandoned = await event();
    await db.channelDelivery.updateMany({
      where: { notificationId: abandoned.id },
      data: { state: 'processing', claimed: true, runAt: new Date(0) },
    });
    await run();
    expect(await db.channelDelivery.count({ where: { notificationId: abandoned.id, state: 'unknown' } })).toBe(1);
    const blocked = await event();
    await db.notificationSettings.update({
      where: { userId },
      data: { preferences: [...muted, { scope: {}, values: { pause: 'indefinite' } }] },
    });
    await run();
    expect(await db.channelDelivery.count({ where: { notificationId: blocked.id, state: 'pending' } })).toBe(1);
    await db.notificationSettings.update({ where: { userId }, data: { preferences: muted } });
    await db.channelDelivery.updateMany({ where: { notificationId: blocked.id }, data: { runAt: new Date() } });
    await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
    await run();
    expect(send).toHaveBeenCalledTimes(4);
    const active = await db.pushSubscription.findFirstOrThrow({ where: { userId } });
    const testInput = {
      kind: 'test' as const,
      sessionId: active.sessionId,
      subscriptionId: active.id,
      userId,
      version: active.version,
      attemptId: randomUUID(),
    };
    expect(await push.deliver(testInput)).toBe('accepted');
    expect(await push.deliver({ ...testInput, attemptId: randomUUID() })).toBe('rateLimited');
    await db.user.update({ where: { id: userId }, data: { pushTestedAt: null } });
    send.mockRejectedValueOnce({ statusCode: 410 });
    expect(await push.deliver({ ...testInput, attemptId: randomUUID() })).toBe('expired');
    expect(await db.pushSubscription.findUnique({ where: { id: active.id } })).toMatchObject({
      state: 'expired',
      material: null,
      fingerprint: null,
    });
    await db.channelDelivery.updateMany({
      where: { userId },
      data: { occurredAt: new Date(Date.now() - 31 * 86400000) },
    });
    await db.emailReservation.updateMany({ where: { userId }, data: { day: '2020-01-01' } });
    await pruneOldChannelQueue(db, new Date());
    expect(await db.channelDelivery.count({ where: { userId } })).toBe(0);
    expect(await db.emailReservation.count({ where: { userId } })).toBe(0);
  } finally {
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
}, 20000);
