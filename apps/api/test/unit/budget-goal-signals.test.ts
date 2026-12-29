import { expect, test, vi } from 'vitest';
import { accountId, kopeks, operationId, toDateOnly } from '@mintyflow/core';
import {
  budgetGoalSignals,
  defaultBudgetGoalRules,
  type BudgetGoalRules,
  type BudgetGoalState,
  type BudgetGoalSnapshot,
  budgetGoalSnapshot,
} from '../../src/budget-goal-signals.js';
import { budgetGoalFacts } from '../../src/budget-goal-signals-source.js';

vi.mock('../../src/totp.js', () => ({ checkTotp: vi.fn() }));

const rules: BudgetGoalRules = {
  ...defaultBudgetGoalRules,
  enabled: { budgetThreshold: true, budgetExceeded: true, envelopeLow: true, envelopeEmpty: true },
  lowRemaining: 100n,
};
function budget(spent: bigint, previous: BudgetGoalState[] = [], day = '2026-12-15', settings = rules) {
  return budgetGoalSignals(
    { portfolioId: 'p', day, budgets: [{ categoryId: 'food', limit: 1000n, spent }], goals: [] },
    settings,
    previous,
    false,
  );
}

test('17 · 70% → 105% даёт один эпизод, пересчёт обновляет его, январь независим', () => {
  const before = budget(700n);
  expect(before).toEqual([]);
  const jump = budget(1050n, before);
  expect(jump).toHaveLength(1);
  expect(jump[0]).toMatchObject({
    type: 'budgetExceeded',
    notify: true,
    target: { kind: 'budget', month: '2026-12', categoryId: 'food' },
    params: { threshold: 100, remaining: '0', overspent: '50', currency: 'RUB' },
  });
  const repeat = budget(1050n, jump);
  expect(repeat).toEqual([{ ...jump[0], notify: false }]);
  expect(budget(1060n, repeat)[0]).toMatchObject({
    cardKey: jump[0]!.cardKey,
    notify: false,
    params: { overspent: '60' },
  });
  const next = budget(1050n, repeat, '2027-01-01');
  expect(next[0]).toMatchObject({ notify: true, target: { month: '2027-01' } });
  expect(next[0]!.cardKey).not.toBe(jump[0]!.cardKey);
});

test('достижение включительно, превышение строго, восстановление не доставляет нижний уровень', () => {
  const first = budget(800n);
  expect(first[0]).toMatchObject({ type: 'budgetThreshold', params: { threshold: 80 } });
  const exact = budget(1000n, first);
  expect(exact[0]).toMatchObject({
    type: 'envelopeEmpty',
    notify: true,
    params: { threshold: 100, overspent: '0' },
  });
  const over = budget(1001n, exact);
  expect(over[0]).toMatchObject({ type: 'budgetExceeded', notify: true });
  const down = budget(900n, over);
  expect(down[0]).toMatchObject({ notify: false });
  expect(budget(1001n, down)[0]!.cardKey).not.toBe(over[0]!.cardKey);
  const clear = budget(799n, down);
  expect(clear).toEqual([]);
  expect(budget(800n, clear)[0]!.cardKey).not.toBe(first[0]!.cardKey);
});

test('строго низкий остаток, настройки выключены по умолчанию, границы високосного февраля', () => {
  const onlyLow = { ...rules, enabled: { envelopeLow: true } };
  expect(budget(900n, [], undefined, onlyLow)).toEqual([]);
  expect(budget(901n, [], undefined, onlyLow)[0]?.type).toBe('envelopeLow');
  expect(budget(1100n, [], undefined, defaultBudgetGoalRules)).toEqual([]);
  const periods = { ...rules, enabled: { budgetStart: true, budgetEnd: true }, budgetEndDays: 1 };
  expect(budget(0n, [], '2028-02-01', periods)[0]?.type).toBe('budgetStart');
  expect(budget(0n, [], '2028-02-27', periods)).toEqual([]);
  const end = budget(0n, [], '2028-02-28', periods);
  expect(end[0]).toMatchObject({ type: 'budgetEnd', date: '2028-02-29' });
  expect(budget(0n, end, '2028-02-29', periods)[0]?.notify).toBe(false);
});

const goal = {
  id: 'g',
  saved: 750n,
  targetAmount: 1000n,
  targetDate: '2028-03-01',
  contributions: [],
  transfers: [],
};
const goalRules = {
  ...rules,
  enabled: {
    goalMilestone: true,
    goalReached: true,
    goalDue: true,
    goalOverdue: true,
    goalContribution: true,
    goalContributionMissed: true,
  },
};
function goals(
  day: string,
  item: BudgetGoalSnapshot['goals'][number],
  previous: BudgetGoalState[] = [],
  write = false,
) {
  return budgetGoalSignals({ portfolioId: 'p', day, budgets: [], goals: [item] }, goalRules, previous, write);
}

test('срок включительно, просрочка со следующего дня, достижение гасит напоминания', () => {
  const due = goals('2028-02-23', goal);
  expect(due).toMatchObject([{ type: 'goalMilestone', params: { threshold: 75 } }, { type: 'goalDue' }]);
  const deadline = goals(goal.targetDate, goal, due);
  expect(deadline.every((item) => !item.notify)).toBe(true);
  const late = goals('2028-03-02', goal, deadline);
  expect(late[1]).toMatchObject({ type: 'goalOverdue', notify: true });
  const done = goals('2028-03-02', { ...goal, saved: 1000n }, late);
  expect(done).toMatchObject([{ type: 'goalReached', notify: true, params: { threshold: 100 } }]);
  expect(goals('2028-03-02', { ...goal, saved: 1100n }, done)[0]?.notify).toBe(false);
});

