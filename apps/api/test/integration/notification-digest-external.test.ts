import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { generateVAPIDKeys, type sendNotification } from 'web-push';
import { Database } from '../../src/database.js';
import { emailChannel } from '../../src/email.js';
import { emailStore } from '../../src/email-store.js';
import { enqueueExternalSignal } from '../../src/email-policy.js';
import { drainChannels } from '../../src/email-queue.js';
import type { EmailTransport } from '../../src/email-transport.js';
import { publishExternalDigest } from '../../src/notification-digest-external.js';
import { collectDigests } from '../../src/notification-digest-store.js';
import { createWebPush } from '../../src/web-push.js';
import { connectPush, pushStore } from '../../src/web-push-store.js';

const preferences = ['email', 'push'].map((channel) => ({
  scope: { channel },
  values: { enabled: true, privacy: 'standard' },
}));
const daily = {
  frequency: 'daily',
  time: '07:00',
  sections: ['risks'],
  channels: ['center', 'email', 'push'],
  portfolioIds: [],
  splitByPortfolio: false,
};
const schedule = { digests: [daily] };

async function setup() {
  const db = new Database();
  const { id: userId } = await db.user.create({
    data: {
      email: randomUUID() + '@example.test',
      timezone: 'UTC',
      notificationSettings: { create: { preferences, schedule } },
      emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: new Date() } },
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
  const device = await db.device.create({ data: { userId, clientHash: randomUUID() } });
  const start = new Date(Date.now() + 86400000).setUTCHours(7, 0, 0, 0);
  const session = await db.session.create({
    data: { deviceId: device.id, userId, expiresAt: new Date(start + 86400000), tokenHash: randomUUID() },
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
  await db.notification.create({
    data: { userId, portfolioId, type: 'cashGap', importance: 'critical', cardKey: randomUUID(), sourceVersion: 1 },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  const tick = (minutes: number) => vi.setSystemTime(start + minutes * 60000);
  tick(0);
  const run = () => drainChannels(db, { email, push }, userId);
  const publish = () =>
    db.$transaction((tx) =>
      collectDigests(tx, userId, new Date(), async (client, ref) => {
        await publishExternalDigest(client, ref);
        await publishExternalDigest(client, ref);
      }),
    );
  async function cleanup() {
    vi.useRealTimers();
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
  return { db, userId, portfolioId, mail, send, email, push, tick, run, publish, cleanup };
}

test('Сводка сохраняет только ссылку, повторно проверяет паузу, не дублирует выпуск и не раскрывает данные', async () => {
  const { db, userId, mail, send, tick, run, publish, cleanup } = await setup();
  try {
    await publish();
    await publish();
    const jobs = await db.channelDelivery.findMany({ where: { userId } });
    expect(jobs).toHaveLength(2);
    const interval = await db.notificationDigestInterval.findFirstOrThrow({ where: { userId } });
    for (const job of jobs)
      expect(job.signal).toEqual({
        intervalId: interval.id,
        key: JSON.stringify(['digest', userId, 'daily', interval.date, job.channel, null]),
      });
    await db.notificationSettings.update({
      where: { userId },
      data: {
        preferences: [...preferences, { scope: {}, values: { pause: 'indefinite' } }],
      },
    });
    await run();
    expect(mail).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await db.notificationSettings.update({ where: { userId }, data: { preferences } });
    tick(1);
    await Promise.all([run(), run()]);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0]![1]).toBe('MintyFlow · Сводка по расписанию');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toBe(
      JSON.stringify({ notificationId: jobs.find((j) => j.channel === 'push')!.notificationId }),
    );
  } finally {
    await cleanup();
  }
});

test('Совпавшие ежедневный и еженедельный выпуски сохраняют суточный лимит почты', async () => {
  const { db, userId, mail, run, publish, cleanup } = await setup();
  try {
    const weekly = { ...daily, frequency: 'weekly', day: new Date().getUTCDay() || 7 };
    await db.notificationSettings.update({
      where: { userId },
      data: { schedule: { digests: [daily, weekly] }, updatedAt: new Date(Date.now() - 60000) },
    });
    await publish();
    expect(await db.channelDelivery.count({ where: { userId, channel: 'email' } })).toBe(2);
    await Promise.all([run(), run()]);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(await db.emailReservation.count({ where: { userId, type: 'digest' } })).toBe(1);
  } finally {
    await cleanup();
  }
});

test.each(['access', 'schedule', 'binding', 'vacation', 'disabled', 'portfolio'])(
  'Отмена перед транспортом · %s',
  async (cause) => {
    const { db, userId, portfolioId, mail, send, email, push, publish, cleanup } = await setup();
    try {
      await publish();
      const change = async () => {
        if (cause === 'access') await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
        if (cause === 'binding') {
          await db.emailBinding.deleteMany({ where: { userId } });
          await db.pushSubscription.deleteMany({ where: { userId } });
        }
        if (cause === 'schedule')
          await db.notificationSettings.update({ where: { userId }, data: { schedule: {} } });
        if (cause === 'disabled')
          await db.notificationSettings.update({ where: { userId }, data: { preferences: [] } });
        if (cause === 'portfolio')
          await db.notificationSettings.update({
            where: { userId },
            data: {
              preferences: [...preferences, { scope: { portfolioId }, values: { enabled: false } }],
            },
          });
        if (cause === 'vacation')
          await db.notificationSettings.update({
            where: { userId },
            data: {
              schedule: {
                ...schedule,
                vacation: { allowedTypes: [], until: new Date(Date.now() + 600000).toISOString() },
              },
            },
          });
      };
      await drainChannels(
        db,
        {
          email: {
            ...email,
            async deliver(job) {
              await change();
              return email.deliver(job);
            },
          },
          push: {
            ...push,
            async deliver(job) {
              await change();
              return push.deliver(job);
            },
          },
        },
        userId,
      );
      expect(await db.channelDelivery.count({ where: { userId, state: 'cancelled' } })).toBe(2);
      expect(mail).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  },
);

test.each(['parallel', 'sequential'])('Одна сводка после тихих часов · %s', async (mode) => {
  const { db, userId, portfolioId, mail, send, run, tick, cleanup } = await setup();
  try {
    const stages = ['email', 'push'].map((channel, delayMinutes) => ({
      channel,
      delayMinutes,
      condition: 'unread',
    }));
    await db.notificationSettings.update({
      where: { userId },
      data: {
        schedule: { quietExit: 'digest', delivery: mode === 'parallel' ? { mode } : { mode, stages } },
        preferences: [
          ...preferences.map((p) => ({ ...p, values: { ...p.values, mode: 'immediate' } })),
          { scope: {}, values: { quiet: { start: '22:00', end: '08:00' } } },
        ],
      },
    });
    for (let i = 0; i < 3; i++)
      await db.$transaction((tx) =>
        enqueueExternalSignal(tx, {
          userId,
          portfolioId,
          type: 'roleChanged',
          sourceVersion: 1,
          eventId: randomUUID(),
          occurredAt: new Date(),
          source: {},
        }),
      );
    tick(1);
    await run();
    expect(await db.channelDelivery.count({ where: { userId, state: 'pending' } })).toBe(6);
    tick(60);
    await Promise.all([run(), run()]);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0]![1]).toBe('В MintyFlow есть важное уведомление');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await db.channelDelivery.count({ where: { userId, state: 'accepted' } })).toBe(2);
  } finally {
    await cleanup();
  }
});
