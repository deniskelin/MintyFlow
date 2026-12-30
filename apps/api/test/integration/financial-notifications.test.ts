import { visibleCards } from '../../src/notification-cards.js';
import { SeriesPlan } from '../../src/series/index.js';
import { expect, test } from 'vitest';
import { Database } from '../../src/database.js';
import { recalculateFinancialNotifications } from '../../src/financial-notifications.js';
import { lock } from '../../src/portfolio-access.js';
import { writePortfolio } from '../../src/portfolio-write.js';
import type { Prisma } from '../../src/generated/prisma/client.js';

const rulesFor = () => ({
  daysBefore: 2,
  daysAhead: 7,
  dueTime: '09:00',
  onlyAssigned: false,
  enabled: { upcoming: true, dueToday: true, overdue: true, assigned: true, credit: true, cashGap: true },
});
const opening = '2026-12-01';
const due = '2026-12-14';

async function fixture(db: Database) {
  const owner = await db.user.create({ data: { timezone: 'Europe/Moscow' } });
  const viewer = await db.user.create({ data: { timezone: 'UTC' } });
  const { id: portfolioId } = await db.portfolio.create({
    data: {
      name: 'Уведомления',
      color: '#123456',
      ownerId: owner.id,
      members: { create: { userId: viewer.id, role: 'VIEWER' } },
    },
  });
  const where = { portfolioId, userId: owner.id };
  const write = (mutate: (tx: Prisma.TransactionClient) => Promise<unknown>, preview = false) =>
    writePortfolio({
      db,
      actorId: owner.id,
      preview,
      mutate: async (tx, scope) => {
        await lock(tx, portfolioId);
        scope.declareNoAudit();
        await mutate(tx);
      },
    });
  const run = (day: number, sourceVersion?: number) =>
    db.$transaction((tx) =>
      recalculateFinancialNotifications(tx, {
        portfolioId,
        rulesFor,
        now: new Date('2026-12-' + day + 'T06:00:00Z'),
        ...(sourceVersion === undefined ? {} : { sourceVersion }),
      }),
    );
  const cleanup = async () => {
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } });
    await db.$disconnect();
  };
  return { where, write, run, cleanup, viewer };
}

test('задание и план атомарны, повтор не меняет план, стадии и частичная оплата сохраняют одну карточку', async () => {
  const db = new Database();
  const { where, write, run, cleanup, viewer } = await fixture(db);
  const { portfolioId, userId } = where;
  try {
    const account = await db.account.create({
      data: { name: 'Карта', opening, balance: 900000n, type: { create: { portfolioId, base: 'DEBIT' } } },
    });
    const accountId = account.id;
    const data = {
      portfolioId,
      accountId,
      kind: 'EXPENSE' as const,
      name: 'Оплата',
      comment: '',
      planned: due,
      due,
      amount: 600000n,
      payerId: userId,
    };
    const create = (tx: Prisma.TransactionClient) => tx.operation.create({ data });
    await write(create, true);
    expect(await db.notificationJob.count({ where: { portfolioId } })).toBe(0);
    await write(create);
    const operation = await db.operation.findFirstOrThrow({ where: { portfolioId } });
    const operationId = operation.id;
    const card = () => db.notification.findFirstOrThrow({ where: { ...where, operationId } });
    await write((tx) => tx.operation.update({ where: { id: operationId }, data: { comment: 'Обновление' } }));
    expect(await run(12, 1)).toBe(false);
    const before = await db.operation.findUnique({ where: { id: operationId } });
    expect((await Promise.all([run(12, 2), run(12, 2)])).sort()).toEqual([false, true]);
    await run(12);
    await run(12);
    expect(await db.operation.findUnique({ where: { id: operationId } })).toEqual(before);
    const first = await card();
    expect(first).toMatchObject({
      version: 1,
      sourceVersion: 2,
      assigned: true,
      type: 'upcoming',
      remaining: 600000n,
    });
    expect(await db.notificationEvent.count({ where: { notificationId: first.id } })).toBe(1);
    await run(14);
    expect(await card()).toMatchObject({ id: first.id, type: 'dueToday', importance: 'important' });
    expect(await db.notification.findFirst({ where: { operationId, userId: viewer.id } })).toMatchObject({
      assigned: false,
      type: 'upcoming',
    });
    await run(15);
    expect(await card()).toMatchObject({ id: first.id, type: 'overdue', importance: 'critical' });
    const readAt = new Date('2026-12-15T06:00Z');
    await db.notification.update({
      where: { id: first.id },
      data: { saved: true, readAt, placement: 'snoozed', snoozedUntil: new Date('2026-12-16T12:00Z') },
    });
    const pay = (amount: bigint) =>
      write((tx) => tx.payment.create({ data: { operationId, accountId, date: '2026-12-15', amount } }));
    await pay(200000n);
    await run(15);
    expect(await card()).toMatchObject({ remaining: 400000n, readAt, placement: 'snoozed' });
    await pay(400000n);
    await run(15);
    expect(await card()).toMatchObject({
      remaining: 0n,
      id: first.id,
      status: 'completed',
      placement: 'archive',
      saved: true,
      snoozedUntil: null,
    });
    expect(await db.notification.count({ where: { ...where, operationId } })).toBe(1);
    await write((tx) =>
      tx.membership.delete({ where: { portfolioId_userId: { portfolioId, userId: viewer.id } } }),
    );
    await run(16);
    expect(await db.notification.count({ where: { portfolioId, userId: viewer.id } })).toBe(0);
  } finally {
    await cleanup();
  }
});

