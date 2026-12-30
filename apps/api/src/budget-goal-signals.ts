import { randomUUID } from 'node:crypto';
import { addCalendarMonths, daysBetween, monthSpan, plusDays, toDateOnly } from '@mintyflow/core';
import type { BudgetGoalSnapshot } from './budget-goal-signals-source.js';
export { budgetGoalSelect, budgetGoalSnapshot, type BudgetGoalSnapshot } from './budget-goal-signals-source.js';

export const budgetGoalTypes = [
  'budgetStart',
  'budgetEnd',
  'budgetThreshold',
  'budgetExceeded',
  'envelopeLow',
  'envelopeEmpty',
  'goalMilestone',
  'goalReached',
  'goalDue',
  'goalOverdue',
  'goalContribution',
  'goalContributionMissed',
] as const;
export type BudgetGoalType = (typeof budgetGoalTypes)[number];

export type BudgetGoalRules = {
  enabled: Partial<Record<BudgetGoalType, boolean>>;
  budgetThresholds: readonly number[];
  goalMilestones: readonly number[];
  lowRemaining: bigint;
  budgetEndDays: number;
  goalDueDays: number;
  contributionDays: number;
};

export const defaultBudgetGoalRules: BudgetGoalRules = {
  enabled: {},
  budgetThresholds: [80, 100],
  goalMilestones: [25, 50, 75],
  lowRemaining: 0n,
  budgetEndDays: 0,
  goalDueDays: 7,
  contributionDays: 0,
};

type Target =
  | { kind: 'budget'; categoryId: string; month: string }
  | { kind: 'goal'; goalId: string; action: 'open' | 'contribute' };
export type BudgetGoalState = {
  source: string;
  cardKey: string;
  level: number;
  balanceLevel: number;
};

export type BudgetGoalSignal = BudgetGoalState & {
  notify: boolean;
  type: BudgetGoalType;
  target: Target;
  importance: 'normal' | 'important';
  date: string;
  params: {
    currency: 'RUB';
    threshold?: number;
    remaining?: string;
    overspent?: string;
    amount?: string;
  };
};

function reached(amount: bigint, limit: bigint, thresholds: readonly number[]) {
  return thresholds.reduce(
    (max, p) => (Number.isInteger(p) && p > max && p <= 100 && amount * 100n >= limit * BigInt(p) ? p : max),
    0,
  );
}

