import { reserveExternal, prepareExternal, recordExternal } from './telegram-external.js';
import { channelHealth } from './channel-health.js';
import { recordAttempt } from './notification-deliveries.js';
import { matchesSource } from './telegram-snooze.js';
import { Logger } from '@nestjs/common';
import { project, toDateOnly } from '@mintyflow/core';
import { coreAccount, coreOperation } from './core-adapters.js';
import type { Database } from './database.js';
import { accessible } from './portfolio-access.js';
import { operationQuery, typeQuery } from './accounts.js';
import { envelopeSelect, coreEnvelopes } from './envelopes.js';
import { CreditReport } from './credit/index.js';
import { randomUUID } from 'node:crypto';
import {
  notificationTypeSchema,
  type NotificationSettings,
  type NotificationType,
  type TelegramResultInput,
} from '@mintyflow/contracts';
import { notificationRules, type NotificationContext } from './notification-rules.js';
import { preferencesSchema } from './telegram-preferences.js';
import { botToken } from './telegram-config.js';
import { todayIn } from './timezone.js';
import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

function addDays(date: string, days: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}

function money(value: bigint) {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const fraction = digits.slice(-2);
  return (negative ? '−' : '') + whole + (fraction === '00' ? '' : ',' + fraction) + ' ₽';
}

const kindNames: Record<string, string> = {
  INCOME: 'Доход',
  EXPENSE: 'Расход',
  TRANSFER_OUT: 'Перевод',
  TRANSFER_IN: 'Перевод',
  FEE: 'Комиссия',
  INTEREST: 'Проценты',
  REFUND: 'Возврат',
  ADJUST_UP: 'Корректировка',
  ADJUST_DOWN: 'Корректировка',
};
const creditAlertsText: Record<string, string> = {
  PAYMENT: 'напоминание о платеже',
  GRACE: 'заканчивается льготный период',
  SHORT: 'не хватает средств на платёж',
  CAP: 'превышен лимит снятия без комиссии',
  LIMIT: 'заканчивается доступный лимит',
  BLOCK: 'повторное снятие заблокировано',
  CHANGE: 'план погашения изменился',
  OVERDUE: 'платёж просрочен',
};

type Rule = NotificationSettings['effective'][number];
const minimal = 'В MintyFlow есть важное уведомление';
function disclose(
  rule: Rule,
  title: string,
  fields: Partial<Record<'amount' | 'account' | 'portfolio' | 'operation' | 'participant', string>>,
) {
  if (rule.values.privacy === 'minimal') return minimal;
  return [title, ...(rule.values.details ?? []).map((key) => fields[key])].filter(Boolean).join('\n');
}

type DeliveryData = {
  userId: string;
  portfolioId: string;
  operationId: string | null;
  confirmable: boolean;
  chatId: string;
  kind: string;
  dedupeKey: string;
  text: string;
};

type OpenOperation = {
  id: string;
  kind: string;
  name: string;
  due: string;
  group: string | null;
  creditKey: string | null;
  accountId: string | null;
  payerId: string | null;
  amount: bigint;
  closed: boolean;
  cancelled: boolean;
  payments: { amount: bigint }[];
};

function confirmableOperation(row: OpenOperation, canWrite: boolean) {
  return (
    canWrite &&
    (row.kind === 'INCOME' || row.kind === 'EXPENSE') &&
    row.accountId !== null &&
    row.group === null &&
    row.creditKey === null &&
    outstanding(row) > 0n
  );
}

function outstanding(row: OpenOperation) {
  const paid = row.payments.reduce((sum, payment) => sum + payment.amount, 0n);
  return row.closed || row.cancelled || paid >= row.amount ? 0n : row.amount - paid;
}

function reminderKey(
  kind: 'upcoming' | 'overdue' | 'dueToday' | 'assigned',
  userId: string,
  portfolioId: string,
  row: OpenOperation,
  paid: bigint,
  payer: boolean,
) {
  const base = `${kind}:${userId}:${portfolioId}:${row.id}:${row.due}`;
  return payer ? `payer:${base}:${paid}` : base;
}