test('сдвиг разрыва сохраняет эпизод, после восстановления начинается новый', async () => {
  const db = new Database();
  const { where, write, run, cleanup } = await fixture(db);
  const { portfolioId } = where;
  try {
    const account = await db.account.create({
      data: {
        name: 'Карта',
        opening,
        balance: 100n,
        type: {
          create: {
            portfolioId,
            base: 'DEBIT',
            rules: { create: { since: opening, free: true, net: true, savings: false } },
          },
        },
      },
    });
    await write((tx) =>
      tx.operation.create({
        data: {
          portfolioId,
          kind: 'EXPENSE',
          accountId: account.id,
          name: 'Расход',
          comment: '',
          planned: due,
          due,
          amount: 200n,
        },
      }),
    );
    const gap = () => db.notification.findFirstOrThrow({ where: { ...where, type: 'cashGap', status: 'active' } });
    await run(12);
    const first = await gap();
    expect(first).toMatchObject({ date: due, remaining: 100n });
    await write((tx) =>
      tx.operation.updateMany({ where: { portfolioId }, data: { due: '2026-12-15', amount: 300n } }),
    );
    await run(12);
    expect(await gap()).toMatchObject({ id: first.id, date: '2026-12-15', remaining: 200n });
    const balance = (balance: bigint) =>
      write((tx) => tx.account.update({ where: { id: account.id }, data: { balance } }));
    await balance(300n);
    await run(12);
    expect(await db.notification.findUnique({ where: { id: first.id } })).toMatchObject({ status: 'completed' });
    await balance(100n);
    await run(12);
    expect((await gap()).id).not.toBe(first.id);
  } finally {
    await cleanup();
  }
});

test('причины одного кредитного отчёта завершаются независимо', async () => {
  const db = new Database();
  const { where, write, run, cleanup } = await fixture(db);
  const { portfolioId } = where;
  try {
    const credit = {
      start: opening,
      planning: 'ONLY',
      mode: 'MANUAL',
      manual: [{ due, amount: '10000', minimum: '1000' }],
      reminders: [2],
      graceDays: [2, 1],
      alerts: ['PAYMENT', 'GRACE'],
    };
    await write((tx) =>
      tx.account.create({
        data: {
          name: 'Кредит',
          opening,
          balance: -10000n,
          limit: 50000n,
          credit,
          type: { create: { portfolioId, base: 'CREDIT' } },
        },
      }),
    );
    const cards = () =>
      db.notification.findMany({ where: { ...where, type: 'credit' }, orderBy: { reason: 'asc' } });
    await run(12);
    const first = await cards();
    expect(first).toMatchObject([
      { reason: 'GRACE', status: 'active' },
      { reason: 'PAYMENT', status: 'active' },
    ]);
    await run(13);
    expect(await cards()).toMatchObject([
      { id: first[0]!.id, status: 'active' },
      { id: first[1]!.id, status: 'completed' },
    ]);
  } finally {
    await cleanup();
  }
});

