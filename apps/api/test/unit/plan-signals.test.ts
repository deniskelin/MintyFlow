import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  evaluatePlanSignals as evaluate,
  matchesPlanFilter,
  planReminder,
  type PlanData,
  type PlanItem,
  type PlanRules,
  type CreditSource,
} from '../../src/plan-signals.js';

const day = '2026-12-12';
const accountId = randomUUID();
const item: PlanItem = {
  id: randomUUID(),
  accountId,
  currency: 'RUB',
  amount: 500n,
  remaining: 300n,
  due: '2026-12-14',
  income: true,
  cancelled: false,
  categoryIds: ['a', 'b'],
  seriesId: randomUUID(),
  last: true,
  shiftedFrom: day,
};
const data: PlanData = {
  portfolioId: randomUUID(),
  day,
  version: 1,
  cursor: '10',
  items: [item],
  balances: [],
  free: [],
  changes: [],
  credits: [],
};
const credit: CreditSource = {
  accountId,
  limit: 1000n,
  debt: 800n,
  minimum: 10n,
  interest: 5n,
  statement: null,
  bill: { due: item.due, remaining: 800n },
  alerts: ['OVERDUE', 'GRACE', 'GRACE', 'UNKNOWN'],
};

test('частичный доход, перенос и завершение серии, задержка и закрытие', () => {
  const rules = { incomeExpected: {}, incomeLate: { delayDays: 1 }, seriesEnding: {}, weekendShift: {} };
  const first = evaluate(data, rules);
  expect(first.current.map((s) => s.type)).toEqual(['seriesEnding', 'incomeExpected', 'weekendShift']);
  expect(first.current[1]?.remaining).toBe(300n);
  expect(first.current[2]?.previousDate).toBe(day);
  expect(evaluate({ ...data, day: '2026-12-15' }, rules).current).toEqual([]);
  const late = evaluate({ ...data, day: '2026-12-16' }, rules, first.state, first.current);
  expect(late.current[0]).toMatchObject({ type: 'incomeLate', cardKey: first.current[1]?.cardKey });
  expect(late.completed).toHaveLength(2);
  expect(
    evaluate({ ...data, day: '2026-12-16', items: [{ ...item, remaining: 0n }] }, rules, late.state, late.current)
      .completed,
  ).toEqual([late.current[0]?.cardKey]);
  const other = evaluate({ ...data, items: [{ ...item, id: randomUUID() }] }, rules);
  expect(other.current[1]?.cardKey).not.toBe(first.current[1]?.cardKey);
});

test('фильтры деления по категориям, исключение счёта и границы сумм в одной валюте', () => {
  expect(matchesPlanFilter({ categoryIds: ['b'], minAmount: 500n, maxAmount: 500n }, item)).toBe(true);
  expect(matchesPlanFilter({ categoryIds: ['c'] }, item)).toBe(false);
  expect(matchesPlanFilter({ excludedAccountIds: [accountId] }, item)).toBe(false);
  expect(matchesPlanFilter({ currency: 'USD' }, item)).toBe(false);
  expect(matchesPlanFilter({ minAmount: 1n }, { ...item, currency: 'USD' })).toBe(false);
  expect(matchesPlanFilter({ currency: 'USD', maxAmount: 499n }, { ...item, currency: 'USD' })).toBe(false);
});

test('совпавшие сроки дают один местный ключ и учитывают интервал повторов', () => {
  const moment = { daysBefore: 2, time: '09:00' };
  const rules = { daysBefore: 5, reminders: [moment, moment, { daysBefore: 5, time: '09:00' }], repeatDays: 3 };
  expect(planReminder(rules, item.due, day, '08:59')).toBeUndefined();
  expect(planReminder(rules, item.due, day, '09:00', '2026-12-09')).toBe(day);
  expect(planReminder(rules, item.due, day, '09:00', '2026-12-10')).toBeUndefined();
  expect(planReminder(rules, item.due, day, '10:00', day)).toBeUndefined();
  expect(planReminder({ ...rules, repeatDays: 0 }, item.due, day, '10:00', '2026-12-09')).toBeUndefined();
  expect(planReminder({ daysBefore: 2 }, item.due, '2026-12-10', '09:00')).toBeUndefined();
  expect(planReminder({ daysBefore: 5 }, item.due, '2026-12-10', '09:00')).toBe('2026-12-10');
});

