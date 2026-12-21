import { toDateOnly, type DateOnly, type Draw, type Limits, type Terms } from '@mintyflow/core';
import type { CreditPolicyInput } from '@mintyflow/contracts';

export type Policy = Terms &
  Limits & {
    annual: number;
    interest: string;
    paymentDue: DateOnly | '';
    reminders: number[];
    graceDays: number[];
    alerts: string[];
    draws: Draw[];
    recurringDraw: { day: number; destination: string } | null;
    source: string | null;
    planning: 'AUTO' | 'OFFER' | 'ONLY';
    authorId: string | null;
    targets: Record<string, string>;
  };

export function buildPolicy(v: CreditPolicyInput, authorId: string | null): Policy {
  const source = v.source || null;
  const planning = v.planning ?? 'AUTO';
  const mode = v.mode ?? 'MANUAL';
  const manual = (v.manual ?? []).map((item) => ({
    due: toDateOnly(item.due),
    amount: item.amount,
    ...(item.minimum !== undefined ? { minimum: item.minimum } : {}),
    ...(item.asOf ? { asOf: toDateOnly(item.asOf) } : {}),
  }));
  const start = toDateOnly(v.start);
  const targets = Object.fromEntries(
    Object.entries(v.targets ?? {}).map(([key, value]) => [key, toDateOnly(value)]),
  );
  const draws = (v.draws ?? []).map((draw): Draw => ({
    group: draw.group,
    destination: draw.destination,
    kind: draw.kind ?? 'FIXED',
    value: draw.value ?? '0',
    offset: draw.offset ?? 7,
    ...(draw.date ? { date: toDateOnly(draw.date) } : {}),
    condition: draw.condition ?? 'FULL',
    threshold: draw.threshold ?? '0',
    applyFee: draw.applyFee ?? true,
  }));
  const limit = v.interestLimit;
  const interestLimit =
    limit === 'LINKED'
      ? limit
      : limit
        ? {
            start: toDateOnly(limit.start),
            period: limit.period,
            cap: limit.cap,
            cycle: limit.cycle,
            days: limit.days,
            monthDay: limit.monthDay ?? 1,
            applies: limit.applies,
            ...(limit.reset ? { reset: toDateOnly(limit.reset), used: limit.used ?? '0' } : {}),
          }
        : undefined;
  return {
    ...(interestLimit ? { interestLimit } : {}),
    annual: v.annual ?? 0,
    interest: v.interest || '',
    paymentDue: v.paymentDue ? toDateOnly(v.paymentDue) : '',
    reminders: v.reminders ?? [7, 3, 1],
    graceDays: v.graceDays ?? [14, 7, 3, 1],
    alerts: v.alerts ?? ['PAYMENT', 'GRACE', 'SHORT', 'CAP', 'LIMIT', 'BLOCK', 'CHANGE', 'OVERDUE'],
    draws,
    recurringDraw: v.recurringDraw ? { day: v.recurringDraw.day, destination: v.recurringDraw.destination } : null,
    period: v.period ?? 'MONTH',
    days: v.days ?? 30,
    monthDay: v.monthDay ?? 1,
    cap: v.cap ?? '0',
    paidCap: v.paidCap ?? '0',
    feeRate: v.feeRate ?? 0,
    low: v.low ?? '0',
    high: v.high ?? '0',
    basis: v.basis ?? 'EXCESS',
    applies: v.applies ?? ['WITHDRAW'],
    ...(v.reset ? { reset: toDateOnly(v.reset), used: v.used ?? '0' } : {}),
    authorId,
    source,
    planning,
    mode,
    manual,
    start,
    targets,
    cycle: v.cycle ?? 30,
    grace: v.grace ?? 50,
    closingDay: v.closingDay ?? 1,
    paymentDay: v.paymentDay ?? 11,
    eligible: v.eligible ?? ['PURCHASE'],
    strategy: v.strategy ?? 'GRACE',
    rate: v.rate ?? 500,
    minimumCap: v.minimumCap ?? 0,
    minimumStep: v.minimumStep ?? '0',
    percent: v.percent ?? 10000,
    minimum: v.minimum ?? '0',
    fixed: v.fixed ?? '0',
    leadDays: v.leadDays ?? 0,
  };
}
