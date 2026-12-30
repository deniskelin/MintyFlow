import { randomBytes, randomUUID } from 'node:crypto';
import { generateVAPIDKeys, type sendNotification } from 'web-push';
import { afterEach, expect, test, vi } from 'vitest';
import { Database } from '../../src/database.js';
import { FinancialNotificationScheduler } from '../../src/financial-notification-scheduler.js';
import { recordInformation } from '../../src/participant-records.js';
import { notifyMember, forgetPortfolio } from '../../src/membership-notifications.js';
import { notifySecurity } from '../../src/security-notifications.js';
import { notifySystem } from '../../src/system-notifications.js';
import { reserveDeliveries, prepareDelivery, recordDelivery } from '../../src/telegram-delivery.js';
import { emailChannel } from '../../src/email.js';
import { emailStore } from '../../src/email-store.js';
import type { EmailTransport } from '../../src/email-transport.js';
import { drainChannels } from '../../src/email-queue.js';
import { connectPush, pushStore } from '../../src/web-push-store.js';
import { createWebPush } from '../../src/web-push.js';

const db = new Database();
const users: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await db.portfolio.deleteMany({ where: { ownerId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  await db.$disconnect();
});
async function setup() {
  const config = { ...generateVAPIDKeys(), subject: 'mailto:a@example.test' };
  vi.stubEnv('MINTYFLOW_WEB_PUSH_VAPID_SUBJECT', config.subject);
  vi.stubEnv('MINTYFLOW_WEB_PUSH_VAPID_PUBLIC_KEY', config.publicKey);
  vi.stubEnv('MINTYFLOW_WEB_PUSH_VAPID_PRIVATE_KEY', config.privateKey);
  vi.stubEnv('SMTP_HOST', 'localhost');
  vi.stubEnv('SMTP_FROM', 'test@example.test');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'stub');
  const preferences = [
    { scope: { channel: 'center' }, values: { mode: 'off' } },
    ...['telegram', 'email', 'push'].flatMap((channel) => [
      { scope: { channel }, values: { enabled: true, mode: 'immediate' } },
      { scope: { type: 'incomeExpected', channel }, values: { mode: 'immediate', daysBefore: 2 } },
      { scope: { type: 'operationChanged', channel }, values: { activityScope: 'affected' } },
    ]),
  ];
  const { id: userId } = await db.user.create({
    data: {
      timezone: 'UTC',
      email: randomUUID() + '@example.test',
      notificationSettings: { create: { preferences } },
      emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: new Date(0) } },
    },
  });
  users.push(userId);
  const chatId = String(Date.now());
  await db.telegramAccount.create({
    data: { userId, chatId, telegramId: chatId, botState: 'OK', linkedAt: new Date(0) },
  });
  const device = await db.device.create({ data: { userId, clientHash: randomUUID() } });
  const session = await db.session.create({
    data: { userId, deviceId: device.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) },
  });
  await connectPush(
    db,
    session,
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(),
      keys: { auth: randomBytes(16).toString('base64url'), p256dh: generateVAPIDKeys().publicKey },
    },
    config,
  );
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: userId, name: 'Приватно', color: '#112233' },
  });
  const send = vi.fn<typeof sendNotification>().mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
  const mail = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const transports = {
    email: emailChannel(emailStore(db), mail),
    push: createWebPush(pushStore(db, config), config, send),
  };
  const run = () => drainChannels(db, transports, userId);
  const reserve = () => reserveDeliveries(db, 25, new Date(), userId);
  const jobs = () => db.channelDelivery.findMany({ where: { userId } });
  return { userId, portfolioId, preferences, send, mail, run, reserve, jobs };
}