test('история не воспроизводится, свои изменения исключены, минимум включителен', () => {
  const change = { operationId: item.id, id: '11', own: true, previousAmount: 400n, previousDue: day };
  const input = { ...data, changes: [change], cursor: '11' };
  const rules = { amountChanged: { minDifference: 100n }, dueChanged: {}, planCancelled: {} };
  const state = evaluate(data, rules).state;
  expect(evaluate(input, rules).events).toEqual([]);
  expect(evaluate(input, rules, state).events).toEqual([]);
  const edited = { ...input, changes: [{ ...change, own: false }] };
  const next = evaluate(edited, rules, state);
  expect(next.events.map((s) => s.type)).toEqual(['dueChanged', 'amountChanged']);
  expect(evaluate(edited, rules, next.state).events).toEqual([]);
  expect(evaluate(input, { amountChanged: { minDifference: 101n, excludeOwn: false } }, state).events).toEqual([]);
  const cancelled = evaluate(
    { ...input, items: [{ ...item, cancelled: true }], changes: [{ ...change, cancelled: true }] },
    { planCancelled: { excludeOwn: false } },
    state,
  );
  expect(cancelled.events.map((s) => s.type)).toEqual(['planCancelled']);
});

test('строгие пороги, два эпизода, перенос разрыва и однократное восстановление', () => {
  const rules = {
    lowBalance: { threshold: 100n },
    negativeBalance: {},
    lowFree: { threshold: 0n },
    cashGapRecovered: { daysAhead: 1 },
  };
  const source = (a: bigint, b: bigint, version: number) => ({
    ...data,
    version,
    free: [
      { date: day, amount: a },
      { date: '2026-12-13', amount: b },
    ],
    balances: [
      { accountId, date: day, currency: 'RUB', amount: a },
      { accountId, date: day, currency: 'USD', amount: 1n },
    ],
  });
  const first = evaluate(source(-1n, 0n, 1), rules);
  expect(first.current.map((s) => s.type)).toEqual(['lowBalance', 'negativeBalance', 'lowFree']);
  expect(first.current[1]).toMatchObject({ remaining: null, balance: -1n });
  const shifted = evaluate(source(100n, -2n, 2), rules, first.state, first.current);
  expect(shifted.current.map((s) => s.cardKey)).toEqual([first.current[2]?.cardKey]);
  expect(shifted.events).toEqual([]);
  const recovered = evaluate(source(100n, 0n, 3), rules, shifted.state, shifted.current);
  expect(recovered.events.map((s) => s.type)).toEqual(['cashGapRecovered']);
  expect(recovered.current).toEqual([]);
  expect(evaluate(source(100n, 0n, 3), rules, recovered.state).events).toEqual([]);
  expect(evaluate(source(100n, 0n, 3), { cashGapRecovered: { daysAhead: 0 } }, shifted.state).events).toEqual([]);
  const again = evaluate(source(-1n, 0n, 4), rules, recovered.state);
  expect(again.current[0]?.cardKey).not.toBe(first.current[0]?.cardKey);
});

test('старая подписка credit сохраняет ключи и не включает новые события', () => {
  const input = { ...data, credits: [credit] };
  const first = evaluate(input, { credit: {} });
  expect(first.current.map((s) => s.reason)).toEqual(['GRACE', 'OVERDUE']);
  expect(first.events).toEqual([]);
  expect(evaluate(input, {}).current).toEqual([]);
  const filtered = evaluate(
    { ...input, version: 2 },
    { credit: {}, creditReasons: { GRACE: false } },
    first.state,
    first.current,
  );
  expect(filtered.completed).toEqual([first.current[0]?.cardKey]);
  expect(filtered.current).toEqual([first.current[1]]);
  expect(filtered.current[0]?.importance).toBe('critical');
  expect(evaluate(input, { creditReasons: { GRACE: true } }).current).toEqual([first.current[0]]);
});

test('доля лимита, проценты, срок, изменение минимума, выписка и погашение', () => {
  const rules: PlanRules = {
    creditUsage: { usagePercent: 80 },
    creditInterest: {},
    creditPayoffSoon: {},
    creditMinimumChanged: {},
    creditStatement: {},
    creditPaid: {},
  };
  const first = evaluate({ ...data, credits: [credit] }, rules);
  expect(first.current.map((s) => s.type)).toEqual(['creditUsage', 'creditInterest', 'creditPayoffSoon']);
  expect(first.events).toEqual([]);
  const paid = {
    ...data,
    version: 2,
    credits: [{ ...credit, minimum: 0n, debt: 0n, interest: 0n, bill: null, statement: '2026-12-12T18:00:00Z' }],
  };
  const next = evaluate(paid, rules, first.state, first.current);
  expect(next.completed).toHaveLength(3);
  expect(next.events.map((s) => s.type)).toEqual(['creditMinimumChanged', 'creditStatement', 'creditPaid']);
  expect(evaluate(paid, rules, next.state).events).toEqual([]);
});
