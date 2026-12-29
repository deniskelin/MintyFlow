import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { expect, test, vi } from 'vitest';
import { Database } from '../../src/database.js';
import { FinancialNotificationScheduler } from '../../src/financial-notification-scheduler.js';
import { notificationSettings } from '../../src/notification-settings.js';
import { lock } from '../../src/portfolio-access.js';
import { writePortfolio } from '../../src/portfolio-write.js';

test('очередь, подписки и календарь меняют одну карточку в часовом поясе получателя', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: { timezone: 'UTC' } });
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: userId, name: 'План', color: '#123456' },
  });
  const scheduler = new FinancialNotificationScheduler(db);
  const run = (at: string) => scheduler.runBatch(new Date(at), [portfolioId]);
  const where = { portfolioId, userId, operationId: { not: null } };
  const cards = () => db.notification.findMany({ where });
  const job = () => db.notificationJob.findUniqueOrThrow({ where: { portfolioId } });
  const due = '2030-12-14';
  try {
    await writePortfolio({
      db,
      actorId: userId,
      mutate: async (tx, scope) => {
        await lock(tx, portfolioId);
        scope.declareNoAudit();
        await tx.operation.create({
          data: { portfolioId, kind: 'EXPENSE', name: 'Платёж', comment: '', planned: due, due, amount: 100n },
        });
      },
    });
    const now = '2030-12-11T08:00Z';
    await run(now);
    expect(await job()).toMatchObject({ pending: false, sourceVersion: 1 });
    expect(await cards()).toEqual([]);
    await db.$transaction((tx) =>
      notificationSettings(tx, userId, portfolioId, {
        version: 0,
        changes: [
          { scope: { portfolioId, type: 'upcoming', channel: 'center' }, values: { daysBefore: 5 } },
          { scope: { type: 'dueToday' }, values: { onlyAssigned: true } },
          { scope: { type: 'overdue' }, values: { onlyAssigned: true } },
        ],
      }),
    );
    expect(await job()).toMatchObject({ pending: true, sourceVersion: 2 });
    await Promise.all([run(now), new FinancialNotificationScheduler(db).runBatch(new Date(now), [portfolioId])]);
    expect(await cards()).toMatchObject([{ type: 'upcoming', version: 1, sourceVersion: 2 }]);
    const id = (await cards())[0]!.id;
    await run('2030-12-14T10:00Z');
    expect(await cards()).toMatchObject([{ id, type: 'upcoming' }]);
    await db.$transaction((tx) =>
      notificationSettings(tx, userId, undefined, {
        version: 1,
        changes: [{ scope: { type: 'dueToday' }, values: { onlyAssigned: false, dueTime: '12:00' } }],
      }),
    );
    await run('2030-12-14T10:01Z');
    expect(await job()).toMatchObject({ pending: false, sourceVersion: 3 });
    expect(await cards()).toMatchObject([{ id, type: 'upcoming' }]);
    await db.user.update({ where: { id: userId }, data: { timezone: 'Europe/Moscow' } });
    await run('2030-12-14T10:06Z');
    expect(await cards()).toMatchObject([{ id, type: 'dueToday', sourceVersion: 3 }]);
    await run('2030-12-14T21:00Z');
    expect(await cards()).toMatchObject([{ id, status: 'stale' }]);
    await db.$transaction((tx) =>
      notificationSettings(tx, userId, portfolioId, {
        version: 2,
        changes: [{ scope: { portfolioId, type: 'overdue' }, values: { onlyAssigned: false } }],
      }),
    );
    await run('2030-12-14T21:01Z');
    await run('2030-12-14T21:10Z');
    expect(await cards()).toMatchObject([{ id, status: 'active', type: 'overdue', sourceVersion: 4 }]);
    expect(await db.notificationEvent.count({ where: { notificationId: id, expiresAt: null } })).toBe(1);
  } finally {
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});

