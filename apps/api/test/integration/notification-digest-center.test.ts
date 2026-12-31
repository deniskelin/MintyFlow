import { randomUUID } from 'node:crypto';
import { notificationPageSchema } from '@mintyflow/contracts';
import { expect, onTestFinished, test } from 'vitest';
import { Database } from '../../src/database.js';
import { visibleCards } from '../../src/notification-cards.js';
import { command, page, summary } from '../../src/notification-center.js';
import { publishCenterDigest } from '../../src/notification-digest-center.js';
import { maintainNotifications } from '../../src/notifications.js';

const now = new Date();
const day = 86_400_000;

async function fixture() {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: {} });
  const { id: ownerId } = await db.user.create({ data: {} });
  const portfolio = () =>
    db.portfolio.create({
      data: {
        name: 'Планы',
        color: '#123456',
        ownerId,
        members: { create: { userId, role: 'VIEWER' } },
      },
    });
  onTestFinished(async () => {
    await db.auditEvent.deleteMany({ where: { actorId: ownerId } });
    await db.portfolio.deleteMany({ where: { ownerId } });
    await db.user.deleteMany({ where: { id: { in: [userId, ownerId] } } });
    await db.$disconnect();
  });
  const { id: portfolioId } = await portfolio();
  const schedule = { grouping: { enabled: true, windowMinutes: 15 } };
  await db.notificationSettings.create({ data: { userId, schedule } });
  return { db, userId, ownerId, portfolioId, portfolio };
}

test('Сводка ссылается на один выпуск, пересчитывает валюты, права и отпуск при чтении', async () => {
  const { db, userId, portfolioId, portfolio } = await fixture();
  const second = (await portfolio()).id;
  const date = now.toISOString().slice(0, 10);
  const options = {
    frequency: 'daily',
    time: '09:00',
    channels: ['center', 'push'],
    portfolioIds: [],
    sections: ['debts', 'risks'],
    splitByPortfolio: false,
  };
  const items = [portfolioId, second].map((id, i) => ({
    portfolioId: id,
    id: randomUUID(),
    section: 'debts',
    type: 'EXPENSE',
    date,
    importance: i ? 'normal' : 'critical',
    money: { currency: i ? 'USD' : 'RUB', minor: i ? '1002' : '4005' },
  }));
  const { id: intervalId } = await db.notificationDigestInterval.create({
    data: {
      userId,
      frequency: 'daily',
      from: date,
      date,
      scheduledAt: now,
      nextAt: new Date(+now + day),
      snapshot: {
        options,
        portfolioIds: [portfolioId, second],
        items: [
          ...items,
          {
            id: randomUUID(),
            portfolioId,
            type: 'cashGap',
            date,
            section: 'risks',
            importance: 'critical',
          },
        ],
      },
    },
  });
  const ref = {
    userId,
    intervalId,
    channel: 'center',
    portfolioId: null,
    key: JSON.stringify(['digest', userId, 'daily', date, 'center', null]),
  } as const;
  await db.$transaction(async (tx) => {
    await publishCenterDigest(tx, { ...ref, channel: 'push' });
    expect(await tx.notification.count({ where: { userId } })).toBe(0);
    await publishCenterDigest(tx, ref);
    await publishCenterDigest(tx, ref);
  });
  const rows = await db.notification.findMany({ where: { userId }, include: { events: true } });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.signal).toEqual({ intervalId });
  expect(rows[0]?.events).toMatchObject([{ externalManaged: true }]);
  const read = () => visibleCards(db, userId, now, { id: rows[0]!.id });
  const [card] = await read();
  expect(card?.importance).toBe('critical');
  expect(card?.message).toContain('40,05 RUB');
  expect(card?.message).toContain('10,02 USD');
  expect(card?.message).toContain('Кассовый разрыв');
  expect(card).not.toHaveProperty('signal');
  await db.membership.deleteMany({ where: { userId, portfolioId } });
  const [reduced] = await read();
  expect(reduced?.message).not.toContain('RUB');
  expect(reduced?.message).not.toContain('Кассовый разрыв');
  expect(summary([reduced!]).version).not.toBe(summary([card!]).version);
  expect(reduced?.importance).toBe('normal');
  await db.notificationSettings.update({
    where: { userId },
    data: { schedule: { vacation: { until: new Date(+now + day).toISOString(), allowedTypes: [] } } },
  });
  expect(await read()).toEqual([]);
  expect(await visibleCards(db, userId, new Date(+now + day))).toHaveLength(1);
  await db.membership.deleteMany({ where: { userId, portfolioId: second } });
  expect(await visibleCards(db, userId, new Date(+now + day))).toEqual([]);
});

