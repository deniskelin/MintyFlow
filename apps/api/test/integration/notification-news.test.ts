import { publishNews } from '../../src/notification-news-store.js';
import { visibleCards } from '../../src/notification-cards.js';
import * as news from '../../src/notification-news.js';
import { expect, test, vi } from 'vitest';
import { Database } from '../../src/database.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { NotificationNewsService } from '../../src/notification-news-service.js';
import { newsContent, type NewsAnnouncement } from '../../src/notification-news.js';

const now = new Date('2030-01-02T00:00:00Z');
const topics = ['features', 'changes', 'maintenance', 'recommendations'] as const;
const catalog: NewsAnnouncement[] = topics.map((topic) => ({
  id: 'release-' + topic,
  topic,
  publishedAt: now.toISOString(),
  title: 'Описание выпуска',
  description: 'В настройках появился выбор темы.',
}));
const off = { features: false, changes: false, maintenance: false, recommendations: false };

test('новости адресованы только подписчику темы, повтор и очистка не создают новую карточку', async () => {
  const db = new Database();
  const users = await db.user.createManyAndReturn({ data: topics.map(() => ({})) });
  const ids = users.map(({ id }) => id);
  const publish = (id: string) => db.$transaction((tx) => publishNews(tx, id, now, catalog));
  try {
    for (const [i, topic] of topics.entries()) {
      const userId = ids[i]!;
      const schedule = { subscriptions: { ...off, [topic]: true } };
      await db.notificationSettings.create({ data: { userId, schedule, updatedAt: now } });
      expect(await db.$transaction((tx) => publishNews(tx, userId, now))).toBe(0);
      expect(await Promise.all([publish(userId), publish(userId)])).toEqual(expect.arrayContaining([0, 1]));
      const cards = await db.notification.findMany({
        where: { userId },
        include: { events: true, deliveries: true },
      });
      expect(cards).toMatchObject([
        {
          type: 'news',
          portfolioId: null,
          status: 'informational',
          importance: 'info',
          signal: { id: catalog[i]!.id, topic },
          deliveries: [],
          events: [{ externalManaged: true, type: 'news', occurredAt: now }],
        },
      ]);
      const card = cards[0]!;
      const original = newsContent;
      const lookup = vi
        .spyOn(news, 'newsContent')
        .mockImplementation((signal, current) => original(signal, current, catalog));
      try {
        const list = () => db.$transaction((tx) => visibleCards(tx, userId, now));
        expect(await list()).toMatchObject([
          { id: card.id, title: catalog[i]!.title, message: catalog[i]!.description, actions: [] },
        ]);
        await db.notificationSettings.update({ where: { userId }, data: { schedule: { subscriptions: off } } });
        expect(await list()).toEqual([]);
        await db.notificationSettings.update({ where: { userId }, data: { schedule, updatedAt: now } });
      } finally {
        lookup.mockRestore();
      }
      expect(newsContent(card.signal, schedule, catalog)).toMatchObject({
        title: catalog[i]!.title,
        message: catalog[i]!.description,
      });
      expect(newsContent(card.signal, schedule, [])).toBeNull();
      expect(newsContent(card.signal, { subscriptions: off }, catalog)).toBeNull();
      await db.notification.delete({ where: { id: card.id } });
      expect(await publish(userId)).toBe(0);
    }
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});

test('отпуск, отписка, профиль, срок выпуска, блокировка и откат транзакции', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: {} });
  const subscriptions = { ...off, maintenance: true };
  const publish = (at = now) => db.$transaction((tx) => publishNews(tx, userId, at, catalog));
  try {
    expect(await publish()).toBe(0);
    await db.notificationSettings.create({ data: { userId, schedule: { profile: 'minimal' }, updatedAt: now } });
    expect(await publish()).toBe(0);
    const save = (schedule: Prisma.InputJsonObject, updatedAt = now) =>
      db.notificationSettings.update({ where: { userId }, data: { schedule, updatedAt } });
    await save({ subscriptions }, new Date(now.getTime() + 1));
    expect(await publish(new Date(now.getTime() + 2))).toBe(0);
    const vacation = { until: '2030-01-03T00:00:00Z', allowedTypes: ['overdue'] };
    await save({ subscriptions, vacation });
    expect(await publish()).toBe(0);
    expect(await publish(new Date(vacation.until))).toBe(0);
    await save({ subscriptions: off });
    expect(await publish()).toBe(0);
    await save({ subscriptions, vacation: { ...vacation, until: now.toISOString() } });
    expect(await publish(new Date(now.getTime() - 1))).toBe(0);
    await db.user.update({ where: { id: userId }, data: { status: 'BLOCKED' } });
    expect(await publish()).toBe(0);
    await db.user.update({ where: { id: userId }, data: { status: 'ACTIVE' } });
    await expect(
      db.$transaction(async (tx) => {
        await publishNews(tx, userId, now, catalog);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await publish()).toBe(1);
    expect(await db.notification.count({ where: { userId } })).toBe(1);
  } finally {
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});

test('обход подписчиков работает без сводок и учитывает отключение центра', async () => {
  const db = new Database();
  const service = new NotificationNewsService(db);
  // Параллельное обслуживание истории удаляет карточки старше срока хранения.
  const at = new Date();
  const item = { ...catalog[0]!, publishedAt: at.toISOString() };
  const users = await db.user.createManyAndReturn({ data: Array.from({ length: 33 }, () => ({})) });
  const ids = users.map(({ id }) => id);
  const where = { userId: { in: ids } };
  try {
    await db.notificationSettings.createMany({
      data: ids.map((userId, index) => ({
        userId,
        updatedAt: at,
        schedule: { subscriptions: { ...off, features: true } },
        preferences: index ? [] : [{ scope: { channel: 'center' }, values: { enabled: false } }],
      })),
    });
    await service.publish(item, at, ids);
    expect(await db.notification.count({ where })).toBe(32);
    expect(await db.notification.count({ where: { userId: ids[0]! } })).toBe(0);
  } finally {
    await service.onModuleDestroy();
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