test('Пересчёт без центра ставит только новые стадии и сохраняет квитанцию после отзыва', async () => {
  const { userId, portfolioId, run, reserve, send, mail, jobs } = await setup();
  const due = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const operation = await db.operation.create({
    data: { portfolioId, due, planned: due, name: 'Секрет', kind: 'INCOME', comment: '', amount: 123456789n },
  });
  const scheduler = new FinancialNotificationScheduler(db);
  const recalc = async () => {
    await db.notificationJob.upsert({
      where: { portfolioId },
      create: { portfolioId },
      update: { pending: true, sourceVersion: { increment: 1 } },
    });
    await scheduler.runBatch(new Date(), [portfolioId]);
  };
  await recalc();
  await recalc();
  expect(await db.notification.count({ where: { userId } })).toBe(0);
  expect(await jobs()).toHaveLength(3);
  expect(JSON.stringify(await jobs())).not.toMatch(/Секрет|123456789/);
  await Promise.all([run(), run()]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(mail).toHaveBeenCalledTimes(1);
  const [reservation] = await reserve();
  const message = await prepareDelivery(db, reservation!);
  expect(message).toMatchObject({
    kind: 'incomeExpected',
    portfolioId: null,
    operationId: null,
    confirmable: false,
  });
  expect(await prepareDelivery(db, reservation!)).toBeUndefined();
  await db.operation.update({ where: { id: operation.id }, data: { cancelled: true } });
  await recalc();
  await db.$transaction((tx) => forgetPortfolio(tx, portfolioId, userId));
  await recordDelivery(db, { id: message!.id, reservation: reservation!, ok: true });
  expect(await db.deliveryAttempt.count({ where: { userId, status: 'accepted' } })).toBe(3);
});

test('Фильтр собственных действий, повтор, пауза и отзыв доступа действуют до отправки', async () => {
  const { userId, portfolioId, preferences, run, reserve, send, mail, jobs } = await setup();
  const notify = (own: boolean, affected: boolean) =>
    db.$transaction((tx) =>
      recordInformation(tx, 1n, [
        { userId, portfolioId, type: 'operationChanged', own, affected, importance: 'normal' },
      ]),
    );
  await notify(true, true);
  await notify(false, false);
  expect(await jobs()).toHaveLength(0);
  await db.notificationSettings.update({
    where: { userId },
    data: { preferences: [...preferences, { scope: {}, values: { pause: 'indefinite' } }] },
  });
  await notify(false, true);
  await notify(false, true);
  await run();
  for (const token of await reserve()) expect(await prepareDelivery(db, token)).toBeUndefined();
  expect((await jobs()).map((j) => j.state)).toEqual(['pending', 'pending', 'pending']);
  await db.notificationSettings.update({ where: { userId }, data: { preferences } });
  await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
  await db.channelDelivery.updateMany({ where: { userId }, data: { runAt: new Date() } });
  await run();
  for (const token of await reserve()) expect(await prepareDelivery(db, token)).toBeUndefined();
  expect((await jobs()).every((j) => j.state === 'cancelled')).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(mail).not.toHaveBeenCalled();
});

test('Обязательная карточка не дублирует очередь, сбой и восстановление используют один эпизод', async () => {
  const { userId, run, mail, jobs } = await setup();
  await db.$transaction((tx) => notifySecurity(tx, userId, 11n, 'newLogin'));
  expect(await db.notification.count({ where: { userId, type: 'newLogin' } })).toBe(1);
  expect(await jobs()).toHaveLength(3);
  mail.mockResolvedValueOnce('permanent');
  await run();
  expect(
    (await jobs())
      .filter((j) => j.type === 'deliveryFailed')
      .map((j) => j.channel)
      .sort(),
  ).toEqual(['push', 'telegram']);
  await run();
  await db.$transaction((tx) => notifyMember(tx, userId, { type: 'accessRevoked' }));
  await run();
  expect(await db.channelIssue.count({ where: { userId } })).toBe(0);
  expect((await jobs()).filter((j) => j.type === 'channelRestored')).toHaveLength(3);
  expect((await jobs()).filter((j) => j.type === 'deliveryFailed')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ channel: 'telegram', state: 'cancelled' }),
      expect.objectContaining({ channel: 'push', state: 'accepted' }),
    ]),
  );
});

