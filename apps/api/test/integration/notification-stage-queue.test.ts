import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { generateVAPIDKeys, type sendNotification } from 'web-push';
import { Database } from '../../src/database.js';
import { emailChannel } from '../../src/email.js';
import { emailStore } from '../../src/email-store.js';
import { enqueueExternalSignal } from '../../src/email-policy.js';
import { drainChannels } from '../../src/email-queue.js';
import type { EmailTransport } from '../../src/email-transport.js';
import { cancelNotificationStages } from '../../src/notification-stage-queue.js';
import { createWebPush } from '../../src/web-push.js';
import { connectPush, pushStore } from '../../src/web-push-store.js';

const stages = [
  { channel: 'center', delayMinutes: 0, condition: 'unread' },
  { channel: 'push', delayMinutes: 10, condition: 'unread' },
  { channel: 'email', delayMinutes: 30, condition: 'unread' },
];
const schedule = { delivery: { mode: 'sequential', stages } };
const preferences = ['email', 'push'].map((channel) => ({
  scope: { channel },
  values: { enabled: true, mode: 'immediate' },
}));

test('Ступени от события, повторная авторизация, чтение и лимиты общей очереди', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({
    data: {
      email: randomUUID() + '@example.test',
      timezone: 'UTC',
      notificationSettings: { create: { preferences, schedule } },
      emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: new Date(Date.now() - 60000) } },
    },
  });
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: userId, name: 'План', color: '#112233' },
  });
  const config = { ...generateVAPIDKeys(), subject: 'mailto:admin@example.test' };
  const mail = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const send = vi.fn<typeof sendNotification>().mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
  const email = emailChannel(emailStore(db), mail);
  const push = createWebPush(pushStore(db, config), config, send);
  const run = () => drainChannels(db, { email, push }, userId);
  const start = new Date(Date.now() + 86400000).setUTCHours(12, 0, 0, 0);
  const at = (minutes: number) => new Date(start + minutes * 60000);
  const tick = (minutes: number) => vi.setSystemTime(at(minutes));
  const jobs = (notificationId: string) =>
    db.channelDelivery.findMany({ where: { userId, notificationId }, orderBy: { runAt: 'asc' } });
  async function event() {
    const eventId = randomUUID();
    const input = {
      userId,
      portfolioId,
      type: 'roleChanged' as const,
      sourceVersion: 1,
      eventId,
      occurredAt: new Date(),
      source: { importance: 'normal' as const },
    };
    await db.$transaction(async (tx) => {
      await enqueueExternalSignal(tx, input);
      await enqueueExternalSignal(tx, input);
      await tx.notification.create({
        data: {
          id: eventId,
          userId,
          portfolioId,
          type: input.type,
          importance: 'normal',
          cardKey: eventId,
          status: 'informational',
          sourceVersion: 1,
        },
      });
    });
    return eventId;
  }
  try {
    const device = await db.device.create({ data: { userId, clientHash: randomUUID() } });
    const session = await db.session.create({
      data: { deviceId: device.id, userId, expiresAt: at(300), tokenHash: randomUUID() },
    });
    await connectPush(
      db,
      session,
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(),
        keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
      },
      config,
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    tick(0);
    const first = await event();
    const read = await event();
    expect(await jobs(first)).toMatchObject([
      { channel: 'push', runAt: at(10), stage: { channel: 'push', initialImportance: 'normal' } },
      { channel: 'email', runAt: at(30), stage: { channel: 'email', condition: 'unread' } },
    ]);
    await db.$transaction(async (tx) => {
      await tx.notification.update({ where: { id: read }, data: { readAt: new Date() } });
      await cancelNotificationStages(tx, userId, [read]);
      await tx.notification.update({ where: { id: read }, data: { readAt: null } });
    });
    expect((await jobs(read)).map((j) => j.state)).toEqual(['cancelled', 'cancelled']);
    tick(9);
    await run();
    expect(send).not.toHaveBeenCalled();
    tick(10);
    await Promise.all([run(), run()]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(mail).not.toHaveBeenCalled();
    tick(30);
    // Пауза между захватом и проверкой в хранилище транспорта.
    await drainChannels(
      db,
      {
        push,
        email: {
          ...email,
          async deliver(job) {
            await db.notificationSettings.update({
              where: { userId },
              data: { preferences: [...preferences, { scope: {}, values: { pause: 'indefinite' } }] },
            });
            return email.deliver(job);
          },
        },
      },
      userId,
    );
    expect(mail).not.toHaveBeenCalled();
    expect((await jobs(first))[1]).toMatchObject({ state: 'pending', attempt: 1, runAt: at(31) });
    await db.notificationSettings.update({
      where: { userId },
      data: {
        preferences: [...preferences, { scope: { channel: 'push', type: 'roleChanged' }, values: { mode: 'off' } }],
      },
    });
    const skipped = await event();
    expect(await jobs(skipped)).toMatchObject([{ channel: 'email', runAt: at(60) }]);
    await db.notificationSettings.update({ where: { userId }, data: { preferences } });
    tick(31);
    await run();
    expect(mail).toHaveBeenCalledTimes(1);
    const next = await event();
    await db.notificationSettings.update({ where: { userId }, data: { preferences: preferences.slice(0, 1) } });
    tick(61);
    await run();
    expect((await jobs(next)).map((j) => j.state)).toEqual(['cancelled', 'cancelled']);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);

    const escalation = {
      delivery: {
        mode: 'sequential',
        stages: [{ channel: 'push', delayMinutes: 0, condition: 'importanceIncreased' }],
      },
    };
    await db.notificationSettings.update({ where: { userId }, data: { preferences, schedule: escalation } });
    const raised = await event();
    await run();
    expect(await jobs(raised)).toMatchObject([{ state: 'pending', runAt: at(62) }]);
    await db.notification.update({
      where: { id: raised },
      data: { importance: 'critical', placement: 'snoozed', snoozedUntil: at(63) },
    });
    tick(62);
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    tick(63);
    await run();
    expect(send).toHaveBeenCalledTimes(2);
    const stale = await event();
    await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
    await run();
    expect(await jobs(stale)).toMatchObject([{ state: 'cancelled' }]);
  } finally {
    vi.useRealTimers();
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
}, 20000);

test('Чтение до первого захвата SQL-задания отменяет только последовательную доставку', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({
    data: {
      email: randomUUID() + '@example.test',
      timezone: 'UTC',
      notificationSettings: { create: { preferences, schedule } },
      emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: new Date(Date.now() - 60000) } },
    },
  });
  async function readCard() {
    const type = 'accessRevoked';
    const status = 'informational';
    const cardKey = randomUUID();
    const occurredAt = new Date();
    const { id } = await db.notification.create({
      data: {
        userId,
        cardKey,
        type,
        status,
        importance: 'important',
        sourceVersion: 1,
        events: { create: { version: 1, type, status, source: cardKey, sourceVersion: 1, occurredAt } },
      },
    });
    await db.$transaction(async (tx) => {
      await tx.notification.update({ where: { id }, data: { readAt: new Date() } });
      await cancelNotificationStages(tx, userId, [id]);
    });
    return db.channelDelivery.findMany({ where: { userId, cardId: id } });
  }
  try {
    expect(await readCard()).toMatchObject([{ state: 'cancelled', stage: { channel: 'email', delayMinutes: 30 } }]);
    await db.notificationSettings.update({ where: { userId }, data: { schedule: {} } });
    expect(await readCard()).toMatchObject([{ state: 'pending', stage: null }]);
  } finally {
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
