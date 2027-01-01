import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from './access.js';
import { authorLabel } from './authors.js';
import { balances, dateOnly, operationQuery, typeQuery } from './accounts.js';
import { calendarVersion as currentCalendar, portfolioScope, toDateOnly, type DateOnly } from '@mintyflow/core';
import { loanDraftSchema, type Portfolio as PortfolioView } from '@mintyflow/contracts';
import { envelopeTemplateSchema } from '@mintyflow/contracts';
import { coreEnvelopes, envelopeSelect, presentEnvelope } from './envelopes.js';
import { CreditReport } from './credit/index.js';
import { Database } from './database.js';
import { readIntro } from './intro.js';
import { storedRows } from './loan-projection.js';
import { balanceAt } from './operations.js';
import { ReadsPlan } from './plan-read.js';
import { accessible } from './portfolio-access.js';
import { Portfolio, PortfolioRead, type ReadPortfolioRequest } from './portfolio-request.js';
import { today as planningDay } from './schedule.js';
import { SeriesPlan } from './series/index.js';
import { TemplateStore } from './storage/collections.js';
import { PortfolioStorage } from './storage/portfolio.js';
import type { Prisma, User } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

export const portfolioSelection = () =>
  ({
    calendarVersion: true,
    calendarDismissed: true,
    calendarSeen: true,
    calendarChanges: true,
    ownerId: true,
    owner: {
      select: {
        id: true,
        email: true,
        status: true,
        telegramAccount: { select: { username: true } },
      },
    },
    archived: true,
    types: typeQuery,
    banks: {
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    },
    operations: operationQuery,
    envelopeTemplate: true,
    envelopes: {
      orderBy: [{ month: 'asc' }, { createdAt: 'asc' }],
      select: envelopeSelect,
    },
    series: {
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        revision: true,
        schedule: true,
        versions: true,
        pauses: true,
        operations: {
          where: { suspended: false, purgeAt: null, closed: false, payments: { none: {} } },
          orderBy: { slot: 'asc' },
          select: {
            slot: true,
            due: true,
            accountId: true,
            categoryId: true,
            comment: true,
            amount: true,
            payerId: true,
            exception: true,
            cancelled: true,
          },
        },
      },
    },
    templates: { orderBy: { name: 'asc' }, select: { id: true, name: true, data: true } },
    members: {
      select: {
        userId: true,
        role: true,
        welcomePending: true,
        user: {
          select: {
            email: true,
            status: true,
            telegramAccount: { select: { username: true } },
          },
        },
      },
    },
    _count: { select: { goals: true, invites: { where: { expiresAt: { gt: new Date() } } } } },
    id: true,
    name: true,
    color: true,
    icon: true,
    minimum: true,
    categories: {
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, archived: true, color: true, icon: true },
    },
  }) satisfies Prisma.PortfolioSelect;

export type PortfolioRow = Prisma.PortfolioGetPayload<{ select: ReturnType<typeof portfolioSelection> }>;
export type PortfolioLoanRules = NonNullable<PortfolioView['loanRules']>;

export async function loadLoanRules(tx: Tx, ids: string[]) {
  const plans = await tx.loanPlan.findMany({
    where: { account: { type: { portfolioId: { in: ids } } } },
    select: { accountId: true, terms: true, account: { select: { type: { select: { portfolioId: true } } } } },
  });
  return (id: string): PortfolioLoanRules | undefined => {
    const rules = plans.filter((p) => p.account.type.portfolioId === id);
    if (!rules.length) return undefined;
    return Object.fromEntries(
      rules.map((p) => {
        const terms = loanDraftSchema.safeParse(p.terms).data;
        return [
          p.accountId,
          { priority: terms?.priority, flatPenalty: terms?.flatPenalty, dailyPenalty: terms?.dailyPenalty },
        ];
      }),
    );
  };
}

function portfolioPayers(row: PortfolioRow) {
  const payers: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  if (row.owner?.status === 'ACTIVE') {
    payers.push({ id: row.owner.id, name: authorLabel(row.owner) });
    seen.add(row.owner.id);
  }
  for (const member of [...row.members].sort((a, b) => a.userId.localeCompare(b.userId))) {
    if (member.role !== 'MANAGER' || member.user.status !== 'ACTIVE' || seen.has(member.userId)) continue;
    payers.push({ id: member.userId, name: authorLabel(member.user) });
    seen.add(member.userId);
  }
  return payers;
}

