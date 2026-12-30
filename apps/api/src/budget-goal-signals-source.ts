import {
  allocate,
  envelopeState,
  ledger,
  toDateOnly,
  type Envelope,
  type LedgerAccount,
  type Operation,
} from '@mintyflow/core';
import type { GoalContribution } from '@mintyflow/contracts';
import { operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation, progressOf } from './core-adapters.js';
import { coreEnvelopes, envelopeSelect } from './envelopes.js';
import type { Prisma } from './generated/prisma/client.js';
import { GoalStore } from './storage/collections.js';

export const budgetGoalSelect = {
  id: true,
  types: typeQuery,
  operations: operationQuery,
  envelopes: { select: envelopeSelect },
  goals: {
    select: {
      id: true,
      targetAmount: true,
      targetDate: true,
      contributions: true,
      accounts: { select: { accountId: true } },
    },
  },
} satisfies Prisma.PortfolioSelect;

type Plan = Prisma.PortfolioGetPayload<{ select: typeof budgetGoalSelect }>;
type Goal = {
  id: string;
  targetAmount: bigint;
  targetDate: string;
  accountIds: string[];
  contributions: GoalContribution[];
};
type Transfer = { group: string; date: string; remaining: bigint };
type Input = {
  id: string;
  accounts: LedgerAccount[];
  operations: (Operation & { goalId: string | null })[];
  envelopes: Envelope[];
  goals: Goal[];
};

// Выборка общая с пересчётом платежей. Снимок можно переиспользовать для одной локальной даты.
export function budgetGoalSnapshot(plan: Plan, day: string) {
  return budgetGoalFacts(
    {
      id: plan.id,
      accounts: plan.types.flatMap((type) => type.accounts.map((a) => coreAccount(a, type.base, type.rules))),
      operations: plan.operations.map((row) => coreOperation(row)),
      envelopes: coreEnvelopes(plan.envelopes),
      goals: plan.goals.map((goal) => ({
        id: goal.id,
        targetDate: goal.targetDate,
        targetAmount: goal.targetAmount,
        accountIds: goal.accounts.map((a) => a.accountId),
        contributions: GoalStore.decodeContributions(goal.contributions),
      })),
    },
    day,
  );
}

function linkedTransfers(operations: Input['operations']) {
  const outgoing = new Map(
    operations.filter((op) => op.kind === 'TRANSFER_OUT' && op.group).map((op) => [op.group, op]),
  );
  const linked = new Map<string, Transfer[]>();
  for (const incoming of operations) {
    if (incoming.kind !== 'TRANSFER_IN' || !incoming.group || incoming.cancelled) continue;
    const out = outgoing.get(incoming.group);
    if (!out || out.cancelled || (out.goalId && incoming.goalId && out.goalId !== incoming.goalId)) continue;
    const id = out.goalId ?? incoming.goalId;
    if (!id) continue;
    const remaining = progressOf(out).outstanding;
    if (remaining <= 0n) continue;
    const transfers = linked.get(id) ?? [];
    transfers.push({ group: incoming.group, date: out.due, remaining });
    linked.set(id, transfers);
  }
  return linked;
}

export function budgetGoalFacts(plan: Input, day: string) {
  const today = toDateOnly(day);
  const month = day.slice(0, 7);
  const { accounts, rows } = ledger(plan.accounts, plan.operations, today, today);
  // В ledger уже лежит рублёвая оценка, валютные единицы из fx сюда не попадают.
  const balances = new Map<string, bigint>(accounts.map((a) => [a.id, a.balance]));
  const transfers = linkedTransfers(plan.operations);
  const goals = plan.goals.map(({ id, targetAmount, targetDate, accountIds, contributions }) => ({
    id,
    targetAmount,
    targetDate,
    contributions,
    saved: accountIds.reduce((sum, id) => sum + (balances.get(id) ?? 0n), 0n),
    transfers: transfers.get(id) ?? [],
  }));

  // Остаток до первого расхода месяца включает переносы, потолки и взносы копилок.
  // Расходы текущего месяца нужны без ограничения нулём, иначе пропадёт перерасход.
  const state = envelopeState(plan.envelopes, plan.operations);
  const byId = new Map<string, Operation>(plan.operations.map((op) => [op.id, op]));
  const spent = new Map<string, bigint>();
  function add(category: string, value: bigint) {
    spent.set(category, (spent.get(category) ?? 0n) + value);
  }
  for (const row of rows) {
    if (!row.actual || !row.included || row.date > today || !row.expense) continue;
    if (row.date.slice(0, 7) < month) {
      state.apply(row);
      continue;
    }
    const op = byId.get(row.id)!;
    const source = op.sourceId ? (byId.get(op.sourceId) ?? op) : op;
    if (source.splits?.length) {
      const shares = allocate(
        row.expense,
        source.splits.map((s) => s.amount),
      );
      source.splits.forEach((split, i) => add(split.categoryId, shares[i]!));
    } else if (source.categoryId) add(source.categoryId, row.expense);
  }
  const limits = new Map<string, bigint>();
  state.reserveAt(today, limits);
  const budgets = Array.from(limits).flatMap(([categoryId, limit]) => {
    const used = spent.get(categoryId) ?? 0n;
    return limit > 0n ? [{ categoryId, limit, spent: used > 0n ? used : 0n }] : [];
  });
  return { portfolioId: plan.id, day, goals, budgets };
}

export type BudgetGoalSnapshot = ReturnType<typeof budgetGoalFacts>;