test('ручной график с 31-го числа и разовое пополнение объединяются по дате без ложной просрочки', () => {
  const result = budgetGoalSnapshot(
    {
      id: 'p',
      types: [],
      operations: [],
      envelopes: [],
      goals: [
        {
          id: 'g',
          targetDate: '2028-04-01',
          targetAmount: 1000n,
          accounts: [],
          contributions: [
            { date: '2028-01-31', amount: '10', recurring: true },
            { date: '2028-02-29', amount: '20', recurring: false },
          ],
        },
      ],
    },
    '2028-02-29',
  );
  const item = result.goals[0]!;
  expect(goals(result.day, item)).toMatchObject([
    { type: 'goalContribution', params: { amount: '30' }, target: { kind: 'goal', goalId: 'g', action: 'open' } },
  ]);
  expect(goals('2028-03-01', item)).toEqual([]);
  expect(goals('2028-03-31', item, [], true).find((s) => s.type === 'goalContribution')).toMatchObject({
    params: { amount: '10' },
    target: { action: 'contribute' },
  });
});

const date = toDateOnly('2028-02-20');
const account = {
  id: accountId('a'),
  base: 'SAVINGS' as const,
  balance: kopeks(50n),
  limit: kopeks(0n),
  opening: toDateOnly('2028-01-01'),
  rules: [],
  typeRules: [],
  overdueExpense: true,
  overdueIncome: false,
};
const operation = {
  id: operationId('op'),
  position: 1n,
  kind: 'EXPENSE' as const,
  amount: kopeks(1000n),
  due: date,
  accountId: null,
  goalId: null,
  closed: false,
  payments: [{ accountId: null, date, amount: kopeks(600n) }],
};

test('график переводов учитывает пару один раз, только открытый остаток и фактический баланс', () => {
  const transfer = { ...operation, group: 'pair', goalId: 'g', kind: 'TRANSFER_OUT' as const };
  const incoming = {
    ...transfer,
    id: operationId('in'),
    kind: 'TRANSFER_IN' as const,
    accountId: account.id,
    payments: [{ accountId: account.id, date, amount: kopeks(600n) }],
  };
  function snapshot(closed = false, cancelled = false) {
    return budgetGoalFacts(
      {
        id: 'p',
        accounts: [account],
        operations: [
          { ...transfer, closed },
          { ...incoming, cancelled },
        ],
        envelopes: [],
        goals: [{ ...goal, accountIds: [account.id] }],
      },
      date,
    ).goals[0]!;
  }
  const item = snapshot();
  expect(item.saved).toBe(650n);
  expect(item.transfers).toEqual([{ group: 'pair', date, remaining: 400n }]);
  const planned = goals(date, item);
  const late = goals('2028-02-21', item, planned, true);
  expect(late.find((s) => s.notify)).toMatchObject({
    type: 'goalContributionMissed',
    params: { amount: '400' },
    target: { action: 'contribute' },
  });
  expect(snapshot(true).transfers).toEqual([]);
  expect(snapshot(false, true).transfers).toEqual([]);
});

test('лимит с ограниченным переносом, доли возврата, без будущих и неподтверждённых сумм', () => {
  const envelope = {
    id: 'e',
    categoryId: 'food',
    from: toDateOnly('2028-01-01'),
    to: toDateOnly('2028-01-31'),
    amount: kopeks(800n),
    rollover: 'CAP' as const,
    cap: kopeks(200n),
  };
  const expense = {
    ...operation,
    splits: [
      { categoryId: 'food', amount: kopeks(500n) },
      { categoryId: 'other', amount: kopeks(500n) },
    ],
  };
  const refund = {
    ...operation,
    id: operationId('r'),
    kind: 'REFUND' as const,
    sourceId: operation.id,
    payments: [{ date, accountId: null, amount: kopeks(100n) }],
  };
  const future = {
    ...operation,
    id: operationId('f'),
    categoryId: 'food',
    payments: [{ date: toDateOnly('2028-02-21'), accountId: null, amount: kopeks(200n) }],
  };
  const result = budgetGoalFacts(
    { id: 'p', accounts: [], envelopes: [envelope], operations: [expense, refund, future], goals: [] },
    date,
  );
  expect(result.budgets).toEqual([{ categoryId: 'food', limit: 200n, spent: 250n }]);
});

test('новая граница остатка после 80% и повторное пересечение после возврата', () => {
  const first = budget(900n);
  const low = budget(901n, first);
  expect(low).toMatchObject([{ type: 'envelopeLow', notify: true, params: { remaining: '99', threshold: 80 } }]);
  expect(budget(902n, low)[0]?.notify).toBe(false);
  const recovered = budget(900n, low);
  expect(recovered[0]?.notify).toBe(false);
  expect(budget(901n, recovered)[0]?.cardKey).not.toBe(low[0]?.cardKey);
});

test('для валютного счёта берётся только оценка ledger в копейках, параметры не содержат данных счёта', () => {
  const foreign = { ...account, currency: 'USD', name: 'private', fx: { minor: '700000' }, balance: kopeks(800n) };
  const snapshot = budgetGoalFacts(
    { id: 'p', accounts: [foreign], operations: [], envelopes: [], goals: [{ ...goal, accountIds: [account.id] }] },
    date,
  );
  const signals = budgetGoalSignals(snapshot, goalRules, [], false);
  expect(snapshot.goals[0]?.saved).toBe(800n);
  expect(signals.map((signal) => signal.params)).toEqual([{ currency: 'RUB', threshold: 75 }]);
  expect(JSON.stringify(signals)).not.toContain('private');
});