test('два вхождения серии независимы, сбой пересчёта оставляет задание для повтора', async () => {
  const db = new Database();
  const { where, write, run, cleanup } = await fixture(db);
  const { portfolioId, userId } = where;
  try {
    await write((tx) =>
      SeriesPlan.create(
        tx,
        portfolioId,
        {
          name: 'Серия',
          kind: 'EXPENSE',
          amount: '5000',
          schedule: { unit: 'DATES', start: due, dates: [due, '2026-12-15'] },
        },
        userId,
      ),
    );
    await expect(
      db.$transaction(async (tx) => {
        await recalculateFinancialNotifications(tx, {
          portfolioId,
          rulesFor,
          sourceVersion: 1,
          now: new Date('2026-12-14T06:00Z'),
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await db.notification.count({ where: { portfolioId } })).toBe(0);
    expect(await run(14, 1)).toBe(true);
    const cards = await db.notification.findMany({
      where: { ...where, operationId: { not: null } },
      orderBy: { date: 'asc' },
    });
    expect(cards).toMatchObject([
      { date: due, type: 'dueToday' },
      { date: '2026-12-15', type: 'upcoming' },
    ]);
    expect(cards[0]!.cardKey).not.toBe(cards[1]!.cardKey);
  } finally {
    await cleanup();
  }
});

test('17. Пороги, перерасход, каналы, повтор и отзыв доступа', async () => {
  const db = new Database();
  const { where, cleanup, viewer } = await fixture(db);
  const { portfolioId } = where;
  const userId = viewer.id;
  const recipient = { portfolioId, userId };
  try {
    const { id: categoryId } = await db.category.create({ data: { portfolioId, name: 'Еда', normalized: 'еда' } });
    const { id: accountId } = await db.account.create({
      data: { name: 'Карта', opening, balance: 20000n, type: { create: { portfolioId, base: 'DEBIT' } } },
    });
    await db.budgetEnvelope.createMany({
      data: ['2026-12', '2027-01'].map((month) => ({ portfolioId, categoryId, month, amount: 10000n })),
    });
    const { id: operationId } = await db.operation.create({
      data: {
        portfolioId,
        accountId,
        categoryId,
        name: 'Покупка',
        comment: '',
        due,
        planned: due,
        amount: 10500n,
        kind: 'EXPENSE',
      },
    });
    const { id } = await db.payment.create({ data: { operationId, accountId, amount: 7000n, date: due } });
    const preferences = [
      { scope: { channel: 'telegram' }, values: { enabled: true } },
      ...['center', 'telegram'].flatMap((channel) =>
        ['budgetThreshold', 'budgetExceeded', 'envelopeEmpty'].map((type) => ({
          scope: { type, channel },
          values: { mode: 'immediate' },
        })),
      ),
    ];
    await db.notificationSettings.create({ data: { userId, preferences } });
    const deliveries: string[] = [];
    const now = new Date('2026-12-15T12:00:00Z');
    const run = (date = now, fail = false) =>
      db.$transaction((tx) =>
        recalculateFinancialNotifications(tx, {
          portfolioId,
          rulesFor,
          now: date,
          transport: {
            channels: () => Promise.resolve({ telegram: { connected: true, available: true } }),
            reconcile: (_, input) => {
              if (fail) throw new Error('rollback');
              for (const e of input.events) if (e.notify) deliveries.push(e.type);
              return Promise.resolve();
            },
          },
        }),
      );
    const cards = (date = now) =>
      db.$transaction((tx) => visibleCards(tx, userId, date, { type: { startsWith: 'budget' } }));
    await run();
    expect(await cards()).toHaveLength(0);
    await db.payment.update({ where: { id }, data: { amount: 10500n } });
    await expect(run(now, true)).rejects.toThrow('rollback');
    await run();
    await run();
    expect(deliveries).toEqual(['budgetExceeded']);
    const december = await cards();
    expect(december).toMatchObject([
      {
        type: 'budgetExceeded',
        version: 1,
        signal: { currency: 'RUB', threshold: 100, overspent: '500', target: { categoryId, month: '2026-12' } },
      },
    ]);
    await db.payment.update({ where: { id }, data: { amount: 10000n } });
    await run();
    expect(deliveries).toHaveLength(1);
    await db.payment.update({ where: { id }, data: { amount: 7000n } });
    await run();
    await db.payment.update({ where: { id }, data: { amount: 10500n } });
    await run();
    await db.payment.update({ where: { id }, data: { date: '2027-01-01' } });
    const january = new Date('2027-01-01T12:00:00Z');
    await run(january);
    await run(january);
    expect(deliveries).toEqual(['budgetExceeded', 'budgetExceeded', 'budgetExceeded']);
    const current = (await cards(january)).filter((card) => card.status === 'active');
    expect(current).toMatchObject([
      {
        type: 'budgetExceeded',
        version: 1,
        signal: { currency: 'RUB', threshold: 100, overspent: '500', target: { categoryId, month: '2027-01' } },
      },
    ]);
    expect(current[0]!.id).not.toBe(december[0]!.id);
    expect(await db.notificationSignalState.count({ where: recipient })).toBe(2);
    await db.membership.deleteMany({ where: recipient });
    expect(await cards(january)).toHaveLength(0);
    await run(new Date('2027-01-02T12:00:00Z'));
    expect(await db.notificationSignalState.count({ where: recipient })).toBe(0);
  } finally {
    await cleanup();
  }
});
