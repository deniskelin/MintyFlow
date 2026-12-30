import { randomUUID } from 'node:crypto';
import { afterAll, expect, test, vi } from 'vitest';
import { Access, cookieName, newSession } from '../../src/access.js';
import { DataArchiveService } from '../../src/data-archive/service.js';
import { Database } from '../../src/database.js';
import { notifySystem, notifyChannel, systemDeliveryAllowed } from '../../src/system-notifications.js';
import { SystemNotificationsController } from '../../src/system-notifications-controller.js';

const db = new Database();
const users: string[] = [];
async function participant() {
  const { id: userId } = await db.user.create({ data: {} });
  users.push(userId);
  const device = await db.device.create({ data: { userId, clientHash: randomUUID() } });
  const session = newSession();
  await db.session.create({ data: { ...session.data, userId, deviceId: device.id } });
  return { userId, cookie: cookieName + '=' + session.token };
}
afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

test('Один итог при гонке, повторе и возобновлении импорта, откат вместе с источником', async () => {
  const { userId } = await participant();
  const id = randomUUID();
  const notify = () => db.$transaction((tx) => notifySystem(tx, userId, { type: 'archiveImported', id }));
  await db.$transaction((tx) => notifySystem(tx, userId, { type: 'archiveImportFailed', id }));
  await Promise.all([notify(), notify()]);
  await notify();
  await expect(
    db.$transaction(async (tx) => {
      await notifySystem(tx, userId, { type: 'exportReady', id });
      throw Error('rollback');
    }),
  ).rejects.toThrow('rollback');
  const cards = await db.notification.findMany({
    where: { userId },
    include: { events: { orderBy: { version: 'asc' } } },
  });
  expect(cards).toMatchObject([
    { type: 'archiveImported', version: 2, events: [{ type: 'archiveImportFailed' }, { type: 'archiveImported' }] },
  ]);
  expect(JSON.stringify(cards)).not.toContain(id);
});

test('Контроллер проверяет сеанс, владельца, порог, закрытый набор полей и восстановление', async () => {
  const { userId, cookie } = await participant();
  const controller = new SystemNotificationsController(db, new Access(db));
  const base = { userId, id: randomUUID() };
  const lost = { ...base, type: 'connectionLost', elapsedMs: 900000 };
  await expect(controller.report('', lost)).rejects.toMatchObject({ status: 401 });
  for (const bad of [
    { ...lost, userId: randomUUID() },
    { ...lost, elapsedMs: 899999 },
    { ...lost, text: 'x' },
    { ...base, type: 'deliveryFailed' },
  ]) {
    await expect(controller.report(cookie, bad)).rejects.toMatchObject({ status: 400 });
  }
  await controller.report(cookie, lost);
  await controller.report(cookie, { ...base, type: 'connectionRestored' });
  await controller.report(cookie, lost);
  await controller.report(cookie, { ...base, type: 'syncConflict' });
  await controller.report(cookie, { ...base, type: 'syncConflict' });
  const cards = await db.notification.findMany({ where: { userId }, include: { events: true } });
  expect(cards).toHaveLength(2);
  expect(cards).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'connectionRestored', status: 'completed', version: 2 }),
      expect.objectContaining({ type: 'syncConflict', status: 'active', version: 1 }),
    ]),
  );
  for (let i = 0; i < 25; i++) await controller.report(cookie, lost);
  await expect(controller.report(cookie, lost)).rejects.toMatchObject({ status: 429 });
});

test('Ошибка доставки не инициирует рассылку и исключает повреждённый канал', async () => {
  const { userId } = await participant();
  const id = randomUUID();
  const send = () =>
    db.$transaction((tx) => notifyChannel(tx, userId, { type: 'deliveryFailed', channel: 'telegram', id }));
  await Promise.all([send(), send()]);
  const cards = await db.notification.findMany({ where: { userId } });
  expect(cards).toMatchObject([{ type: 'deliveryFailed', reason: 'telegram' }]);
  expect(systemDeliveryAllowed('deliveryFailed', 'telegram', 'telegram')).toBe(false);
  expect(systemDeliveryAllowed('reconnectRequired', null, 'email')).toBe(false);
  expect(systemDeliveryAllowed('deliveryFailed', 'telegram', 'push')).toBe(true);
  expect(await db.telegramDelivery.count({ where: { userId } })).toBe(0);
});

test('Готовый архив создаёт ровно одну карточку владельца без пути к файлу', async () => {
  const { userId } = await participant();
  const service = new DataArchiveService(db, new Access(db));
  const job = await service.createExport(userId, { from: null, to: null });
  try {
    await vi.waitFor(async () => expect((await service.getExportJob(userId, job.id)).status).toBe('READY'), {
      timeout: 4000,
    });
    const cards = await db.notification.findMany({ where: { userId }, include: { events: true } });
    expect(cards).toMatchObject([
      { type: 'archiveExportReady', reason: null, events: [{ type: 'archiveExportReady' }] },
    ]);
    expect(JSON.stringify(cards)).not.toContain(job.id);
  } finally {
    await service.cancelExport(userId, job.id);
  }
});
