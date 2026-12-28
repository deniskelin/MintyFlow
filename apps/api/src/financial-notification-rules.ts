import { notificationCardKey, type NotificationCard } from '@mintyflow/contracts';
import { progressOf } from './core-adapters.js';
import type { Notification, Operation } from './generated/prisma/client.js';

export type FinancialType = 'upcoming' | 'dueToday' | 'overdue' | 'assigned' | 'cashGap' | 'credit';

export type FinancialRules = {
  daysBefore: number;
  daysAhead: number;
  dueTime: string;
  onlyAssigned: boolean;
  enabled: Record<FinancialType, boolean>;
};

export type Signal = {
  cardKey: string;
  type: FinancialType;
  importance: NotificationCard['importance'];
  operationId: string | null;
  accountId: string | null;
  reason: string | null;
  date: string | null;
  remaining: bigint | null;
  assigned: boolean;
};

type Payment = Pick<
  Operation,
  'id' | 'portfolioId' | 'kind' | 'payerId' | 'due' | 'amount' | 'closed' | 'cancelled' | 'creditKey'
> & {
  payments: { amount: bigint }[];
};

export function paymentSignal(
  row: Payment,
  userId: string,
  canWrite: boolean,
  day: string,
  time: string,
  rules: FinancialRules,
): Signal | undefined {
  if (row.creditKey !== null || (row.kind !== 'EXPENSE' && row.kind !== 'TRANSFER_OUT')) return;
  const assigned = canWrite && row.payerId === userId;
  if (rules.onlyAssigned && !assigned) return;
  const remaining = progressOf(row).outstanding;
  if (remaining <= 0n) return;
  const days = (Date.parse(row.due) - Date.parse(day)) / 86400000;
  const { enabled } = rules;
  let type: FinancialType | undefined;
  if (days < 0 && enabled.overdue) type = 'overdue';
  else if (days === 0 && enabled.dueToday && time >= rules.dueTime) type = 'dueToday';
  else if (days >= 0 && days <= rules.daysBefore && enabled.upcoming) type = 'upcoming';
  else if (assigned && enabled.assigned) type = 'assigned';
  if (!type) return;
  return {
    cardKey: notificationCardKey({ kind: 'payment', portfolioId: row.portfolioId, occurrenceId: row.id }),
    type,
    assigned,
    operationId: row.id,
    remaining,
    date: row.due,
    accountId: null,
    reason: null,
    importance:
      type === 'overdue' ? 'critical' : type === 'upcoming' && days > 1 && !assigned ? 'normal' : 'important',
  };
}

const rank: Record<string, number> = { info: 0, normal: 1, important: 2, critical: 3 };

export function cardTransition(card: Notification, signal: Signal, now: Date) {
  const expired = card.placement === 'snoozed' && card.snoozedUntil !== null && card.snoozedUntil <= now;
  const stage =
    card.type !== signal.type ||
    card.status !== 'active' ||
    (!card.assigned && signal.assigned) ||
    rank[signal.importance]! > rank[card.importance]!;
  const wake = expired || (stage && card.placement !== 'snoozed');
  if (
    !wake &&
    card.status === 'active' &&
    card.type === signal.type &&
    card.importance === signal.importance &&
    card.assigned === signal.assigned &&
    card.remaining === signal.remaining &&
    card.date === signal.date
  )
    return;
  return { ...signal, status: 'active', ...(wake ? { placement: 'inbox', readAt: null, snoozedUntil: null } : {}) };
}
