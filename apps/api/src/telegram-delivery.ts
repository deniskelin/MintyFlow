import { Logger } from '@nestjs/common';
import { project, toDateOnly } from '@mintyflow/core';
import { coreAccount, coreOperation } from './core-adapters.js';
import type { Database } from './database.js';
import { accessible } from './portfolio-access.js';
import { operationQuery, typeQuery } from './accounts.js';
import { coreEnvelopes } from './envelopes.js';
import { CreditReport } from './credit/index.js';
import { mergeEvents, type NotificationEvents } from './telegram-config.js';
import { quietNow, todayIn } from './timezone.js';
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

function eventEnabled(events: NotificationEvents, kind: string) {
  return kind in events && events[kind as keyof NotificationEvents].enabled;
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
  kind: 'upcoming' | 'overdue',
  userId: string,
  portfolioId: string,
  row: OpenOperation,
  paid: bigint,
  payer: boolean,
) {
  const base = `${kind}:${userId}:${portfolioId}:${row.id}:${row.due}`;
  return payer ? `payer:${base}:${paid}` : base;
}

function reminderText(
  kind: 'upcoming' | 'overdue',
  portfolioName: string,
  row: OpenOperation,
  remaining: bigint,
  payer: boolean,
) {
  const title = row.name || kindNames[row.kind] || 'Платёж';
  const lines =
    kind === 'upcoming'
      ? [
          `${payer ? 'Ваш платёж' : 'Скоро платёж'} · «${portfolioName}»`,
          `${title} — ${money(remaining)}`,
          `Срок: ${row.due}`,
        ]
      : [
          `${payer ? 'Просрочен ваш платёж' : 'Просрочен платёж'} · «${portfolioName}»`,
          `${title} — ${money(remaining)}`,
          `Срок был: ${row.due}`,
        ];
  if (payer) lines.push('Вы указаны ответственным за оплату.');
  return lines.join('\n');
}

async function portfolioDeliveries(
  tx: Tx,
  userId: string,
  chatId: string,
  portfolio: { id: string; name: string },
  events: NotificationEvents,
  day: string,
  canWrite: boolean,
): Promise<DeliveryData[]> {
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
    if (!current || (row.kind === 'TRANSFER_OUT' && current.kind !== 'TRANSFER_OUT')) representatives.set(key, row);
  }
  const open = [...representatives.values()];
  const upcomingEnd = addDays(day, events.upcoming.daysBefore);
  if (events.upcoming.enabled) {
    for (const row of open) {
      if (row.due < day || row.due > upcomingEnd) continue;
      const remaining = outstanding(row);
      const payer = row.kind === 'EXPENSE' && row.payerId === userId && canWrite;
      const paid = row.payments.reduce((sum, payment) => sum + payment.amount, 0n);
      push({
        kind: 'upcoming',
        dedupeKey: reminderKey('upcoming', userId, portfolio.id, row, paid, payer),
        operationId: row.id,
        confirmable: confirmableOperation(row, canWrite),
        text: reminderText('upcoming', portfolio.name, row, remaining, payer),
      });
    }
  }
  if (events.overdue.enabled) {
    for (const row of open) {
      if (row.due >= day) continue;
      const remaining = outstanding(row);
      const payer = row.kind === 'EXPENSE' && row.payerId === userId && canWrite;
      const paid = row.payments.reduce((sum, payment) => sum + payment.amount, 0n);
      push({
        kind: 'overdue',
        dedupeKey: reminderKey('overdue', userId, portfolio.id, row, paid, payer),
        operationId: row.id,
        confirmable: confirmableOperation(row, canWrite),
        text: reminderText('overdue', portfolio.name, row, remaining, payer),
      });
    }
  }
  if (events.cashGap.enabled) {
    const data = await tx.portfolio.findFirst({
      where: { id: portfolio.id },
      select: {
        types: typeQuery,
        operations: operationQuery,
        envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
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
      ).slice(0, events.cashGap.daysAhead + 1);
      const gap = days.find((item) => BigInt(item.freeLow) < 0n);
      if (gap) {
        const deficit = -BigInt(gap.freeLow);
        push({
          kind: 'cashGap',
          dedupeKey: `cashGap:${userId}:${portfolio.id}:${gap.date}`,
          text: [
            `Кассовый разрыв · «${portfolio.name}»`,
            `${gap.date}: не хватит ${money(deficit)}`,
            'План можно поправить в календаре MintyFlow.',
          ].join('\n'),
        });
      }
    }
  }
  if (events.credit.enabled) {
    const cards = await tx.account.findMany({
      where: { archivedOn: null, type: { base: 'CREDIT', portfolioId: portfolio.id } },
      orderBy: { id: 'asc' },
    });
    for (const card of cards) {
      if (card.credit == null) continue;
      const report = await CreditReport.report(tx, portfolio.id, card, toDateOnly(day));
      const bill = report.bills.find((item) => BigInt(item.paid) < BigInt(item.amount));
      const due = bill?.due ?? day.slice(0, 7);
      for (const alert of report.alerts) {
        const label = creditAlertsText[alert];
        if (!label) continue;
        const remaining = bill ? BigInt(bill.amount) - BigInt(bill.paid) : 0n;
        const lines = [`Кредитный счёт · «${portfolio.name}»`, `${card.name}: ${label}`];
        if (bill) lines.push(`К ${bill.due}: ${money(remaining)}`);
        push({
          kind: 'credit',
          dedupeKey: `credit:${userId}:${portfolio.id}:${card.id}:${alert}:${alert === 'CHANGE' ? day : due}`,
          text: lines.join('\n'),
        });
      }
    }
  }
  return deliveries;
}

