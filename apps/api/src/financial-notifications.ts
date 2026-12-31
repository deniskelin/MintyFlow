import { readSchedule } from './notification-schedule.js';
import { cancelJobs } from './external-delivery.js';
import { activeSnoozes, matchesSource } from './telegram-snooze.js';
import { randomUUID } from 'node:crypto';
import { financialCategories, notificationCardKey, notificationPreferenceSchema } from '@mintyflow/contracts';
import { project, toDateOnly } from '@mintyflow/core';
import { financialSelect, financialSignals, type FinancialTransport } from './financial-signals.js';

import { isDeepStrictEqual } from 'node:util';
import { coreAccount, coreOperation, progressOf } from './core-adapters.js';
import { CreditReport } from './credit/report.js';
import { coreEnvelopes } from './envelopes.js';
import { cardTransition, paymentSignal, type FinancialRules, type Signal } from './financial-notification-rules.js';
import type { Notification, Prisma } from './generated/prisma/client.js';
import { lock } from './portfolio-access.js';
import { localDate } from './timezone.js';

type Tx = Prisma.TransactionClient;
const planSelect = financialSelect;
type Plan = Prisma.PortfolioGetPayload<{ select: typeof planSelect }>;

type Recalculation = {
  portfolioId: string;
  now: Date;
  // Без версии выполняется календарная проверка даже для уже обработанного задания.
  sourceVersion?: number;
  calendarCutoff?: Date;
  transport?: FinancialTransport;
  rulesFor: (
    userId: string,
    timezone: string,
    preferences: ReturnType<typeof preferencesSchema.parse>,
    schedule: ReturnType<typeof readSchedule>,
  ) => FinancialRules | Promise<FinancialRules>;
};
const preferencesSchema = notificationPreferenceSchema.array();

async function signals(
  tx: Tx,
  portfolioId: string,
  plan: Plan,
  active: Notification[],
  userId: string,
  canWrite: boolean,
  timezone: string,
  now: Date,
  rules: FinancialRules,
) {
  const day = localDate(now, timezone);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const today = toDateOnly(day);
  const result: Signal[] = [];
  for (const row of plan.operations) {
    const payment = paymentSignal(row, userId, canWrite, day, time, rules);
    if (payment) result.push(payment);
  }
  if (rules.enabled.cashGap) {
    const accounts = plan.types.flatMap((type) =>
      type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
    );
    const gap = project(
      accounts,
      plan.operations.map(coreOperation),
      today,
      2,
      today,
      'free',
      coreEnvelopes(plan.envelopes),
    )
      .slice(0, rules.daysAhead + 1)
      .find((item) => BigInt(item.freeLow) < 0n);
    if (gap)
      result.push({
        type: 'cashGap',
        cardKey:
          active.find((c) => c.type === 'cashGap')?.cardKey ??
          notificationCardKey({ kind: 'gap', portfolioId, episodeId: randomUUID() }),
        importance: gap.date === day ? 'critical' : 'important',
        date: gap.date,
        remaining: -BigInt(gap.freeLow),
        operationId: null,
        accountId: null,
        reason: null,
        assigned: false,
      });
  }
  if (rules.enabled.credit) {
    for (const type of plan.types) {
      if (type.base !== 'CREDIT') continue;
      for (const account of type.accounts) {
        if (account.archivedOn || account.credit == null) continue;
        const report = await CreditReport.report(tx, portfolioId, account, today);
        const bill = report.bills.find((item) => BigInt(item.paid) < BigInt(item.amount));
        const accountId = account.id;
        for (const reason of new Set(report.alerts)) {
          if (rules.creditReasons?.[reason] === false) continue;
          result.push({
            type: 'credit',
            cardKey:
              active.find((c) => c.type === 'credit' && c.accountId === accountId && c.reason === reason)
                ?.cardKey ??
              notificationCardKey({ kind: 'credit', portfolioId, accountId, reason, episodeId: randomUUID() }),
            importance: reason === 'OVERDUE' || reason === 'BLOCK' ? 'critical' : 'important',
            date: bill?.due ?? null,
            remaining: bill ? BigInt(bill.amount) - BigInt(bill.paid) : null,
            operationId: null,
            accountId,
            reason,
            assigned: false,
          });
        }
      }
    }
  }
  return result;
}

