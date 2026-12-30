import { financialRules, type Signal, type FinancialRules } from './financial-notification-rules.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  financialEventSchema,
  idSchema,
  dateSchema,
  financialSignalSchema,
  type NotificationCard,
  type NotificationSettings,
} from '@mintyflow/contracts';
import { z } from 'zod';
import {
  budgetGoalSelect,
  budgetGoalSignals,
  budgetGoalSnapshot,
  budgetGoalTypes,
  defaultBudgetGoalRules,
} from './budget-goal-signals.js';
import { planSignalSelect, preparePlanSignals } from './plan-signals-data.js';
import { evaluatePlanSignals, planReminder, planSignalTypes, type PlanRules } from './plan-signals.js';
import { notificationRules, type NotificationContext } from './notification-rules.js';
import type { Prisma } from './generated/prisma/client.js';
import { localDate } from './timezone.js';

export const financialSelect = { ...planSignalSelect, ...budgetGoalSelect };
type Tx = Prisma.TransactionClient;
type Plan = Prisma.PortfolioGetPayload<{ select: typeof financialSelect }>;
type Channel = 'telegram' | 'email' | 'push';
type Values = NotificationSettings['effective'][number]['values'];
export type FinancialEvent = {
  type: z.infer<typeof financialEventSchema>;
  cardKey: string;
  importance: NotificationCard['importance'];
  date: string | null;
  remaining: bigint | null;
  operationId: string | null;
  accountId: string | null;
  signal: NonNullable<NotificationCard['signal']>;
  notify: boolean;
  informational: boolean;
};
export type FinancialTransport = {
  channels: (tx: Tx, userId: string) => Promise<Pick<NotificationContext, Channel>>;
  reconcile: (
    tx: Tx,
    input: {
      portfolioId: string;
      userId: string;
      channel: Channel;
      now: Date;
      version: number;
      // Полный активный набор и новые разовые события. В очередь попадают только notify.
      events: ((FinancialEvent | Signal) & { deliveryKey: string })[];
      context: NotificationContext;
    },
  ) => Promise<void>;
};
const str = z.string();
const stateSchema = z.strictObject({
  baseline: z.array(z.strictObject({ identity: str, key: str })).optional(),
  plan: z
    .strictObject({
      cursor: str.regex(/^\d+$/),
      gap: z.strictObject({ horizon: z.int(), episode: str }).nullable(),
      credits: z.record(str, z.strictObject({ minimum: str, hadDebt: z.boolean(), statement: str.nullable() })),
    })
    .optional(),
  active: z.array(
    z.strictObject({
      type: financialEventSchema,
      accountId: idSchema.nullable(),
      operationId: idSchema.nullable(),
      reason: z.null(),
      cardKey: str,
      lastDay: dateSchema.optional(),
    }),
  ),
  budgets: z.array(z.strictObject({ source: str, cardKey: str, level: z.int(), balanceLevel: z.int() })),
});
function planRule(v: Values) {
  return {
    ...(v.currency && { currency: v.currency }),
    ...(v.categoryIds && { categoryIds: v.categoryIds }),
    ...(v.excludedAccountIds && { excludedAccountIds: v.excludedAccountIds }),
    ...(v.minAmount && { minAmount: BigInt(v.minAmount) }),
    ...(v.maxAmount && { maxAmount: BigInt(v.maxAmount) }),
    ...(v.minDifference && { minDifference: BigInt(v.minDifference) }),
    ...(v.threshold && { threshold: BigInt(v.threshold) }),
    daysBefore: v.daysBefore ?? 2,
    daysAhead: v.daysAhead ?? 7,
    delayDays: v.delayDays ?? 0,
    usagePercent: v.usagePercent ?? 80,
    excludeOwn: v.excludeOwn ?? true,
    reminders: v.reminders ?? [],
    repeatDays: v.repeatDays ?? (v.reminders?.length ? 1 : 0),
  };
}
export async function financialSignals(
  tx: Tx,
  plan: Plan,
  userId: string,
  version: number,
  canWrite: boolean,
  ctx: NotificationContext,
  transport?: FinancialTransport,
  baseline?: (rules: FinancialRules) => Promise<Signal[]>,
) {
  const { now, timezone } = ctx;
  const portfolioId = plan.id;
  const day = localDate(now, timezone);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const context = { ...ctx, ...(await transport?.channels(tx, userId)) };
  const { resolve } = notificationRules(context);
  const center: FinancialEvent[] = [];
  const states = await tx.notificationSignalState.findMany({ where: { userId, portfolioId } });
  const prepared = new Map<string | undefined, Awaited<ReturnType<typeof preparePlanSignals>>>();
  let snapshot: ReturnType<typeof budgetGoalSnapshot> | undefined;
  for (const channel of ['center', 'telegram', 'email', 'push'] as const) {
    if (channel !== 'center' && !transport) continue;
    const key = { portfolioId, userId, channel };
    const stored = states.find((s) => s.channel === channel);
    const previous = stored ? stateSchema.parse(stored.state) : undefined;
    const events: FinancialEvent[] = channel === 'center' ? center : [];
    const rules: PlanRules = {};
    const budget = { ...defaultBudgetGoalRules, enabled: { ...defaultBudgetGoalRules.enabled } };
    function enabled(type: FinancialEvent['type']) {
      const rule = resolve(type, channel);
      return rule.reasons.every((r) => r === 'quietHours' || r === 'paused') ? rule.values : undefined;
    }
    for (const type of planSignalTypes) {
      if (type === 'credit') continue;
      const values = enabled(type);
      if (values) rules[type] = planRule(values);
    }
    for (const type of budgetGoalTypes) {
      const v = enabled(type);
      if (!v) continue;
      budget.enabled[type] = true;
      if (type === 'budgetThreshold' && v.budgetThresholds) budget.budgetThresholds = v.budgetThresholds;
      if (type === 'goalMilestone' && v.goalMilestones) budget.goalMilestones = v.goalMilestones;
      if (type === 'envelopeLow' && v.threshold) budget.lowRemaining = BigInt(v.threshold);
      if (type === 'budgetEnd') budget.budgetEndDays = v.daysBefore ?? 0;
      if (type === 'goalDue') budget.goalDueDays = v.daysBefore ?? 7;
      if (type === 'goalContribution') budget.contributionDays = v.daysBefore ?? 0;
    }
    const hasPlan = Object.keys(rules).length > 0;
    const hasBudget = Object.keys(budget.enabled).length > 0;
    const standard: Signal[] = [];
    const keys: { identity: string; key: string }[] = [];
    if (channel !== 'center' && channel !== 'telegram' && baseline) {
      const config = financialRules(context, channel);
      if (Object.values(config.enabled).some(Boolean)) {
        // До заданного времени dueToday не отправляем второе напоминание upcoming.
        for (const signal of await baseline({ ...config, dueTime: '00:00' })) {
          const identity = JSON.stringify([
            signal.type,
            signal.operationId,
            signal.accountId,
            signal.reason,
            signal.type === 'cashGap' ? null : signal.date,
            signal.assigned,
          ]);
          const prior = previous?.baseline?.find((p) => p.identity === identity);
          const key = prior?.key ?? randomUUID();
          keys.push({ identity, key });
          standard.push({ ...signal, cardKey: key, notify: !prior });
        }
      }
    }
    if (!hasPlan && !hasBudget && !stored && !keys.length) continue;
    const next: z.infer<typeof stateSchema> = { active: [], budgets: [] };
    if (keys.length) next.baseline = keys;
    if (hasPlan) {
      const cursor = previous?.plan?.cursor;
      const data =
        prepared.get(cursor) ??
        (await preparePlanSignals(
          tx,
          { portfolioId, userId, timezone, now, version, ...(previous?.plan && { cursor: previous.plan.cursor }) },
          plan,
        ));
      prepared.set(cursor, data);
      const result = evaluatePlanSignals(data, rules, previous?.plan, previous?.active);
      next.plan = result.state;
      if (!rules.creditMinimumChanged && !rules.creditPaid && !rules.creditStatement) next.plan.credits = {};
      for (const s of [...result.current, ...result.events]) {
        const {
          type,
          accountId,
          operationId,
          importance,
          date,
          remaining,
          currency,
          seriesId,
          previousAmount,
          previousDate,
          balance,
        } = s;
        if (type === 'credit') continue;
        const informational = result.events.includes(s);
        const prior = previous?.active.find((a) => a.cardKey === s.cardKey);
        const rule = rules[type]!;
        let notify = !prior;
        let lastDay = prior?.lastDay;
        if (!informational && date && (rule.reminders?.length || rule.repeatDays)) {
          const reminder = planReminder(rule, date, day, time, lastDay);
          if (!prior && !reminder) continue;
          notify = !!reminder;
          lastDay = reminder ?? lastDay;
        }
        const cardKey = prior?.cardKey ?? (informational ? s.cardKey : s.cardKey + ':' + randomUUID());
        if (!informational)
          next.active.push({ type, accountId, operationId, reason: null, cardKey, ...(lastDay && { lastDay }) });
        events.push({
          type,
          accountId,
          operationId,
          importance,
          date,
          remaining,
          cardKey,
          informational,
          notify,
          signal: financialSignalSchema.parse({
            currency,
            ...(seriesId && { seriesId }),
            ...(previousDate && { previousDate }),
            ...(previousAmount !== null && { previousAmount: String(previousAmount) }),
            ...(balance !== null && { balance: String(balance) }),
          }),
        });
      }
    }
    if (hasBudget) {
      snapshot ??= budgetGoalSnapshot(plan, day);
      for (const s of budgetGoalSignals(snapshot, budget, previous?.budgets ?? [], canWrite)) {
        const {
          source,
          cardKey,
          level,
          balanceLevel,
          type,
          importance,
          date,
          notify,
          target,
          params: { amount, remaining, ...params },
        } = s;
        next.budgets.push({ source, cardKey, level, balanceLevel });
        events.push({
          type,
          cardKey,
          importance,
          date,
          notify,
          signal: financialSignalSchema.parse({ ...params, target }),
          operationId: null,
          accountId: null,
          remaining: amount || remaining ? BigInt((amount ?? remaining)!) : null,
          informational: false,
        });
      }
    }
    if (channel !== 'center') {
      const deliveryDays = new Map(next.active.map((a) => [a.cardKey, a.lastDay]));
      await transport?.reconcile(tx, {
        ...key,
        channel,
        now,
        context,
        version,
        events: [...events, ...standard].map((event) => ({
          ...event,
          deliveryKey: JSON.stringify([event.cardKey, deliveryDays.get(event.cardKey)]),
        })),
      });
    }
    const where = { portfolioId_userId_channel: key };
    if (!hasBudget && !hasPlan && !keys.length) await tx.notificationSignalState.delete({ where });
    else if (!isDeepStrictEqual(previous, next)) {
      const state = stateSchema.parse(next);
      await tx.notificationSignalState.upsert({ where, create: { ...key, state }, update: { state } });
    }
  }
  return center;
}