test('ограниченная очередь пропускает занятый портфель и не вытесняет первичное заполнение', async () => {
  const db = new Database();
  const { id: ownerId } = await db.user.create({ data: {} });
  const ids = Array.from({ length: 19 }, () => randomUUID()).sort();
  const scheduler = new FinancialNotificationScheduler(db);
  const now = new Date('2030-12-14T10:00Z');
  try {
    await db.portfolio.createMany({ data: ids.map((id) => ({ id, ownerId, name: 'План', color: '#123456' })) });
    await db.notificationJob.createMany({ data: ids.slice(0, -1).map((portfolioId) => ({ portfolioId })) });
    const pending = () => db.notificationJob.count({ where: { portfolioId: { in: ids }, pending: true } });
    await db.$transaction(async (tx) => {
      await lock(tx, ids[0]!);
      await scheduler.runBatch(now, ids);
      expect(await pending()).toBe(2);
      expect(await db.notificationJob.findUnique({ where: { portfolioId: ids.at(-1)! } })).toMatchObject({
        pending: false,
        calculatedAt: now,
      });
    });
    await scheduler.runBatch(now, ids);
    expect(await pending()).toBe(1);
    await scheduler.runBatch(now, ids);
    expect(await pending()).toBe(0);
    await scheduler.onModuleDestroy();
    await db.notificationJob.updateMany({ where: { portfolioId: { in: ids } }, data: { pending: true } });
    await scheduler.runBatch(now, ids);
    expect(await pending()).toBe(ids.length);
  } finally {
    await db.portfolio.deleteMany({ where: { ownerId } });
    await db.user.delete({ where: { id: ownerId } });
    await db.$disconnect();
  }
});

test('сбой одного портфеля не раскрывает данные и допускает повтор после перезапуска', async () => {
  const db = new Database();
  const bad = await db.user.create({ data: { timezone: 'invalid-private-zone' } });
  const good = await db.user.create({ data: { timezone: 'UTC' } });
  const ids = [randomUUID(), randomUUID()].sort();
  const now = new Date('2030-12-14T10:00Z');
  const log = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  try {
    await db.portfolio.createMany({
      data: [bad, good].map(({ id }, i) => ({ id: ids[i]!, ownerId: id, name: 'План', color: '#123456' })),
    });
    await db.notificationJob.createMany({ data: ids.map((portfolioId) => ({ portfolioId })) });
    const jobs = () =>
      db.notificationJob.findMany({ where: { portfolioId: { in: ids } }, orderBy: { portfolioId: 'asc' } });
    await new FinancialNotificationScheduler(db).runBatch(now, ids);
    expect(await jobs()).toMatchObject([{ pending: true }, { pending: false }]);
    expect(log.mock.calls).toEqual([['Не удалось пересчитать финансовые уведомления. Задание будет повторено.']]);
    await db.user.update({ where: { id: bad.id }, data: { timezone: 'UTC' } });
    await new FinancialNotificationScheduler(db).runBatch(now, ids);
    expect(await jobs()).toMatchObject([{ pending: false }, { pending: false }]);
  } finally {
    log.mockRestore();
    await db.portfolio.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: [bad.id, good.id] } } });
    await db.$disconnect();
  }
});

test('остановка ждёт текущую пачку и не запускает следующую', async () => {
  const db = new Database();
  const scheduler = new FinancialNotificationScheduler(db);
  vi.useFakeTimers();
  try {
    let finish!: () => void;
    const batch = vi.spyOn(scheduler, 'runBatch').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    scheduler.onModuleInit();
    await vi.advanceTimersByTimeAsync(60000);
    expect(batch).toHaveBeenCalledTimes(1);
    const stopped = vi.fn();
    const shutdown = scheduler.onModuleDestroy().then(stopped);
    await vi.advanceTimersByTimeAsync(1);
    expect(stopped).not.toHaveBeenCalled();
    finish();
    await shutdown;
    await vi.advanceTimersByTimeAsync(60000);
    expect(batch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    await db.$disconnect();
  }
});
