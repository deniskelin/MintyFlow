import { expect, test } from 'vitest';
import { recalculateFinancialNotifications } from '../../src/financial-notifications.js';
import { financialRules } from '../../src/financial-notification-rules.js';
import { visibleCards } from '../../src/notification-cards.js';
import { Database } from '../../src/database.js';
import { loadPlanSignals } from '../../src/plan-signals-data.js';
import { evaluatePlanSignals } from '../../src/plan-signals.js';
import { lock, writable } from '../../src/portfolio-access.js';
import { SeriesPlan } from '../../src/series/index.js';

test('права, локальный день, нехватка средств и точная сумма из журнала изменений', async () => {
  const db = new Database();
  const owner = await db.user.create({ data: {} });
  const viewer = await db.user.create({ data: {} });
  const { id: portfolioId } = await db.portfolio.create({
    data: { name: 'План', color: '#123456', ownerId: owner.id },
  });
  const run = (userId: string, cursor?: string) =>
    db.$transaction(async (tx) => {
      await lock(tx, portfolioId);
      return loadPlanSignals(tx, {
        portfolioId,
        userId,
        version: 1,
        timezone: 'Europe/Moscow',
        now: new Date('2026-12-12T22:00:00Z'),
        ...(cursor ? { cursor } : {}),
      });
    });
  try {
    expect(await run(viewer.id)).toBeNull();
    await db.membership.create({ data: { portfolioId, userId: viewer.id, role: 'VIEWER' } });
    const account = await db.account.create({
      data: {
        name: 'Счёт',
        opening: '2026-12-01',
        balance: 100n,
        type: { create: { portfolioId, base: 'DEBIT' } },
      },
    });
    const due = '2026-12-14';
    const operation = await db.operation.create({
      data: {
        portfolioId,
        accountId: account.id,
        kind: 'EXPENSE',
        name: 'План',
        comment: 'Личная заметка',
        amount: 9007199254740993n,
        planned: due,
        due,
      },
    });
    const first = (await run(viewer.id))!;
    expect(first.day).toBe('2026-12-13');
    expect(first.items[0]?.shortfall).toBe(9007199254740893n);
    expect(first.items[0]).not.toHaveProperty('comment');
    const state = evaluatePlanSignals(first, {}).state;
    await db.$transaction(async (tx) => {
      await writable(tx, portfolioId, owner.id);
      await tx.operation.update({ where: { id: operation.id }, data: { amount: 200n, due: '2026-12-15' } });
    });
    const data = (await run(viewer.id, state.cursor))!;
    const rules = { amountChanged: {}, dueChanged: {}, paymentShortfall: {} };
    const next = evaluatePlanSignals(data, rules, state);
    expect(next.events).toHaveLength(2);
    expect(next.events.find((e) => e.type === 'amountChanged')?.previousAmount).toBe(9007199254740993n);
    expect(next.events.find((e) => e.type === 'dueChanged')?.previousDate).toBe(due);
    expect(next.current[0]?.remaining).toBe(100n);
    expect(evaluatePlanSignals((await run(owner.id, state.cursor))!, rules, state).events).toEqual([]);
    expect((await run(viewer.id, next.state.cursor))?.changes).toEqual([]);
    await db.$transaction(async (tx) => {
      await writable(tx, portfolioId, owner.id);
      await SeriesPlan.create(
        tx,
        portfolioId,
        {
          name: 'Поступление',
          kind: 'INCOME',
          amount: '100',
          schedule: { unit: 'DATES', start: '2026-12-12', dates: ['2026-12-12', '2026-12-13'], weekend: 'NEXT' },
        },
        owner.id,
      );
      await SeriesPlan.actualize(tx, portfolioId);
    });
    const series = evaluatePlanSignals((await run(viewer.id))!, { weekendShift: {}, seriesEnding: {} });
    expect(series.current.filter((s) => s.type === 'seriesEnding')).toHaveLength(1);
    const shifted = series.current.filter((s) => s.type === 'weekendShift');
    expect(new Set(shifted.map((s) => s.cardKey)).size).toBe(2);
    expect(shifted.map((s) => s.date)).toEqual([due, due]);
    const opening = '2026-12-01';
    const foreign = await db.account.create({
      data: {
        name: 'Валюта',
        currency: 'USD',
        balance: 9000n,
        opening,
        typeId: account.typeId,
      },
    });
    const income = await db.operation.create({
      data: {
        portfolioId,
        accountId: foreign.id,
        kind: 'INCOME',
        amount: 18000n,
        name: 'Поступление',
        comment: '',
        planned: due,
        due,
      },
    });
    const rate = { micros: '90000000', rateDate: opening };
    await db.account.update({
      where: { id: foreign.id },
      data: {
        fx: {
          version: 1,
          rates: [{ currency: 'USD', date: opening, micros: rate.micros }],
          entries: [
            { id: 'opening', kind: 'OPEN', name: 'Валюта', date: opening, minor: '100', rub: '9000', ...rate },
          ],
          plans: [
            {
              id: income.id,
              kind: 'INCOME',
              name: 'Поступление',
              date: due,
              minor: '200',
              rub: '18000',
              revision: 0,
              ...rate,
            },
          ],
        },
      },
    });
    const fx = evaluatePlanSignals((await run(viewer.id))!, {
      incomeExpected: { currency: 'USD', maxAmount: 200n },
      lowBalance: { currency: 'USD', threshold: 101n },
    });
    expect(fx.current).toMatchObject([
      { type: 'incomeExpected', remaining: 200n },
      { type: 'lowBalance', balance: 100n },
    ]);
    const userId = viewer.id;
    const preferences = [
      { scope: { channel: 'telegram' }, values: { enabled: true } },
      {
        scope: { type: 'incomeExpected', channel: 'telegram' },
        values: {
          mode: 'immediate',
          currency: 'USD',
          reminders: [
            { daysBefore: 1, time: '09:00' },
            { daysBefore: 1, time: '09:30' },
            { daysBefore: 0, time: '09:00' },
          ],
        },
      },
      {
        scope: { type: 'lowBalance', channel: 'center' },
        values: { mode: 'immediate', currency: 'USD', threshold: '101' },
      },
    ];
    await db.notificationSettings.create({ data: { userId, preferences } });
    const sent: string[] = [];
    const recalc = (instant: string) => {
      const now = new Date(instant);
      return db.$transaction((tx) =>
        recalculateFinancialNotifications(tx, {
          portfolioId,
          now,
          rulesFor: (_, timezone, preferences) => financialRules({ portfolioId, now, timezone, preferences }),
          transport: {
            channels: () => Promise.resolve({ telegram: { available: true, connected: true } }),
            reconcile: (_, input) => {
              for (const e of input.events)
                if (e.notify) {
                  expect(e).toMatchObject({ type: 'incomeExpected', remaining: 200n, signal: { currency: 'USD' } });
                  sent.push(e.deliveryKey);
                }
              return Promise.resolve();
            },
          },
        }),
      );
    };
    await recalc('2026-12-13T05:59:00Z');
    expect(sent).toHaveLength(0);
    await recalc('2026-12-13T10:00:00Z');
    await recalc('2026-12-13T11:00:00Z');
    expect(sent).toHaveLength(1);
    await recalc('2026-12-14T10:00:00Z');
    expect(new Set(sent).size).toBe(2);
    const cards = await db.$transaction((tx) => visibleCards(tx, userId, new Date('2026-12-14T10:00:00Z')));
    expect(cards.some((c) => c.type === 'incomeExpected')).toBe(false);
    expect(cards.find((c) => c.type === 'lowBalance')).toMatchObject({
      version: 2,
      signal: { balance: '100', currency: 'USD' },
    });
    await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
    expect(await run(viewer.id)).toBeNull();
  } finally {
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } });
    await db.$disconnect();
  }
});