test('Отключённый канал и истёкшие события не оживают после включения', async () => {
  const { userId, preferences, run, send, mail, jobs } = await setup();
  vi.stubEnv('SMTP_HOST', '');
  await db.notificationSettings.update({
    where: { userId },
    data: {
      preferences: [...preferences, { scope: { type: 'exportReady', channel: 'push' }, values: { mode: 'off' } }],
    },
  });
  const id = randomUUID();
  await db.$transaction((tx) => notifySystem(tx, userId, { type: 'exportReady', id }));
  expect((await jobs()).map((j) => j.channel)).toEqual(['telegram']);
  await db.$transaction((tx) => notifyMember(tx, userId, { type: 'accessRevoked' }, new Date(0)));
  await db.notificationSettings.update({ where: { userId }, data: { preferences } });
  vi.stubEnv('SMTP_HOST', 'localhost');
  await db.$transaction((tx) => notifySystem(tx, userId, { type: 'exportReady', id }));
  await run();
  expect(send).not.toHaveBeenCalled();
  expect(mail).not.toHaveBeenCalled();
});

test('Разовое изменение не теряется при отмене активного сигнала, повтор пересчёта не оживляет историю', async () => {
  const { userId, portfolioId, preferences, jobs, run, mail, send } = await setup();
  await db.notificationSettings.update({
    where: { userId },
    data: {
      preferences: [
        ...preferences,
        ...['email', 'push', 'telegram'].map((channel) => ({
          scope: { channel, type: 'amountChanged' },
          values: { mode: 'immediate' },
        })),
      ],
    },
  });
  const due = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const { id } = await db.operation.create({
    data: {
      portfolioId,
      due,
      planned: due,
      name: 'Доход',
      kind: 'INCOME',
      comment: '',
      amount: 1000n,
      changes: { create: { previous: { amount: '500' }, current: { amount: '1000' } } },
    },
  });
  const scheduler = new FinancialNotificationScheduler(db);
  async function recalc() {
    await db.notificationJob.upsert({
      where: { portfolioId },
      create: { portfolioId },
      update: { pending: true, sourceVersion: { increment: 1 } },
    });
    await scheduler.runBatch(new Date(), [portfolioId]);
  }
  await recalc();
  expect((await jobs()).map((j) => j.type)).toEqual(['incomeExpected', 'incomeExpected', 'incomeExpected']);
  await db.operation.update({
    where: { id },
    data: { amount: 1200n, changes: { create: { previous: { amount: '1000' }, current: { amount: '1200' } } } },
  });
  await recalc();
  await db.operation.update({ where: { id }, data: { cancelled: true } });
  await recalc();
  await recalc();
  const queued = await jobs();
  expect(queued.filter((j) => j.type === 'incomeExpected' && j.state === 'cancelled')).toHaveLength(3);
  expect(queued.filter((j) => j.type === 'amountChanged' && j.state === 'pending')).toHaveLength(3);
  await run();
  expect(mail).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

test('Перед получением текста и повторной попыткой проверяются подписка и резервирование', async () => {
  const { userId, preferences, reserve, jobs, run, send, mail } = await setup();
  await db.$transaction((tx) => notifySecurity(tx, userId, 42n, 'newLogin'));
  const [reservation] = await reserve();
  const msg = await prepareDelivery(db, reservation!);
  await recordDelivery(db, { id: msg!.id, reservation: reservation!, ok: false, error: 'refused' });
  await db.channelDelivery.updateMany({ where: { userId }, data: { runAt: new Date() } });
  const [second] = await reserve();
  expect(second).not.toBe(reservation);
  await db.notificationSettings.update({
    where: { userId },
    data: {
      preferences: [
        ...preferences,
        { scope: { type: 'newLogin', channel: 'telegram' }, values: { mode: 'off' } },
        { scope: { channel: 'email', type: 'newLogin' }, values: { mode: 'off' } },
        { scope: { type: 'newLogin', channel: 'push' }, values: { mode: 'off' } },
      ],
    },
  });
  expect(await prepareDelivery(db, second!)).toBeUndefined();
  await run();
  expect((await jobs()).every((row) => row.state === 'cancelled')).toBe(true);
  expect(mail).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(await db.deliveryAttempt.count({ where: { userId, channel: 'telegram' } })).toBe(2);
});