export async function generateDeliveries(db: Database, now = new Date()) {
  const accounts = await db.telegramAccount.findMany({
    where: { user: { status: 'ACTIVE' } },
    select: { userId: true, chatId: true },
  });
  for (const link of accounts) {
    const settings = await db.telegramSettings.findUnique({
      where: { userId: link.userId },
      include: { user: { select: { timezone: true } } },
    });
    if (!settings?.enabled) continue;
    const timezone = settings.user.timezone;
    if (quietNow(now, timezone, settings.quietStart, settings.quietEnd)) continue;
    const day = todayIn(timezone, now);
    const portfolios = await db.portfolio.findMany({
      where: { ...accessible(link.userId), archived: false },
      select: {
        id: true,
        name: true,
        ownerId: true,
        members: { where: { userId: link.userId }, select: { role: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (!portfolios.length) continue;
    const overrides = await db.telegramPortfolioSettings.findMany({ where: { userId: link.userId } });
    try {
      await db.$transaction(
        async (tx) => {
          await tx.telegramSnooze.deleteMany({
            where: { userId: link.userId, until: { lte: day } },
          });
          const snoozed = new Set(
            (
              await tx.telegramSnooze.findMany({
                where: { userId: link.userId },
                select: { dedupeKey: true },
              })
            ).map((item) => item.dedupeKey),
          );
          const deliveries: DeliveryData[] = [];
          for (const portfolio of portfolios) {
            const override = overrides.find((item) => item.portfolioId === portfolio.id);
            if (override && !override.enabled) continue;
            const events = mergeEvents(settings.events, override?.events);
            const canWrite = portfolio.ownerId === link.userId || portfolio.members[0]?.role === 'MANAGER';
            deliveries.push(
              ...(await portfolioDeliveries(tx, link.userId, link.chatId, portfolio, events, day, canWrite)),
            );
          }
          const fresh = deliveries.filter((item) => !snoozed.has(item.dedupeKey));
          if (fresh.length) await tx.telegramDelivery.createMany({ data: fresh, skipDuplicates: true });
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

export async function claimDeliveries(db: Database, limit = 50) {
  const now = new Date();
  await db.telegramDelivery.updateMany({
    where: { status: 'SENDING', lockedUntil: { lt: now } },
    data: { status: 'PENDING', lockedUntil: null },
  });
  const rows = await db.$transaction(async (tx) => {
    const pending = await tx.telegramDelivery.findMany({
      where: {
        status: 'PENDING',
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    if (!pending.length) return [];
    const claimed = [];
    const lockedUntil = new Date(now.getTime() + 120_000);
    for (const item of pending) {
      const link = await tx.telegramAccount.findUnique({
        where: { userId: item.userId },
        include: { user: { select: { status: true } } },
      });
      const portfolio = item.portfolioId
        ? await tx.portfolio.findFirst({
            where: {
              id: item.portfolioId,
              ...accessible(item.userId),
              ...(item.kind === 'ownership' ? { ownerId: item.userId } : { archived: false }),
            },
            select: {
              id: true,
              name: true,
              ownerId: true,
              members: { where: { userId: item.userId }, select: { role: true } },
            },
          })
        : null;
      const portfolioAllowed = !item.portfolioId || !!portfolio;
      if (!link || link.chatId !== item.chatId || link.user.status !== 'ACTIVE' || !portfolioAllowed) {
        await tx.telegramDelivery.updateMany({
          where: { id: item.id, status: 'PENDING' },
          data: { status: 'FAILED', error: 'Доступ или привязка изменились', lockedUntil: null },
        });
        continue;
      }
      const canWrite =
        !!portfolio && (portfolio.ownerId === item.userId || portfolio.members[0]?.role === 'MANAGER');
      // Настройки могли измениться между созданием доставки и её отправкой.
      const settings = await tx.telegramSettings.findUnique({
        where: { userId: item.userId },
        include: { user: { select: { timezone: true } } },
      });
      const override = item.portfolioId
        ? await tx.telegramPortfolioSettings.findUnique({
            where: { userId_portfolioId: { userId: item.userId, portfolioId: item.portfolioId } },
          })
        : null;
      const isTest = item.kind === 'test';
      const events = mergeEvents(settings?.events, override?.events);
      if (!isTest && (!settings?.enabled || (override && !override.enabled) || !eventEnabled(events, item.kind))) {
        await tx.telegramDelivery.deleteMany({ where: { id: item.id, status: 'PENDING' } });
        continue;
      }
      if (!isTest && settings && quietNow(now, settings.user.timezone, settings.quietStart, settings.quietEnd))
        continue;
      let reminder: { text: string; confirmable: boolean } | undefined;
      if (
        item.operationId &&
        item.portfolioId &&
        portfolio &&
        (item.kind === 'upcoming' || item.kind === 'overdue')
      ) {
        const operation = await tx.operation.findFirst({
          where: {
            id: item.operationId,
            portfolioId: item.portfolioId,
            suspended: false,
            purgeAt: null,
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
        });
        // Напоминание могло устареть после отмены, оплаты, переназначения или смены роли.
        if (!operation || operation.closed || operation.cancelled) {
          await tx.telegramDelivery.deleteMany({ where: { id: item.id, status: 'PENDING' } });
          continue;
        }
        if (operation.kind === 'EXPENSE' && !operation.group && !operation.creditKey) {
          const remaining = outstanding(operation);
          if (remaining <= 0n) {
            await tx.telegramDelivery.deleteMany({ where: { id: item.id, status: 'PENDING' } });
            continue;
          }
          const paid = operation.payments.reduce((sum, payment) => sum + payment.amount, 0n);
          const payer = operation.payerId === item.userId && canWrite;
          const expectedKey = reminderKey(item.kind, item.userId, item.portfolioId, operation, paid, payer);
          if (expectedKey !== item.dedupeKey) {
            await tx.telegramDelivery.deleteMany({ where: { id: item.id, status: 'PENDING' } });
            continue;
          }
          reminder = {
            text: reminderText(item.kind, portfolio.name, operation, remaining, payer),
            confirmable: confirmableOperation(operation, canWrite),
          };
        }
      }
      const updated = await tx.telegramDelivery.updateMany({
        where: { id: item.id, status: 'PENDING' },
        data: { status: 'SENDING', lockedUntil, ...(reminder ?? {}) },
      });
      if (updated.count) claimed.push(reminder ? { ...item, ...reminder } : item);
    }
    return claimed;
  });
  return rows.map(({ id, chatId, kind, text, portfolioId, operationId, confirmable }) => ({
    id,
    chatId,
    kind,
    text,
    portfolioId,
    operationId,
    confirmable,
  }));
}

export async function recordDelivery(db: Database, id: string, ok: boolean, error?: string, permanent = false) {
  const delivery = await db.telegramDelivery.findUnique({ where: { id } });
  if (!delivery || delivery.status === 'SENT' || delivery.status === 'FAILED') return { updated: false };
  const account = { userId: delivery.userId, chatId: delivery.chatId };
  if (ok) {
    const now = new Date();
    await db.$transaction([
      db.telegramDelivery.update({
        where: { id },
        data: { status: 'SENT', sentAt: now, lockedUntil: null, error: null },
      }),
      db.telegramDelivery.deleteMany({ where: { userId: delivery.userId, status: 'FAILED' } }),
      db.telegramAccount.updateMany({
        where: account,
        data: { botState: 'OK', lastBotError: null, lastBotCheckAt: now },
      }),
    ]);
    return { updated: true };
  }
  const attempts = delivery.attempts + 1;
  const failed = permanent || attempts >= 5;
  const detail = (error || 'Telegram API error').replace(/\s+/g, ' ').slice(0, 300);
  const blocked = /blocked|deactivated|chat not found|chat_write_forbidden|forbidden/i.test(detail);
  await db.$transaction([
    db.telegramDelivery.update({
      where: { id },
      data: {
        status: failed ? 'FAILED' : 'PENDING',
        attempts,
        error: detail,
        lockedUntil: null,
        nextAttemptAt: failed ? null : new Date(Date.now() + Math.min(3600, 60 * attempts) * 1000),
      },
    }),
    db.telegramAccount.updateMany({
      where: account,
      data: { botState: blocked ? 'BLOCKED' : 'FAILED', lastBotError: detail, lastBotCheckAt: new Date() },
    }),
  ]);
  return { updated: true };
}