// Назначение не должно отображаться, если ответственный потерял право оплаты или операция не расход.
function payableOperations(row: PortfolioRow) {
  const eligible = new Set(portfolioPayers(row).map((payer) => payer.id));
  return row.operations.map((operation) =>
    operation.payerId &&
    (operation.kind !== 'EXPENSE' || operation.group !== null || !eligible.has(operation.payerId))
      ? { ...operation, payerId: null }
      : operation,
  );
}

function portfolioMeta(row: PortfolioRow, userId: string, userCalendarVersion = 0) {
  const {
    calendarVersion,
    calendarDismissed,
    calendarSeen,
    calendarChanges,
    members,
    ownerId,
    _count,
    envelopes,
    templates,
    ...portfolio
  } = row;
  const role = ownerId === userId ? 'OWNER' : members.find((m) => m.userId === userId)?.role;
  if (!role) throw new NotFoundException();
  const changes = PortfolioStorage.decodeCalendarChanges(calendarChanges);
  return {
    role,
    meta: {
      id: portfolio.id,
      name: portfolio.name,
      color: portfolio.color,
      icon: portfolio.icon,
      minimum: portfolio.minimum.toString(),
      archived: portfolio.archived,
      banks: portfolio.banks,
      categories: portfolio.categories,
      payers: portfolioPayers(row),
      role,
      calendar: {
        loaded: calendarVersion >= currentCalendar,
        available: userCalendarVersion >= currentCalendar,
        offer:
          calendarVersion < currentCalendar &&
          planningDay().startsWith('2026-12') &&
          !calendarDismissed.includes(userId) &&
          !portfolio.archived &&
          role !== 'VIEWER',
        changes: calendarSeen.includes(userId) || portfolio.archived ? [] : changes,
      },
      series: portfolio.series.map((s) => ({
        ...s,
        schedule: SeriesPlan.schedule(s.schedule),
        versions: SeriesPlan.versions(s.versions),
        pauses: SeriesPlan.pauses(s.pauses),
        operations: s.operations.map((o) => ({ ...o, amount: String(o.amount) })),
      })),
      templates: templates.map((template) => ({
        ...template,
        data: TemplateStore.decodeData(template.data),
      })),
      hasGoals: _count.goals > 0,
      envelopeTemplate: envelopeTemplateSchema.parse(portfolio.envelopeTemplate),
      envelopes: envelopes.map(presentEnvelope),
      ...(role === 'OWNER'
        ? {
            members: members.map((m) => ({
              id: m.userId,
              role: m.role,
              email:
                m.user.email ??
                (m.user.telegramAccount?.username ? '@' + m.user.telegramAccount.username : 'Telegram'),
            })),
            invites: _count.invites,
          }
        : {}),
    },
  };
}

type CreditReports = Awaited<ReturnType<typeof CreditReport.reports>>;

function portfolioCredits(row: PortfolioRow, reports: readonly CreditReports[number][]) {
  const ids = new Set(row.types.flatMap((type) => type.accounts.map((account) => account.id)));
  return reports.filter((report) => ids.has(report.id));
}

export function presentPortfolio(
  row: PortfolioRow,
  userId: string,
  date: DateOnly = toDateOnly(new Date().toISOString().slice(0, 10)),
  today: DateOnly = date,
  reports: readonly CreditReports[number][] = [],
  loanRules?: PortfolioLoanRules,
  userCalendarVersion = 0,
) {
  const { meta } = portfolioMeta(row, userId, userCalendarVersion);
  return {
    ...meta,
    ...balances(row.types, date, payableOperations(row), today, coreEnvelopes(row.envelopes)),
    credits: portfolioCredits(row, reports),
    ...(loanRules && Object.keys(loanRules).length ? { loanRules } : {}),
  };
}

type OfflineRow = PortfolioRow;
type OfflineType = OfflineRow['types'][number];
type OfflineAccount = OfflineType['accounts'][number];
type OfflineOperation = OfflineRow['operations'][number];
type OfflineRule = OfflineAccount['rules'][number] | OfflineType['rules'][number];

function offlineRule(rule: OfflineRule) {
  const creditMode = 'creditMode' in rule && typeof rule.creditMode === 'string' ? rule.creditMode : undefined;
  return {
    since: rule.since,
    free: rule.free ?? null,
    savings: rule.savings ?? null,
    net: rule.net ?? null,
    ...(creditMode ? { creditMode } : {}),
  };
}