async function reconcile(
  tx: Tx,
  portfolioId: string,
  userId: string,
  sourceVersion: number,
  now: Date,
  active: Notification[],
  current: Signal[],
  plan: Plan | null,
) {
  const previous = new Map(active.map((c) => [c.cardKey, c]));
  const missing = current
    .filter((s) => (s.operationId || s.informational) && !previous.has(s.cardKey))
    .map((s) => s.cardKey);
  if (missing.length) {
    const archived = await tx.notification.findMany({ where: { userId, portfolioId, cardKey: { in: missing } } });
    for (const card of archived) previous.set(card.cardKey, card);
  }
  async function persist(
    old: Notification | undefined,
    data: Pick<Notification, 'type' | 'status' | 'cardKey' | 'importance'> &
      Partial<Pick<Notification, 'placement' | 'snoozedUntil' | 'readAt' | 'remaining'>>,
  ) {
    const version = (old?.version ?? 0) + 1;
    if (old)
      await tx.notificationEvent.updateMany({
        where: { notificationId: old.id, expiresAt: null },
        data: { expiresAt: now },
      });
    const change = {
      ...data,
      version,
      sourceVersion,
      updatedAt: now,
      events: {
        create: {
          type: data.type,
          status: data.status,
          externalManaged: true,
          source: data.cardKey,
          sourceVersion,
          version,
          occurredAt: now,
        },
      },
    };
    if (old) await tx.notification.update({ where: { id: old.id, version: old.version }, data: change });
    else await tx.notification.create({ data: { ...change, userId, portfolioId } });
  }
  const snoozes = current.length ? await activeSnoozes(tx, userId, now) : [];
  for (const signal of current) {
    const old = previous.get(signal.cardKey);
    previous.delete(signal.cardKey);
    const { notify, informational, ...fields } = signal;
    if (informational) {
      if (!old) await persist(undefined, { ...fields, status: 'informational' });
      continue;
    }
    if (fields.signal) {
      const expired = old?.snoozedUntil && old.snoozedUntil <= now;
      const wake = expired || (notify && old?.placement !== 'snoozed');
      if (
        !old ||
        wake ||
        old.date !== fields.date ||
        old.type !== fields.type ||
        old.remaining !== fields.remaining ||
        !isDeepStrictEqual(fields.signal, old.signal)
      ) {
        await persist(old, {
          ...fields,
          status: 'active',
          ...(wake ? { placement: 'inbox', readAt: null, snoozedUntil: null } : {}),
        });
      }
      continue;
    }
    const change = old ? cardTransition(old, fields, now) : { ...fields, status: 'active' };
    const snooze = snoozes.find((s) => matchesSource({ ...signal, portfolioId }, s.dedupeKey));
    if (snooze && old?.snoozedUntil?.getTime() !== snooze.until.getTime())
      await persist(old, { ...fields, status: 'active', placement: 'snoozed', snoozedUntil: snooze.until });
    else if (change) await persist(old, change);
  }
  const operations = new Map(plan?.operations.map((row) => [row.id, row]));
  for (const card of previous.values()) {
    const row = card.operationId ? operations.get(card.operationId) : undefined;
    let status = plan ? 'completed' : 'stale';
    if (card.operationId && plan) {
      if (!row || row.cancelled) status = 'cancelled';
      else if (progressOf(row).outstanding > 0n) status = 'stale';
    }
    await persist(card, {
      cardKey: card.cardKey,
      type: card.type,
      importance: card.importance,
      status,
      placement: 'archive',
      snoozedUntil: null,
      ...(status === 'completed' && !card.signal ? { remaining: 0n } : {}),
    });
  }
}

// Вызывается внутри одной транзакции. Блокировка совпадает с порядком блокировок writePortfolio.
export async function recalculateFinancialNotifications(tx: Tx, input: Recalculation) {
  const { portfolioId, now, sourceVersion, rulesFor } = input;
  const portfolio = await lock(tx, portfolioId);
  if (!portfolio) return false;
  const job = await tx.notificationJob.findUnique({ where: { portfolioId } });
  if (sourceVersion !== undefined && (!job?.pending || job.sourceVersion !== sourceVersion)) return false;
  if (input.calendarCutoff && (job?.pending || (job?.calculatedAt && job.calculatedAt > input.calendarCutoff)))
    return false;
  if (job?.calculatedAt && job.calculatedAt > now) return false;
  const version = job?.sourceVersion ?? 1;
  const members = await tx.membership.findMany({ where: { portfolioId }, select: { userId: true, role: true } });
  const roles = new Map<string, string>(members.map((m) => [m.userId, m.role]));
  roles.set(portfolio.ownerId, 'OWNER');
  const users = await tx.user.findMany({
    where: { id: { in: [...roles.keys()] }, status: 'ACTIVE' },
    select: { id: true, timezone: true, notificationSettings: { select: { preferences: true, schedule: true } } },
  });
  const financial = {
    portfolioId,
    type: {
      in: ['upcoming', 'dueToday', 'overdue', 'assigned', 'credit', 'cashGap', ...Object.keys(financialCategories)],
    },
  };
  const recipients = users.map((u) => u.id);
  if (input.transport)
    await cancelJobs(tx, {
      ...financial,
      ...(!portfolio.archived && !portfolio.purgeAt && { userId: { notIn: recipients } }),
    });
  await tx.notificationSignalState.deleteMany({
    where: { portfolioId, ...(!portfolio.archived && !portfolio.purgeAt && { userId: { notIn: recipients } }) },
  });
  await tx.notification.deleteMany({ where: { ...financial, userId: { notIn: recipients } } });
  const active = await tx.notification.findMany({ where: { ...financial, status: 'active' } });
  const plan =
    portfolio.archived || portfolio.purgeAt
      ? null
      : await tx.portfolio.findUniqueOrThrow({ where: { id: portfolioId }, select: planSelect });
  for (const user of users) {
    const cards = active.filter((c) => c.userId === user.id);
    const schedule = readSchedule(user.notificationSettings?.schedule);
    const preferences = preferencesSchema.parse(user.notificationSettings?.preferences ?? []);
    const current = plan
      ? await signals(
          tx,
          portfolioId,
          plan,
          cards,
          user.id,
          roles.get(user.id) !== 'VIEWER',
          user.timezone,
          now,
          await rulesFor(user.id, user.timezone, preferences, schedule),
        )
      : [];
    if (plan) {
      const events = await financialSignals(
        tx,
        plan,
        user.id,
        version,
        roles.get(user.id) !== 'VIEWER',
        { portfolioId, now, timezone: user.timezone, preferences, schedule },
        input.transport,
        (rules) =>
          signals(tx, portfolioId, plan, [], user.id, roles.get(user.id) !== 'VIEWER', user.timezone, now, rules),
      );
      for (const event of events) current.push({ ...event, reason: null, assigned: false });
    }
    await reconcile(tx, portfolioId, user.id, version, now, cards, current, plan);
  }
  const done = { pending: false, calculatedAt: now };
  await tx.notificationJob.upsert({ where: { portfolioId }, create: { portfolioId, ...done }, update: done });
  return true;
}
