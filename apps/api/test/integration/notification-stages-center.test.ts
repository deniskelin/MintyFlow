import { randomBytes, randomUUID } from 'node:crypto';
import { expect, onTestFinished, test, vi } from 'vitest';
import { generateVAPIDKeys, type sendNotification } from 'web-push';
import { Database } from '../../src/database.js';
import { emailChannel } from '../../src/email.js';
import { drainChannels } from '../../src/email-queue.js';
import { emailStore } from '../../src/email-store.js';
import type { EmailTransport } from '../../src/email-transport.js';
import { financialRules } from '../../src/financial-notification-rules.js';
import { recalculateFinancialNotifications } from '../../src/financial-notifications.js';
import { financialTransport } from '../../src/financial-transport.js';
import { visibleCards } from '../../src/notification-cards.js';
import { command } from '../../src/notification-center.js';
import { createWebPush } from '../../src/web-push.js';
import { connectPush, pushStore } from '../../src/web-push-store.js';

// Через 12 минут до платежа останется один день вместо двух.
const at = (minutes: number) => new Date(Date.parse('2030-01-01T23:48:00Z') + minutes * 60000);
const tick = (minutes: number) => vi.setSystemTime(at(minutes));

async function fixture(mode: 'unread' | 'importanceIncreased' | 'parallel') {
  const db = new Database();
  const external = mode === 'unread' ? ['push', 'email'] : ['email'];
  const preferences = external.flatMap((channel) => [
    { scope: { channel }, values: { enabled: true } },
    { scope: { channel, type: 'upcoming' }, values: { mode: 'immediate' } },
  ]);
  const schedule =
    mode === 'parallel'
      ? {}
      : {
          delivery: {
            mode: 'sequential',
            stages: [
              { channel: 'center', delayMinutes: 5, condition: mode },
              ...(mode === 'unread' ? [{ channel: 'push', delayMinutes: 10, condition: mode }] : []),
              { channel: 'email', delayMinutes: mode === 'unread' ? 30 : 10, condition: mode },
            ],
          },
        };
  const { id: userId } = await db.user.create({
    data: {
      email: randomUUID() + '@example.test',
      timezone: 'UTC',
      notificationSettings: { create: { preferences, schedule } },
      emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: at(-1) } },
    },
  });
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: userId, name: 'План', color: '#112233' },
  });
  onTestFinished(async () => {
    vi.useRealTimers();
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });
  const { id: accountId } = await db.account.create({
    data: {
      name: 'Карта',
      opening: '2030-01-01',
      balance: 50000n,
      type: { create: { portfolioId, base: 'DEBIT' } },
    },
  });
  const due = '2030-01-03';
  await db.operation.create({
    data: {
      portfolioId,
      accountId,
      kind: 'EXPENSE',
      name: 'Платёж',
      comment: '',
      due,
      planned: due,
      amount: 10000n,
    },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  tick(-1);
  const config = { ...generateVAPIDKeys(), subject: 'mailto:admin@example.test' };
  const mail = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const send = vi.fn<typeof sendNotification>().mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
  const email = emailChannel(emailStore(db), mail);
  const push = createWebPush(pushStore(db, config), config, send);
  if (mode === 'unread') {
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
  }
  async function recalculate() {
    const now = new Date();
    const result = await db.$transaction((tx) =>
      recalculateFinancialNotifications(tx, {
        portfolioId,
        now,
        rulesFor: (_, timezone, preferences, schedule) =>
          financialRules({ portfolioId, now, timezone, preferences, schedule }),
        transport: {
          ...financialTransport,
          channels: () =>
            Promise.resolve({
              email: { available: true, connected: true },
              push: { available: true, connected: mode === 'unread' },
            }),
        },
      }),
    );
    expect(result).toBe(true);
  }
  tick(0);
  await recalculate();
  const where = { userId, portfolioId, type: 'upcoming' };
  const cards = () => db.$transaction((tx) => visibleCards(tx, userId, new Date(), where));
  const jobs = () => db.channelDelivery.findMany({ where, orderBy: { runAt: 'asc' } });
  async function act(action: 'read' | 'archive') {
    const [{ id, version } = {}] = await cards();
    if (!id || !version) throw new Error('Нет карточки платежа');
    return db.$transaction((tx) =>
      command(
        tx,
        userId,
        'UTC',
        {
          requestId: randomUUID(),
          command: action,
          targets: { items: [{ id, version }] },
        },
        new Date(),
      ),
    );
  }
  return { cards, jobs, act, recalculate, mail, send, drain: () => drainChannels(db, { email, push }, userId) };
}

test.each(['read', 'archive'] as const)('18 · %s до второй ступени отменяет Push и почту', async (action) => {
  const { cards, jobs, act, recalculate, drain, send, mail } = await fixture('unread');
  tick(4);
  await recalculate();
  expect(await cards()).toEqual([]);
  tick(5);
  expect(await cards()).toMatchObject([{ importance: 'normal', readAt: null }]);
  expect(await jobs()).toMatchObject([
    { channel: 'push', state: 'pending', occurredAt: at(0), runAt: at(10) },
    { channel: 'email', state: 'pending', occurredAt: at(0), runAt: at(30) },
  ]);
  expect(await act(action)).toMatchObject({ changed: 1, summary: { unread: 0 } });
  expect((await jobs()).map((job) => job.state)).toEqual(['cancelled', 'cancelled']);
  await recalculate();
  tick(30);
  await drain();
  expect(send).not.toHaveBeenCalled();
  expect(mail).not.toHaveBeenCalled();
  expect((await jobs()).map((job) => job.state)).toEqual(['cancelled', 'cancelled']);
});

test('18 · повышение важности открывает центр и выпускает исходное задание один раз', async () => {
  const { cards, jobs, recalculate, drain, mail } = await fixture('importanceIncreased');
  const [job] = await jobs();
  expect(job).toMatchObject({ runAt: at(10), stage: { initialImportance: 'normal' } });
  tick(10);
  await drain();
  expect(await cards()).toEqual([]);
  expect(mail).not.toHaveBeenCalled();
  tick(12);
  await recalculate();
  await recalculate();
  expect(await cards()).toMatchObject([{ importance: 'important', version: 2 }]);
  expect(await jobs()).toMatchObject([
    {
      id: job!.id,
      state: 'pending',
      occurredAt: at(0),
      signal: { importance: 'important' },
      stage: { initialImportance: 'normal', runAt: at(10).toISOString() },
    },
  ]);
  await drain();
  await recalculate();
  await drain();
  expect(mail).toHaveBeenCalledTimes(1);
  expect(await jobs()).toMatchObject([{ id: job!.id, state: 'accepted' }]);
});

test('P1 · чтение в центре сохраняет параллельную доставку', async () => {
  const { act, jobs, drain, mail } = await fixture('parallel');
  expect(await act('read')).toMatchObject({ changed: 1, summary: { unread: 0 } });
  expect(await jobs()).toMatchObject([{ stage: null, state: 'pending', runAt: at(0) }]);
  await drain();
  expect(mail).toHaveBeenCalledTimes(1);
  expect(await jobs()).toMatchObject([{ state: 'accepted' }]);
});
