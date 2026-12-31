import { expect, test } from 'vitest';
import { Database } from '../../src/database.js';
import { NotificationDigestScheduler } from '../../src/notification-digest-scheduler.js';
import {
  collectDigests,
  readDigest,
  readDigestForDelivery,
  readDigestGroups,
  type DigestReference,
} from '../../src/notification-digest-store.js';
import { lock } from '../../src/portfolio-access.js';
import { writePortfolio } from '../../src/portfolio-write.js';

const now = new Date('2030-02-28T06:00:00Z');
const rule = {
  frequency: 'monthly',
  day: 31,
  time: '09:00',
  channels: ['center', 'push', 'email'],
  portfolioIds: [],
  sections: ['today'],
  splitByPortfolio: false,
};
const updatedAt = new Date('2030-02-01T00:00Z');

test('18 · один февральский выпуск, отзыв доступа до сборки и между постановкой и отправкой', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: { timezone: 'Europe/Moscow' } });
  const { id: ownerId } = await db.user.create({ data: {} });
  const refs: DigestReference[] = [];
  const scheduler = () =>
    new NotificationDigestScheduler(db, (_tx, ref) => {
      refs.push(ref);
      return Promise.resolve();
    });
  const create = async (amount: bigint) => {
    const { id: portfolioId } = await db.portfolio.create({
      data: { ownerId, name: 'План', color: '#123456', members: { create: { userId, role: 'VIEWER' } } },
    });
    await writePortfolio({
      db,
      actorId: ownerId,
      mutate: async (tx, scope) => {
        await lock(tx, portfolioId);
        scope.declareNoAudit();
        const due = '2030-02-28';
        await tx.operation.create({
          data: { portfolioId, kind: 'EXPENSE', name: 'План', comment: '', due, planned: due, amount },
        });
      },
    });
    return portfolioId;
  };
  const revoke = (portfolioId: string) => db.membership.deleteMany({ where: { userId, portfolioId } });
  try {
    const first = await create(10n);
    const second = await create(20n);
    await revoke(await create(40n));
    await db.notificationSettings.create({ data: { userId, updatedAt, schedule: { digests: [rule] } } });
    await scheduler().runBatch(new Date(now.getTime() - 1), [userId]);
    expect(refs).toEqual([]);
    await expect(
      db.$transaction((tx) => collectDigests(tx, userId, now, () => Promise.reject(new Error('rollback')))),
    ).rejects.toThrow('rollback');
    expect(await db.notificationDigestInterval.count({ where: { userId } })).toBe(0);
    await Promise.all([scheduler().runBatch(now, [userId]), scheduler().runBatch(now, [userId])]);
    await scheduler().runBatch(now, [userId]);
    expect(refs.map((ref) => ref.channel)).toEqual(rule.channels);
    expect(new Set(refs.map((ref) => ref.intervalId)).size).toBe(1);
    expect(await readDigest(db, refs[0]!)).toMatchObject({
      interval: { date: '2030-02-28', from: '2030-01-31', scheduledAt: now },
      totals: [{ minor: '30' }],
    });
    expect(await readDigest(db, { ...refs[0]!, userId: ownerId })).toBeNull();
    await revoke(first);
    for (const ref of refs) {
      expect(await readDigestForDelivery(db, ref)).toMatchObject({
        items: [{ portfolioId: second }],
        totals: [{ minor: '20' }],
      });
    }
    await db.notificationSettings.update({ where: { userId }, data: { schedule: {} } });
    expect(await readDigestForDelivery(db, refs[1]!)).toBeNull();
    expect(await readDigest(db, refs[0]!)).toMatchObject({ totals: [{ minor: '20' }] });
    await revoke(second);
    expect(await readDigest(db, refs[0]!)).toBeNull();
  } finally {
    await db.portfolio.deleteMany({ where: { ownerId } });
    await db.user.deleteMany({ where: { id: { in: [userId, ownerId] } } });
    await db.$disconnect();
  }
});

test('пропуск пустого выпуска сохраняется, группировка включается явно и выделяет риски импорта', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: { timezone: 'Europe/Moscow' } });
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: userId, name: 'План', color: '#123456' },
  });
  try {
    const change = { id: 'a', portfolioId, actorId: userId, at: now, type: 'edit', importance: 'normal' } as const;
    const risk = { ...change, id: 'b', importance: 'critical', at: new Date(now.getTime() + 899999) } as const;
    const batch = [change, { ...risk, type: 'create', at: new Date(now.getTime() + 1800000) }].map((c) => ({
      ...c,
      importId: 'batch',
    }));
    expect(await readDigestGroups(db, userId, batch)).toHaveLength(2);
    const daily = { ...rule, frequency: 'daily', day: undefined };
    await db.notificationSettings.create({
      data: {
        userId,
        updatedAt,
        schedule: {
          grouping: { enabled: true, windowMinutes: 15 },
          digests: [daily, { ...rule, skipEmpty: false, splitByPortfolio: true }],
        },
      },
    });
    expect(await readDigestGroups(db, userId, batch)).toMatchObject([{ highlights: [batch[1]] }]);
    expect(
      await readDigestGroups(db, userId, [
        change,
        risk,
        { ...change, id: 'c', at: new Date(now.getTime() + 900000) },
      ]),
    ).toMatchObject([{ highlights: [risk] }, { highlights: [] }]);
    const refs: DigestReference[] = [];
    const run = () =>
      db.$transaction((tx) =>
        collectDigests(tx, userId, now, (_tx, ref) => {
          refs.push(ref);
          return Promise.resolve();
        }),
      );
    await Promise.all([run(), run()]);
    expect(await db.notificationDigestInterval.count({ where: { userId } })).toBe(2);
    expect(refs).toHaveLength(3);
    expect(await readDigest(db, refs[0]!)).toMatchObject({ portfolioId, items: [] });
    await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
    expect(await readDigest(db, refs[0]!)).toBeNull();
    expect(await readDigestGroups(db, userId, batch)).toEqual([]);
  } finally {
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