function offlineAccount(account: OfflineAccount) {
  return {
    id: account.id,
    typeId: account.typeId,
    name: account.name,
    bank: account.bank,
    icon: account.icon,
    color: account.color,
    currency: account.currency,
    ...(account.fx ? { fx: account.fx } : {}),
    opening: account.opening,
    balance: String(account.balance),
    limit: String(account.limit),
    overdueIncome: account.overdueIncome,
    overdueExpense: account.overdueExpense,
    forbidNegative: account.forbidNegative,
    archivedOn: account.archivedOn,
    rules: account.rules.map(offlineRule),
    productTerms: account.productTerms,
    credit: account.credit,
    creditRevision: account.creditRevision,
    statements: account.statements,
    createdAt: account.createdAt.toISOString(),
  };
}

function offlineType(type: OfflineType) {
  return {
    id: type.id,
    name: type.name,
    base: type.base,
    color: type.color,
    icon: type.icon,
    rules: type.rules.map(offlineRule),
    accounts: type.accounts.map(offlineAccount),
  };
}

function offlineOperation(operation: OfflineOperation) {
  return {
    id: operation.id,
    portfolioId: operation.portfolioId,
    authorId: operation.authorId,
    payerId: operation.payerId,
    goalId: operation.goalId,
    kind: operation.kind,
    group: operation.group,
    transfer: operation.transfer,
    loanPenalty: operation.loanPenalty,
    detached: operation.detached,
    cancelled: operation.cancelled,
    sourceId: operation.sourceId,
    name: operation.name,
    comment: operation.comment,
    categoryId: operation.categoryId,
    accountId: operation.accountId,
    planned: operation.planned,
    due: operation.due,
    amount: String(operation.amount),
    position: String(operation.position),
    revision: operation.revision,
    closed: operation.closed,
    tags: operation.tags,
    initialPlan: operation.initialPlan,
    creditKey: operation.creditKey,
    creditTransfer: operation.creditTransfer,
    seriesId: operation.seriesId,
    slot: operation.slot,
    scheduled: operation.scheduled,
    manualDate: operation.manualDate,
    provisional: operation.provisional,
    exception: operation.exception,
    suspended: operation.suspended,
    payments: operation.payments.map((payment) => ({
      id: payment.id,
      operationId: payment.operationId,
      accountId: payment.accountId,
      authorId: payment.authorId,
      date: payment.date,
      amount: String(payment.amount),
      batch: payment.batch,
      createdAt: payment.createdAt.toISOString(),
    })),
    splits: operation.splits.map((split) => ({
      operationId: split.operationId,
      categoryId: split.categoryId,
      amount: String(split.amount),
    })),
  };
}