async function portfolioDeliveries(
  tx: Tx,
  userId: string,
  chatId: string,
  portfolio: { id: string; name: string },
  context: NotificationContext,
  day: string,
  canWrite: boolean,
  only?: string,
): Promise<DeliveryData[]> {
  const { resolve } = notificationRules(context);
  const rule = (type: NotificationType) => resolve(type, 'telegram');
  const deliveries: DeliveryData[] = [];
  const base = { userId, portfolioId: portfolio.id, chatId };

  function push(
    data: Pick<DeliveryData, 'kind' | 'dedupeKey' | 'text'> &
      Partial<Pick<DeliveryData, 'operationId' | 'confirmable'>>,
  ) {
    deliveries.push({
      ...base,
      operationId: data.operationId ?? null,
      confirmable: data.confirmable ?? false,
      kind: data.kind,
      dedupeKey: data.dedupeKey,
      text: data.text,
    });
  }

  const upcoming = rule('upcoming');
  const overdue = rule('overdue');
  const today = rule('dueToday');
  const assigned = rule('assigned');
  if (
    only !== 'cashGap' &&
    only !== 'credit' &&
    [upcoming, overdue, today, assigned].some((r) => r.mode === 'immediate')
  ) {
    const operations = await tx.operation.findMany({
      where: {
        portfolioId: portfolio.id,
        purgeAt: null,
        suspended: false,
        closed: false,
        cancelled: false,
        creditKey: null,
      },
      select: {
        id: true,
        kind: true,
        name: true,
        due: true,
        group: true,
        creditKey: true,
        accountId: true,
        payerId: true,
        amount: true,
        closed: true,
        cancelled: true,
        payments: { select: { amount: true } },
      },
      orderBy: [{ due: 'asc' }, { position: 'asc' }],
    });
    const representatives = new Map<string, OpenOperation>();
    for (const row of operations) {
      if (outstanding(row) <= 0n) continue;
      const key = row.group ?? row.id;
      const current = representatives.get(key);
      if (!current || (row.kind === 'TRANSFER_OUT' && current.kind !== 'TRANSFER_OUT'))
        representatives.set(key, row);
    }
    const open = [...representatives.values()];
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: context.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(context.now);
    const titles = {
      upcoming: 'Скоро платёж',
      overdue: 'Просрочен платёж',
      assigned: 'Вы назначены ответственным',
      dueToday: 'Платёж сегодня',
    };
    for (const row of open) {
      const payer = row.kind === 'EXPENSE' && row.payerId === userId && canWrite;
      const allowed = (r: Rule) => r.mode === 'immediate' && (!r.values.onlyAssigned || payer);

      let kind: keyof typeof titles | undefined;
      if (row.due < day && allowed(overdue)) kind = 'overdue';
      else if (row.due === day && allowed(today)) {
        if (time < (today.values.dueTime ?? '09:00')) continue;
        kind = 'dueToday';
      } else if (row.due >= day && row.due <= addDays(day, upcoming.values.daysBefore!) && allowed(upcoming))
        kind = 'upcoming';
      else if (payer && allowed(assigned)) kind = 'assigned';
      if (!kind) continue;
      const remaining = outstanding(row);
      const title =
        payer && kind === 'upcoming'
          ? 'Ваш платёж'
          : payer && kind === 'overdue'
            ? 'Просрочен ваш платёж'
            : titles[kind];
      const r = rule(kind);
      push({
        kind,
        dedupeKey: reminderKey(kind, userId, portfolio.id, row, row.amount - remaining, payer),
        operationId: row.id,
        confirmable: confirmableOperation(row, canWrite) && r.values.details?.includes('operation') === true,
        text: disclose(r, title + ' · Срок: ' + row.due + (payer ? '\nВы указаны ответственным за оплату.' : ''), {
          portfolio: portfolio.name,
          operation: row.name || kindNames[row.kind] || 'Платёж',
          amount: money(remaining),
        }),
      });
    }
  }
  const gapRule = rule('cashGap');
  if ((!only || only === 'cashGap') && gapRule.mode === 'immediate') {
    const data = await tx.portfolio.findFirst({
      where: { id: portfolio.id },
      select: {
        types: typeQuery,
        operations: operationQuery,
        envelopes: { select: envelopeSelect },
      },
    });
    if (data) {
      const accounts = data.types.flatMap((type) =>
        type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
      );
      const days = project(
        accounts,
        data.operations.map(coreOperation),
        toDateOnly(day),
        2,
        toDateOnly(day),
        'free',
        coreEnvelopes(data.envelopes),
      ).slice(0, gapRule.values.daysAhead! + 1);
      const gap = days.find((item) => BigInt(item.freeLow) < 0n);
      if (gap) {
        const deficit = -BigInt(gap.freeLow);
        push({
          kind: 'cashGap',
          dedupeKey: `cashGap:${userId}:${portfolio.id}:${gap.date}`,
          text: disclose(gapRule, 'Кассовый разрыв · ' + gap.date, {
            portfolio: portfolio.name,
            amount: 'не хватит ' + money(deficit),
          }),
        });
      }
    }
  }
  const creditRule = rule('credit');
  if ((!only || only === 'credit') && creditRule.mode === 'immediate') {
    const cards = await tx.account.findMany({
      where: { archivedOn: null, type: { base: 'CREDIT', portfolioId: portfolio.id } },
      orderBy: { id: 'asc' },
    });
    for (const card of cards) {
      if (card.credit == null) continue;
      const report = await CreditReport.report(tx, portfolio.id, card, toDateOnly(day));
      const bill = report.bills.find((item) => BigInt(item.paid) < BigInt(item.amount));
      const due = bill?.due ?? day.slice(0, 7);
      const creditReasons: Partial<Record<string, boolean>> = creditRule.values.creditReasons ?? {};
      for (const alert of report.alerts) {
        if (creditReasons[alert] === false) continue;
        const label = creditAlertsText[alert];
        if (!label) continue;
        const remaining = bill ? BigInt(bill.amount) - BigInt(bill.paid) : 0n;
        push({
          kind: 'credit',
          dedupeKey: `credit:${userId}:${portfolio.id}:${card.id}:${alert}:${alert === 'CHANGE' ? day : due}`,
          text: disclose(creditRule, 'Кредитный счёт · ' + label + (bill ? ' · ' + bill.due : ''), {
            portfolio: portfolio.name,
            account: card.name,
            ...(bill && { amount: money(remaining) }),
          }),
        });
      }
    }
  }
  return deliveries;
}

