import { notificationCardKey, type NotificationCard } from '@mintyflow/contracts';
import { progressOf } from './core-adapters.js';
import type { Notification, Operation } from './generated/prisma/client.js';
import { notificationRules, type NotificationContext } from './notification-rules.js';

export type FinancialType = 'upcoming' | 'dueToday' | 'overdue' | 'assigned' | 'cashGap' | 'credit';

export type FinancialRules = {
  creditReasons?: Partial<Record<string, boolean>>;
  daysBefore: number;
  daysAhead: number;
  dueTime: string;
  onlyAssigned: boolean | Record<'upcoming' | 'dueToday' | 'overdue', boolean>;
  enabled: Record<FinancialType, boolean>;
};

export function financialRules(
  context: NotificationContext,
  channel: 'center' | 'email' | 'push' = 'center',
): FinancialRules {
  const rules = notificationRules(context);
  function resolve(type: FinancialType) {
    const rule = rules.resolve(type, channel);
    return { ...rule, mode: rule.reasons.every((r) => r === 'paused' || r === 'quietHours') ? 'immediate' : 'off' };
  }
  const upcoming = resolve('upcoming');
  const dueToday = resolve('dueToday');
  const overdue = resolve('overdue');
  const cashGap = resolve('cashGap');
  return {
    creditReasons: resolve('credit').values.creditReasons ?? {},
    daysBefore: upcoming.values.daysBefore!,
    daysAhead: cashGap.values.daysAhead!,
    dueTime: dueToday.values.dueTime!,
    onlyAssigned: {
      upcoming: !!upcoming.values.onlyAssigned,
      dueToday: !!dueToday.values.onlyAssigned,
      overdue: !!overdue.values.onlyAssigned,
    },
    enabled: {
      upcoming: upcoming.mode === 'immediate',
      dueToday: dueToday.mode === 'immediate',
      overdue: overdue.mode === 'immediate',
      cashGap: cashGap.mode === 'immediate',
      assigned: resolve('assigned').mode === 'immediate',
      credit: resolve('credit').mode === 'immediate',
    },
  };
}

export type Signal = {
  cardKey: string;
  type: NotificationCard['type'];
  signal?: NonNullable<NotificationCard['signal']>;
  notify?: boolean;
  informational?: boolean;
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
  const remaining = progressOf(row).outstanding;
  if (remaining <= 0n) return;
  const days = (Date.parse(row.due) - Date.parse(day)) / 86400000;
  const { enabled, onlyAssigned } = rules;
  const allowed = (stage: 'upcoming' | 'dueToday' | 'overdue') =>
    enabled[stage] && (assigned || !(typeof onlyAssigned === 'boolean' ? onlyAssigned : onlyAssigned[stage]));
  let type: FinancialType | undefined;
  if (days < 0 && allowed('overdue')) type = 'overdue';
  else if (days === 0 && allowed('dueToday') && time >= rules.dueTime) type = 'dueToday';
  else if (days >= 0 && days <= rules.daysBefore && allowed('upcoming')) type = 'upcoming';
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