export const PortfolioProjection = {
  async workspace(tx: Tx, user: User, day: DateOnly, today: DateOnly) {
    const [portfolios, trash] = await Promise.all([
      tx.portfolio.findMany({
        where: accessible(user.id),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: portfolioSelection(),
      }),
      tx.portfolio.findMany({
        where: { ownerId: user.id, purgeAt: { gt: new Date() } },
        select: { id: true, name: true, purgeAt: true },
        orderBy: { purgeAt: 'asc' },
      }),
    ]);
    const rules = await loadLoanRules(
      tx,
      portfolios.map((p) => p.id),
    );
    const reports = await CreditReport.reports(tx, user.id);
    const scope = portfolioScope(portfolios, { source: 'saved', ids: user.selection });
    const combined = balances(
      scope.selected.flatMap((p) => p.types),
      day,
      scope.selected.flatMap((p) => payableOperations(p)),
      today,
      coreEnvelopes(scope.selected.flatMap((p) => p.envelopes)),
    );
    return {
      welcomeId: portfolios.find(
        (p) => !p.archived && p.members.some((m) => m.userId === user.id && m.welcomePending),
      )?.id,
      seenHints: user.seenHints,
      intro: readIntro(
        user.intro,
        portfolios.filter(
          (p) =>
            !p.archived &&
            (p.ownerId === user.id || p.members.some((m) => m.userId === user.id && m.role !== 'VIEWER')),
        ),
      ),
      onboarded: user.onboarded,
      trash,
      summary: combined.totals,
      rows: combined.rows,
      allSelected: scope.allSelected,
      selection: scope.ids,
      portfolios: portfolios.map((row) =>
        presentPortfolio(row, user.id, day, today, reports, rules(row.id), user.calendarVersion),
      ),
    };
  },

  async portfolio(
    tx: Tx,
    portfolioId: string,
    userId: string,
    date: string,
    today: string,
    userCalendarVersion = 0,
  ) {
    const row = await tx.portfolio.findUnique({ where: { id: portfolioId }, select: portfolioSelection() });
    if (!row) throw new NotFoundException();
    const rules = await loadLoanRules(tx, [portfolioId]);
    const reports = await CreditReport.reports(tx, userId, portfolioId);
    return presentPortfolio(
      row,
      userId,
      toDateOnly(date),
      toDateOnly(today),
      reports,
      rules(portfolioId),
      userCalendarVersion,
    );
  },

  async account(
    tx: Tx,
    portfolioId: string,
    accountId: string,
    userId: string,
    opening: string,
    userCalendarVersion = 0,
  ) {
    const row = await tx.portfolio.findUnique({ where: { id: portfolioId }, select: portfolioSelection() });
    if (!row) throw new NotFoundException();
    const rules = await loadLoanRules(tx, [portfolioId]);
    const reports = await CreditReport.reports(tx, userId, portfolioId);
    const day = toDateOnly(opening);
    const presented = presentPortfolio(row, userId, day, day, reports, rules(portfolioId), userCalendarVersion);
    const account = presented.accounts.find((item) => item.id === accountId);
    if (!account) throw new NotFoundException();
    return account;
  },

  async offline(tx: Tx, user: User, serverToday: string) {
    const [portfolios, trash] = await Promise.all([
      tx.portfolio.findMany({
        where: accessible(user.id),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: portfolioSelection(),
      }),
      tx.portfolio.findMany({
        where: { ownerId: user.id, purgeAt: { gt: new Date() } },
        select: { id: true, name: true, purgeAt: true },
        orderBy: { purgeAt: 'asc' },
      }),
    ]);
    const plans = await tx.loanPlan.findMany({
      where: { account: { type: { portfolioId: { in: portfolios.map((p) => p.id) } } } },
      select: { accountId: true, revision: true, terms: true, sourceId: true, rows: true },
    });
    const reports = await CreditReport.reports(tx, user.id);
    const byAccount = new Map(
      plans.map(({ accountId, revision, sourceId, terms, rows }) => [
        accountId,
        { revision, sourceId, terms: loanDraftSchema.safeParse(terms).data ?? {}, rows: storedRows.parse(rows) },
      ]),
    );
    const scope = portfolioScope(portfolios, { source: 'saved', ids: user.selection });
    return {
      userId: user.id,
      today: serverToday,
      onboarded: user.onboarded,
      allSelected: scope.allSelected,
      selection: scope.ids,
      trash: trash.map((item) => ({ ...item, purgeAt: item.purgeAt!.toISOString() })),
      portfolios: portfolios.map((row) => {
        const { meta } = portfolioMeta(row, user.id, user.calendarVersion);
        const loanPlans = row.types.flatMap((type) =>
          type.accounts.filter(({ id }) => byAccount.has(id)).map(({ id }) => [id, byAccount.get(id)] as const),
        );
        return {
          ...meta,
          types: row.types.map(offlineType),
          loanPlans: Object.fromEntries(loanPlans),
          operations: payableOperations(row).map(offlineOperation),
          credits: portfolioCredits(row, reports),
        };
      }),
    };
  },

  created(row: PortfolioRow, userId: string, userCalendarVersion = 0) {
    return presentPortfolio(row, userId, undefined, undefined, undefined, undefined, userCalendarVersion);
  },

  async accountBalance(tx: Tx, portfolioId: string, accountId: string, date: string) {
    const account = await tx.account.findFirst({
      where: { id: accountId, archivedOn: null, type: { portfolioId } },
    });
    if (!account) throw new NotFoundException();
    const balance = await balanceAt(tx, account, date);
    return { accountId: account.id, date, balance: String(balance) };
  },
};

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class PortfolioProjectionController {
  constructor(private readonly db: Database) {}

  @Get(':id/projection')
  @ReadsPlan()
  @PortfolioRead()
  async get(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Query('date') date?: string,
    @Query('today') rawToday?: string,
  ) {
    const today = rawToday === undefined ? new Date().toISOString().slice(0, 10) : dateOnly(rawToday);
    const day = date === undefined ? today : dateOnly(date);
    return this.db.$transaction(
      (tx) => PortfolioProjection.portfolio(tx, ctx.portfolioId, ctx.userId, day, today, ctx.user.calendarVersion),
      {
        isolationLevel: 'RepeatableRead',
        timeout: 20000,
      },
    );
  }

  @Get(':id/accounts/:accountId/balance')
  @ReadsPlan()
  @PortfolioRead()
  async balance(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Query('date') date: string,
  ) {
    const day = dateOnly(date);
    return this.db.$transaction((tx) => PortfolioProjection.accountBalance(tx, ctx.portfolioId, accountId, day), {
      isolationLevel: 'RepeatableRead',
      timeout: 20000,
    });
  }
}