test('Группа сохраняет важность, границу 15 минут, команды и состав снимка при новом действии', async () => {
  const { db, userId, ownerId, portfolioId } = await fixture();
  async function add(seconds: number, importance = 'normal', action = 'operation.create') {
    const audit = await db.auditEvent.create({
      data: {
        category: 'exchange',
        actorId: ownerId,
        action,
        portfolioIds: [portfolioId],
        metadata: { count: 17 },
      },
    });
    return db.notification.create({
      data: {
        userId,
        portfolioId,
        type: 'operationCreated',
        importance,
        status: 'informational',
        sourceVersion: 1,
        cardKey: ['activity', audit.id, 'operationCreated', portfolioId].join(':'),
        updatedAt: new Date(+now - 1800000 + seconds * 1000),
      },
    });
  }
  const first = await add(0, 'critical');
  await add(899, 'important');
  await add(900);
  await add(910, 'normal', 'operations.import');
  const list = async (cursor?: string) =>
    notificationPageSchema.parse(await page(db, userId, 'UTC', { limit: '1', cursor }, now));
  const top = await list();
  expect(top.total).toBe(3);
  expect(top.items[0]?.message).toContain('Операций: 17');
  expect(summary(await visibleCards(db, userId, now))).toMatchObject({ unread: 3, critical: 1 });
  const extra = await add(400);
  const middle = await list(top.nextCursor!);
  const bottom = await list(middle.nextCursor!);
  expect(bottom.nextCursor).toBeNull();
  const group = bottom.items[0]!;
  expect(group).toMatchObject({ id: first.id, importance: 'critical' });
  expect(group.message).toContain('Действий: 2');
  expect(group.message).toContain('Важные: 1');
  expect(group.message).toContain('Критические: 1');
  const save = (version: number) =>
    db.$transaction((tx) =>
      command(
        tx,
        userId,
        'UTC',
        { command: 'save', requestId: randomUUID(), targets: { items: [{ id: first.id, version }] } },
        now,
      ),
    );
  await expect(save(group.version)).rejects.toMatchObject({ status: 409 });
  const result = await db.$transaction((tx) =>
    command(
      tx,
      userId,
      'UTC',
      { command: 'read', requestId: randomUUID(), targets: { filter: {}, snapshot: top.snapshot } },
      now,
    ),
  );
  expect(result).toMatchObject({ changed: 3, skipped: 0, summary: { unread: 1 } });
  expect(await db.notification.findMany({ where: { userId, readAt: null }, select: { id: true } })).toEqual([
    { id: extra.id },
  ]);
  const [detail] = await visibleCards(db, userId, now, { id: first.id });
  expect(detail?.message).toContain('Действий: 3');
  expect(await save(detail!.version)).toMatchObject({ changed: 1, skipped: 0 });
  expect(await db.notification.count({ where: { userId, saved: true } })).toBe(3);
});

test('Очистка интервалов использует scheduledAt и срок истории пользователя', async () => {
  const { db, userId } = await fixture();
  await db.notificationSettings.update({ where: { userId }, data: { historyDays: 365 } });
  for (const days of [365, 364, 31]) {
    const scheduledAt = new Date(+now - days * day);
    const date = scheduledAt.toISOString().slice(0, 10);
    await db.notificationDigestInterval.create({
      data: { userId, frequency: 'daily', date, from: date, scheduledAt, nextAt: now, snapshot: {} },
    });
  }
  await maintainNotifications(db, now);
  expect(await db.notificationDigestInterval.count({ where: { userId } })).toBe(2);
  await db.notificationSettings.update({ where: { userId }, data: { historyDays: 30 } });
  await maintainNotifications(db, now);
  expect(await db.notificationDigestInterval.count({ where: { userId } })).toBe(0);
});