function contextFor(
  user: { timezone: string; notificationSettings: { preferences: Prisma.JsonValue } | null },
  now: Date,
): NotificationContext {
  return {
    timezone: user.timezone,
    now,
    preferences: preferencesSchema.parse(user.notificationSettings?.preferences ?? []),
    telegram: { available: !!botToken(), connected: true },
  };
}

const userSelect = {
  timezone: true,
  status: true,
  notificationSettings: { select: { preferences: true } },
} as const;
const portfolioSelect = (userId: string) =>
  ({ id: true, name: true, ownerId: true, members: { where: { userId }, select: { role: true } } }) as const;

export async function generateDeliveries(db: Database, now = new Date(), recipient?: string) {
  if (!botToken()) return;
  const accounts = await db.telegramAccount.findMany({
    where: {
      ...(recipient && { userId: recipient }),
      botState: 'OK',
      user: { status: 'ACTIVE', telegramSettings: { enabled: true } },
    },
    select: { userId: true, chatId: true, user: { select: userSelect } },
  });
  for (const { userId, chatId, user } of accounts) {
    try {
      const context = contextFor(user, now);
      const day = todayIn(user.timezone, now);
      await db.$transaction(
        async (tx) => {
          const portfolios = await tx.portfolio.findMany({
            where: { ...accessible(userId), archived: false },
            select: portfolioSelect(userId),
          });
          await tx.telegramSnooze.deleteMany({ where: { userId, until: { lte: day } } });
          const snoozes = await tx.telegramSnooze.findMany({ where: { userId } });
          const cards = await tx.notification.findMany({
            where: { userId, status: 'active', placement: 'snoozed', snoozedUntil: { gt: now } },
          });
          for (const portfolio of portfolios) {
            const canWrite = portfolio.ownerId === userId || portfolio.members[0]?.role === 'MANAGER';
            const rows = await portfolioDeliveries(
              tx,
              userId,
              chatId,
              portfolio,
              { ...context, portfolioId: portfolio.id },
              day,
              canWrite,
            );
            const fresh = rows.filter(
              (r) =>
                !snoozes.some((s) => s.dedupeKey === r.dedupeKey) &&
                !cards.some((c) => matchesSource(c, r.dedupeKey)),
            );
            if (fresh.length)
              await tx.telegramDelivery.createMany({
                data: fresh.map((r) => ({ ...r, text: minimal })),
                skipDuplicates: true,
              });
          }
        },
        { timeout: 20000 },
      );
    } catch (error) {
      Logger.error(
        'Не удалось подготовить Telegram-уведомления',
        error instanceof Error ? error.name : 'Error',
        'TelegramDelivery',
      );
    }
  }
}