// Передавать только активные эпизоды этого получателя и портфеля, включая архив и отсрочки.
// Результат полностью заменяет активный набор. Снижение уровня обновляет карточку без доставки.
export function budgetGoalSignals(
  snapshot: BudgetGoalSnapshot,
  rules: BudgetGoalRules,
  previous: readonly BudgetGoalState[],
  canWrite: boolean,
) {
  const { day, portfolioId, budgets, goals } = snapshot;
  const today = toDateOnly(day);
  const old = new Map(previous.map((item) => [item.source, item]));
  const signals: BudgetGoalSignal[] = [];
  const { enabled } = rules;
  function emit(
    key: string,
    type: BudgetGoalType,
    target: Target,
    date: string,
    values: Omit<BudgetGoalSignal['params'], 'currency'> = {},
    level = 1,
    balanceLevel = 0,
  ) {
    if (!enabled[type]) return;
    const source = portfolioId + ':' + key;
    const prior = old.get(source);
    const notify = !prior || level > prior.level || balanceLevel > prior.balanceLevel;
    signals.push({
      source,
      cardKey: notify ? source + ':' + randomUUID() : prior.cardKey,
      level,
      balanceLevel,
      notify,
      type,
      date,
      target,
      importance: ['budgetExceeded', 'envelopeEmpty', 'goalOverdue', 'goalContributionMissed'].includes(type)
        ? 'important'
        : 'normal',
      params: { currency: 'RUB', ...values },
    });
  }

  const month = day.slice(0, 7);
  const start = toDateOnly(month + '-01');
  const end = plusDays(addCalendarMonths(start, 1), -1);
  for (const { categoryId, limit, spent } of budgets) {
    const target = { kind: 'budget', categoryId, month } as const;
    const key = 'budget:' + categoryId + ':' + month;
    if (day === start) emit(key + ':start', 'budgetStart', target, start);
    if (daysBetween(today, end) <= rules.budgetEndDays) emit(key + ':end', 'budgetEnd', target, end);
    const remaining = spent >= limit ? 0n : limit - spent;
    const threshold = enabled.budgetThreshold ? reached(spent, limit, rules.budgetThresholds) : 0;
    const exceeded = enabled.budgetExceeded && spent > limit;
    const empty = enabled.envelopeEmpty && remaining === 0n;
    const low = enabled.envelopeLow && remaining < rules.lowRemaining;
    if (!threshold && !exceeded && !empty && !low) continue;
    // Заголовок соответствует последней пересечённой границе, даже когда уже достигнут процент.
    const lowAfterThreshold =
      low && (!threshold || (limit - rules.lowRemaining) * 100n >= limit * BigInt(threshold));
    const type = exceeded
      ? 'budgetExceeded'
      : empty
        ? 'envelopeEmpty'
        : lowAfterThreshold
          ? 'envelopeLow'
          : 'budgetThreshold';
    emit(
      key,
      type,
      target,
      end,
      {
        ...(threshold ? { threshold } : {}),
        remaining: String(remaining),
        overspent: String(spent > limit ? spent - limit : 0n),
      },
      exceeded ? 101 : threshold,
      empty ? 2 : low ? 1 : 0,
    );
  }

  for (const goal of goals) {
    const { id, targetAmount, targetDate, saved } = goal;
    const key = 'goal:' + id;
    const target = { kind: 'goal', goalId: id, action: 'open' } as const;
    const complete = saved >= targetAmount;
    const milestone = enabled.goalMilestone ? reached(saved, targetAmount, rules.goalMilestones) : 0;
    if (complete && enabled.goalReached) emit(key, 'goalReached', target, targetDate, { threshold: 100 }, 101);
    else if (milestone) emit(key, 'goalMilestone', target, targetDate, { threshold: milestone }, milestone);
    if (complete) continue;
    const days = daysBetween(today, toDateOnly(targetDate));
    if (days <= rules.goalDueDays)
      emit(
        key + ':due:' + targetDate,
        days < 0 ? 'goalOverdue' : 'goalDue',
        target,
        targetDate,
        { remaining: String(targetAmount - saved) },
        days < 0 ? 2 : 1,
      );

    const action: Target = canWrite ? { ...target, action: 'contribute' } : target;
    for (const transfer of goal.transfers) {
      if (transfer.date > targetDate || daysBetween(today, toDateOnly(transfer.date)) > rules.contributionDays)
        continue;
      const missed = transfer.date < day;
      emit(
        key + ':transfer:' + transfer.group + ':' + transfer.date,
        missed ? 'goalContributionMissed' : 'goalContribution',
        action,
        transfer.date,
        { amount: String(transfer.remaining) },
        missed ? 2 : 1,
      );
    }
    // Ручные ориентиры не имеют факта оплаты. Напоминаем о них, но не объявляем пропущенными.
    if (!enabled.goalContribution || days < 0) continue;
    const through = plusDays(today, Math.min(days, rules.contributionDays));
    const planned = new Map<string, bigint>();
    for (const entry of goal.contributions) {
      const first = toDateOnly(entry.date);
      if (first > through || (!entry.recurring && first < today)) continue;
      let index = first < today ? monthSpan(first, today) - 1 : 0;
      for (let date = addCalendarMonths(first, index); date <= through; date = addCalendarMonths(first, ++index)) {
        if (date >= today) planned.set(date, (planned.get(date) ?? 0n) + BigInt(entry.amount));
        if (!entry.recurring) break;
      }
    }
    for (const [date, amount] of planned)
      emit(key + ':plan:' + date, 'goalContribution', action, date, { amount: String(amount) });
  }
  return signals;
}
