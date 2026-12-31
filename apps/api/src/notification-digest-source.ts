import { fxSchema, notificationCategories, notificationTypeSchema } from '@mintyflow/contracts';
import { startOfLocalDay } from './audit-time.js';
import { progressOf } from './core-adapters.js';
import type { Prisma } from './generated/prisma/client.js';
import { planSections, type DigestItem, type DigestSource } from './notification-digest.js';
import { shiftDate, type DigestInterval } from './notification-digest-time.js';

const operationSelect = {
  id: true,
  kind: true,
  due: true,
  amount: true,
  closed: true,
  cancelled: true,
  accountId: true,
  creditKey: true,
  payments: { select: { id: true, date: true, amount: true, accountId: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.OperationSelect;
type Operation = Prisma.OperationGetPayload<{ select: typeof operationSelect }>;

const accountSelect = { id: true, currency: true, fx: true, archivedOn: true };
type Account = Prisma.AccountGetPayload<{ select: typeof accountSelect }>;

function accountBook(account: Account) {
  const book = account.currency === 'RUB' ? null : fxSchema.parse(account.fx);
  return {
    currency: account.currency,
    archivedOn: account.archivedOn,
    entries: new Map(book?.entries.map((entry) => [entry.id, BigInt(entry.minor)])),
    plans: new Map(book?.plans?.map((plan) => [plan.id, BigInt(plan.minor)])),
  };
}

export function digestOperations(
  portfolioId: string,
  interval: DigestInterval,
  accounts: Account[],
  operations: Operation[],
) {
  const books = new Map(accounts.map((account) => [account.id, accountBook(account)]));
  const result: DigestItem[] = [];
  for (const op of operations) {
    const { id, kind: type, due } = op;
    if (['INCOME', 'EXPENSE', 'INTEREST', 'FEE', 'REFUND'].includes(type)) {
      for (const payment of op.payments) {
        if (payment.date < interval.from || payment.date >= interval.date) continue;
        const book = books.get(payment.accountId);
        if (!book) continue;
        const { currency } = book;
        const native = currency === 'RUB' ? payment.amount : book.entries.get(id);
        if (native === undefined) continue;
        const amount = native < 0n ? -native : native;
        result.push({
          portfolioId,
          id: payment.id,
          type,
          date: payment.date,
          importance: 'normal',
          section: type === 'INCOME' ? 'income' : 'expenses',
          money: { currency, minor: type === 'REFUND' ? -amount : amount },
        });
      }
    }
    if (op.creditKey !== null || !['INCOME', 'EXPENSE', 'TRANSFER_OUT', 'INTEREST', 'FEE'].includes(type)) continue;
    const book = op.accountId ? books.get(op.accountId) : undefined;
    if ((op.accountId && !book) || (book?.archivedOn && book.archivedOn <= interval.date)) continue;
    const currency = book?.currency ?? 'RUB';
    // Валютный план исполняется целиком, после чего исчезает из fx.plans.
    const minor = currency === 'RUB' ? progressOf(op).outstanding : book?.plans.get(id);
    if (op.closed || op.cancelled || minor === undefined || minor <= 0n) continue;
    const sections = planSections(due, interval.date);
    if (due < interval.date && type !== 'INCOME') sections.push('debts');
    for (const section of sections)
      result.push({
        portfolioId,
        id,
        type,
        date: due,
        section,
        money: { currency, minor },
        importance: section === 'debts' ? 'critical' : 'normal',
      });
  }
  return result;
}

function signalSection(type: string) {
  const parsed = notificationTypeSchema.safeParse(type);
  if (!parsed.success) return;
  const category = notificationCategories[parsed.data];
  if (category === 'budget') return 'budgets';
  if (category === 'goals') return 'goals';
  if (category === 'credit' || category === 'forecast') return 'risks';
}

export type DigestReadInput = {
  userId: string;
  portfolioIds: readonly string[];
  interval: DigestInterval;
  timezone: string;
};
export function digestAccess(userId: string, portfolioIds: readonly string[]) {
  return {
    ...(portfolioIds.length && { id: { in: [...portfolioIds] } }),
    archived: false,
    purgeAt: null,
    OR: [
      { owner: { id: userId, status: 'ACTIVE' } },
      { members: { some: { userId, user: { status: 'ACTIVE' } } } },
    ],
  } satisfies Prisma.PortfolioWhereInput;
}

function digestQuery(input: DigestReadInput) {
  const { userId, portfolioIds, interval, timezone } = input;
  return {
    where: digestAccess(userId, portfolioIds),
    orderBy: { id: 'asc' },
    select: {
      id: true,
      types: { select: { accounts: { select: accountSelect } } },
      operations: {
        where: {
          purgeAt: null,
          suspended: false,
          OR: [
            { closed: false, cancelled: false, due: { lt: shiftDate(interval.date, 7) } },
            { payments: { some: { date: { gte: interval.from, lt: interval.date } } } },
          ],
        },
        orderBy: [{ due: 'asc' }, { id: 'asc' }],
        select: operationSelect,
      },
      notifications: {
        where: {
          userId,
          OR: [
            { status: 'active' },
            {
              status: 'informational',
              updatedAt: {
                gte: startOfLocalDay(interval.from, timezone),
                lt: startOfLocalDay(interval.date, timezone),
              },
            },
          ],
        },
        orderBy: { id: 'asc' },
        select: { id: true, type: true, date: true, importance: true },
      },
    },
  } satisfies Prisma.PortfolioFindManyArgs;
}

type Query = ReturnType<typeof digestQuery>;
type Reader = { portfolio: { findMany: (query: Query) => Promise<Prisma.PortfolioGetPayload<Query>[]> } };
/** Вызывать при сборке в транзакции получателя. Повторно проверить права перед доставкой. */
export async function readDigestSource(tx: Reader, input: DigestReadInput): Promise<DigestSource> {
  const portfolios = await tx.portfolio.findMany(digestQuery(input));
  const { interval } = input;
  const items: DigestItem[] = [];
  for (const portfolio of portfolios) {
    const { id: portfolioId, types, operations, notifications } = portfolio;
    for (const item of digestOperations(
      portfolioId,
      interval,
      types.flatMap((t) => t.accounts),
      operations,
    ))
      items.push(item);
    for (const { id, type, date, importance } of notifications) {
      const section = signalSection(type);
      if (!section) continue;
      if (
        importance === 'critical' ||
        importance === 'important' ||
        importance === 'normal' ||
        importance === 'info'
      )
        items.push({ portfolioId, id, type, date, importance, section });
    }
  }
  return { accessiblePortfolioIds: portfolios.map((p) => p.id), items };
}