const unknown = 'Результат отправки неизвестен';
const lease = 120000;
export async function reserveDeliveries(db: Database, limit: number, now = new Date(), recipient?: string) {
  // Истёкшую бронь можно забрать. После выдачи текста отправитель уже мог обратиться к Telegram.
  await db.$transaction(async (tx) => {
    const expired = await tx.telegramDelivery.updateManyAndReturn({
      where: { ...(recipient && { userId: recipient }), status: 'SENDING', lockedUntil: { lte: now } },
      data: { status: 'UNKNOWN', error: unknown, lockedUntil: null },
      select: { id: true, userId: true, sequence: true },
    });
    for (const row of expired)
      await recordAttempt(tx, {
        userId: row.userId,
        deliveryId: row.id,
        channel: 'telegram',
        attempt: row.sequence,
        status: 'unknown',
        reason: 'uncertain',
        at: now,
      });
  });
  const pending = await db.telegramDelivery.findMany({
    where: {
      ...(recipient && { userId: recipient }),
      OR: [
        { status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        { status: 'RESERVED', lockedUntil: { lte: now } },
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { id: true, status: true, reservation: true },
  });
  const reservations: string[] = [];
  for (const item of pending) {
    const reservation = randomUUID();
    const result = await db.telegramDelivery.updateMany({
      where: item,
      data: { status: 'RESERVED', reservation, lockedUntil: new Date(now.getTime() + lease) },
    });
    if (result.count) reservations.push(reservation);
  }
  if (reservations.length < limit)
    reservations.push(...(await reserveExternal(db, limit - reservations.length, now, recipient)));
  return reservations;
}

export async function prepareDelivery(db: Database, reservation: string, now = new Date(), legacy = false) {
  return db.$transaction(
    async (tx) => {
      const item = await tx.telegramDelivery.findFirst({
        where: { reservation, status: 'RESERVED', lockedUntil: { gt: now } },
      });
      if (!item) return prepareExternal(tx, reservation, now, legacy);
      const { userId, chatId, kind, portfolioId, operationId, id, dedupeKey } = item;
      const where = { id, reservation, status: 'RESERVED' };
      const attempt = { userId, deliveryId: id, attempt: item.sequence + 1, channel: 'telegram' as const, at: now };
      async function stop(wait = false) {
        const stopped = await tx.telegramDelivery.updateMany({
          where,
          data: {
            status: wait ? 'PENDING' : 'CANCELLED',
            lockedUntil: null,
            reservation: null,
            nextAttemptAt: wait ? new Date(now.getTime() + 60000) : null,
            ...(!wait && { text: minimal }),
          },
        });
        if (stopped.count && !wait)
          await recordAttempt(tx, { ...attempt, status: 'cancelled', reason: 'inactive' });
      }
      const link = await tx.telegramAccount.findFirst({
        where: { userId, chatId, user: { status: 'ACTIVE' } },
        include: { user: { select: userSelect } },
      });
      if (!link || link.chatId !== link.telegramId) return stop();
      if (link.botState !== 'OK' || !botToken()) return stop(true);
      let text = item.text;
      let confirmable = false;
      let disclosePortfolio = false;
      let discloseOperation = false;
      if (kind !== 'test') {
        const context = { ...contextFor(link.user, now), ...(portfolioId && { portfolioId }) };
        const type = notificationTypeSchema.safeParse(kind);
        if (!type.success) return stop();
        const rule = notificationRules(context).resolve(type.data, 'telegram');
        disclosePortfolio = rule.values.details?.includes('portfolio') === true;
        discloseOperation = rule.values.details?.includes('operation') === true;
        if (rule.mode === 'off') return stop(rule.reasons.every((r) => r === 'quietHours' || r === 'paused'));
        const day = todayIn(link.user.timezone, now);
        const snooze = await tx.telegramSnooze.findUnique({ where: { userId_dedupeKey: { userId, dedupeKey } } });
        if (snooze && snooze.until > day) return stop(true);
        if (kind === 'invitation') {
          const invitationId = dedupeKey.split(':')[2];
          if (
            !invitationId ||
            !(await tx.invitation.findFirst({
              where: {
                id: invitationId,
                recipientId: userId,
                expiresAt: { gt: now },
                portfolio: {
                  archived: false,
                  purgeAt: null,
                  ownerId: { not: userId },
                  members: { none: { userId } },
                },
              },
            }))
          )
            return stop();
          if (
            await tx.notification.findFirst({
              where: { userId, type: kind, reason: invitationId, placement: 'snoozed', snoozedUntil: { gt: now } },
            })
          )
            return stop(true);
          text = minimal;
        } else if (kind === 'accessRevoked') text = minimal;
        else if (kind === 'portfolioDeleted') text = 'Портфель, к которому у вас был доступ, удалён.';
        else {
          if (!portfolioId) return stop();
          const portfolio = await tx.portfolio.findFirst({
            where: {
              id: portfolioId,
              ...accessible(userId),
              ...(kind === 'ownership' ? { ownerId: userId } : { archived: false }),
            },
            select: portfolioSelect(userId),
          });
          if (!portfolio) return stop();
          if (kind === 'roleChanged')
            text = disclose(rule, 'Изменились права доступа', { portfolio: portfolio.name });
          else if (kind === 'ownership') {
            text = disclose(rule, 'Портфель передан вам', {
              portfolio: portfolio.name,
              ...(rule.values.details?.includes('portfolio') &&
                rule.values.details.includes('participant') && {
                  participant: item.text.slice(item.text.indexOf('\n') + 1),
                }),
            });
          } else {
            const cards = await tx.notification.findMany({
              where: { userId, portfolioId, status: 'active', placement: 'snoozed', snoozedUntil: { gt: now } },
            });
            if (cards.some((c) => matchesSource(c, dedupeKey))) return stop(true);
            const canWrite = portfolio.ownerId === userId || portfolio.members[0]?.role === 'MANAGER';
            const fresh = (
              await portfolioDeliveries(tx, userId, chatId, portfolio, context, day, canWrite, kind)
            ).find((r) => r.dedupeKey === dedupeKey && r.operationId === operationId);
            if (!fresh) return stop();
            text = fresh.text;
            confirmable = fresh.confirmable;
          }
        }
      }
      const updated = await tx.telegramDelivery.updateMany({
        where,
        data: {
          status: 'SENDING',
          sequence: { increment: 1 },
          ...(legacy && { reservation: null }),
          lockedUntil: new Date(now.getTime() + lease),
          confirmable,
        },
      });
      if (updated.count) await recordAttempt(tx, { ...attempt, status: 'processing', reason: null });
      if (updated.count)
        return {
          id,
          chatId,
          kind,
          text,
          portfolioId: disclosePortfolio ? portfolioId : null,
          operationId: discloseOperation ? operationId : null,
          confirmable,
        };
    },
    { timeout: 20000 },
  );
}

export async function claimDeliveries(db: Database, limit: number) {
  const messages = [];
  for (const token of await reserveDeliveries(db, limit)) {
    const message = await prepareDelivery(db, token, new Date(), true);
    if (message) messages.push(message);
  }
  return messages;
}

export async function recordDelivery(db: Database, input: TelegramResultInput, now = new Date()) {
  const { id, ok, permanent, retryAfter } = input;
  return db.$transaction(async (tx) => {
    const delivery = await tx.telegramDelivery.findFirst({
      where: { id, status: 'SENDING', reservation: input.reservation ?? null },
    });
    if (!delivery) return recordExternal(tx, input);
    const { userId, chatId, reservation } = delivery;
    const delay = [60, 300, 1800][delivery.attempts];
    const blocked = /blocked|deactivated|chat not found|chat_write_forbidden|forbidden/i.test(input.error ?? '');
    const uncertain =
      input.unknown || /timeout|network|ECONNRESET|fetch failed|socket|aborted/i.test(input.error ?? '');
    const status = ok ? 'SENT' : uncertain ? 'UNKNOWN' : permanent || blocked || !delay ? 'FAILED' : 'PENDING';
    const error = ok
      ? null
      : uncertain
        ? unknown
        : blocked
          ? 'Telegram: bot was blocked'
          : 'Telegram отклонил сообщение';
    const result = await tx.telegramDelivery.updateMany({
      where: { id, status: 'SENDING', reservation },
      data: {
        status,
        error,
        lockedUntil: null,
        attempts: { increment: 1 },
        sentAt: ok ? now : null,
        nextAttemptAt:
          status === 'PENDING' ? new Date(now.getTime() + Math.max(delay!, retryAfter ?? 0) * 1000) : null,
      },
    });
    if (!result.count) return;
    await recordAttempt(tx, {
      userId,
      deliveryId: id,
      attempt: delivery.sequence,
      channel: 'telegram',
      at: now,
      status: ok ? 'accepted' : uncertain ? 'unknown' : 'failed',
      reason: ok
        ? null
        : uncertain
          ? 'uncertain'
          : blocked
            ? 'blocked'
            : status === 'PENDING'
              ? 'retry'
              : 'rejected',
    });
    if (status !== 'PENDING')
      await channelHealth(
        tx,
        userId,
        'telegram',
        id,
        ok ? 'accepted' : blocked ? 'blocked' : uncertain ? 'unknown' : 'failed',
        delivery.kind,
      );
    if (ok) await tx.telegramDelivery.updateMany({ where: { userId, status: 'FAILED' }, data: { error: null } });
    if (ok || blocked)
      await tx.telegramAccount.updateMany({
        where: { userId, chatId },
        data: { botState: ok ? 'OK' : 'BLOCKED', lastBotError: error, lastBotCheckAt: now },
      });
  });
}
