import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { storedRows } from './loan-projection.js';
import { readIntro, updateIntro } from './intro.js';
import { loanDraftSchema, type IntroInput } from '@mintyflow/contracts';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { Access, AuthGuard, nameOf } from './access.js';
import { Database } from './database.js';
import { Prisma, AccountBase } from './generated/prisma/client.js';
import { typeQuery, balances, dateOnly, operationQuery } from './accounts.js';
import { accessible } from './portfolio-access.js';
import { today as planningDay } from './schedule.js';
import {
  calendarVersion as currentCalendar,
  forecastReport,
  spendingRoomView,
  toDateOnly,
  type DateOnly,
} from '@mintyflow/core';
import { coreEnvelopes, envelopeSelect, presentEnvelope } from './envelopes.js';
import { CreditReport } from './credit/index.js';
import { reference } from './operations.js';
import type { CategoryInput, PortfolioSettingsInput } from '@mintyflow/contracts';
import { ReadsPlan } from './plan-read.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import { PortfolioStorage } from './storage/portfolio.js';
import { TemplateStore } from './storage/collections.js';
import { SeriesPlan } from './series/index.js';

export async function projectFor(
  tx: Prisma.TransactionClient,
  user: { id: string; selection: string[] },
  start: string,
  today: string,
  count: string,
  portfolio?: string,
  metric?: string,
) {
  const startDate = dateOnly(start),
    todayDate = dateOnly(today);
  if (!startDate.endsWith('-01') || startDate > '9996-12-01' || !/^(?:[1-9]|[12]\d|3[0-6])$/.test(count))
    throw new BadRequestException();
  const id = reference({ portfolio }, 'portfolio');
  const portfolios = await tx.portfolio.findMany({
    where: {
      ...accessible(user.id),
      ...(id ? { id } : { archived: false, ...(user.selection.length ? { id: { in: user.selection } } : {}) }),
    },
    select: {
      types: typeQuery,
      operations: operationQuery,
      envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
    },
  });
  if (id && !portfolios.length) throw new NotFoundException();
  const accounts = portfolios.flatMap((p) => p.types.flatMap((type) => type.accounts));
  if (
    metric &&
    !['free', 'available', 'savings', 'net', 'debt'].includes(metric) &&
    !accounts.some((a) => a.id === metric)
  )
    throw new NotFoundException();
  return forecastReport(
    portfolios.flatMap((p) => p.types),
    portfolios.flatMap((p) => p.operations),
    startDate,
    Number(count),
    todayDate,
    metric ?? '',
    coreEnvelopes(portfolios.flatMap((p) => p.envelopes)),
  );
}
const defaults = [
  'Зарплата',
  'Другие доходы',
  'Продукты',
  'Жильё',
  'Транспорт',
  'Здоровье',
  'Досуг',
  'Другие расходы',
];
export const portfolioSelection = () =>
  ({
    calendarVersion: true,
    calendarDismissed: true,
    calendarSeen: true,
    calendarChanges: true,
    ownerId: true,
    archived: true,
    types: typeQuery,
    operations: operationQuery,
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
        user: { select: { email: true, telegramAccount: { select: { username: true } } } },
      },
    },
    _count: { select: { goals: true, invites: { where: { expiresAt: { gt: new Date() } } } } },
    id: true,
    name: true,
    color: true,
    minimum: true,
    categories: {
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, archived: true },
    },
  }) satisfies Prisma.PortfolioSelect;

export async function loadLoanRules(tx: Prisma.TransactionClient, ids: string[]) {
  const plans = await tx.loanPlan.findMany({
    where: { account: { type: { portfolioId: { in: ids } } } },
    select: { accountId: true, terms: true, account: { select: { type: { select: { portfolioId: true } } } } },
  });
  return (id: string) => {
    const rules = plans.filter((p) => p.account.type.portfolioId === id);
    if (!rules.length) return {};
    return {
      loanRules: Object.fromEntries(
        rules.map((p) => {
          const terms = loanDraftSchema.safeParse(p.terms).data;
          return [
            p.accountId,
            { priority: terms?.priority, flatPenalty: terms?.flatPenalty, dailyPenalty: terms?.dailyPenalty },
          ];
        }),
      ),
    };
  };
}

export function presentPortfolio(
  row: Prisma.PortfolioGetPayload<{ select: ReturnType<typeof portfolioSelection> }>,
  userId: string,
  date: DateOnly = toDateOnly(new Date().toISOString().slice(0, 10)),
  today: DateOnly = date,
) {
  const {
    calendarVersion,
    calendarDismissed,
    calendarSeen,
    calendarChanges,
    members,
    ownerId,
    _count,
    types,
    operations,
    envelopes,
    templates,
    ...portfolio
  } = row;
  const role = ownerId === userId ? 'OWNER' : members.find((m) => m.userId === userId)?.role;
  if (!role) throw new NotFoundException();
  const changes = PortfolioStorage.decodeCalendarChanges(calendarChanges);
  return {
    ...portfolio,
    calendar: {
      loaded: calendarVersion >= currentCalendar,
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
    ...balances(types, date, operations, today, coreEnvelopes(envelopes)),
    hasGoals: _count.goals > 0,
    envelopes: envelopes.map(presentEnvelope),
    templates: templates.map((template) => ({
      ...template,
      data: TemplateStore.decodeData(template.data),
    })),
    minimum: portfolio.minimum.toString(),
    role,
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
  };
}

type OfflineRow = Prisma.PortfolioGetPayload<{ select: ReturnType<typeof portfolioSelection> }>;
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
    currency: account.currency,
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

function settings(body: PortfolioSettingsInput) {
  const color = body.color ?? '#059669';
  const minimum = body.minimum ?? '0';
  if (!/^#[a-f\d]{6}$/i.test(color) || !/^\d{1,18}$/.test(minimum)) throw new BadRequestException();
  return { name: nameOf(body), color, minimum: BigInt(minimum) };
}

function seed(userId: string, data: { name: string; color: string; minimum: bigint }) {
  return {
    ...data,
    ownerId: userId,
    types: { create: Object.values(AccountBase).map((base) => ({ base })) },
    categories: { create: defaults.map((name) => ({ name, normalized: name.toLowerCase() })) },
  };
}

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class PortfoliosController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  @ReadsPlan()
  async list(
    @Headers('cookie') cookie: string,
    @Query('date') date?: string,
    @Query('today') today = new Date().toISOString().slice(0, 10),
  ) {
    const { user } = await this.access.require(cookie);
    const todayDate = dateOnly(today);
    const day = date === undefined ? todayDate : dateOnly(date);
    const { portfolios, trash, reports, plans } = await this.db.$transaction(
      async (tx) => {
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
        const plans = await loadLoanRules(
          tx,
          portfolios.map((p) => p.id),
        );
        return { portfolios, trash, plans, reports: await CreditReport.reports(tx, user.id) };
      },
      { isolationLevel: 'RepeatableRead', timeout: 20000 },
    );
    const selected = new Set(user.selection);
    const active = portfolios.filter((p) => !p.archived && (!selected.size || selected.has(p.id)));
    const combined = balances(
      active.flatMap((p) => p.types),
      day,
      active.flatMap((p) => p.operations),
      todayDate,
      coreEnvelopes(active.flatMap((p) => p.envelopes)),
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
      allSelected: !selected.size,
      selection: active.map((p) => p.id),
      portfolios: portfolios.map((row) => ({
        ...presentPortfolio(row, user.id, day, todayDate),
        ...plans(row.id),
        credits: reports.filter((r) => row.types.some((t) => t.accounts.some((a) => a.id === r.id))),
      })),
    };
  }

  @Get('offline')
  @ReadsPlan()
  async offline(
    @Headers('cookie') cookie: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { user } = await this.access.requireTrusted(cookie);
    const serverToday = planningDay();
    const { portfolios, trash, reports, plans } = await this.db.$transaction(
      async (tx) => {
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
        return { portfolios, trash, plans, reports: await CreditReport.reports(tx, user.id) };
      },
      { isolationLevel: 'RepeatableRead', timeout: 20000 },
    );
    const byAccount = new Map(
      plans.map(({ accountId, revision, sourceId, terms, rows }) => [
        accountId,
        { revision, sourceId, terms: loanDraftSchema.safeParse(terms).data ?? {}, rows: storedRows.parse(rows) },
      ]),
    );
    const selected = new Set(user.selection);
    const active = portfolios.filter((p) => !p.archived && (!selected.size || selected.has(p.id)));
    const body = {
      userId: user.id,
      today: serverToday,
      onboarded: user.onboarded,
      allSelected: !selected.size,
      selection: active.map((p) => p.id),
      trash: trash.map((item) => ({ ...item, purgeAt: item.purgeAt!.toISOString() })),
      portfolios: portfolios.map((row) => {
        const meta: Record<string, unknown> = { ...presentPortfolio(row, user.id, serverToday, serverToday) };
        delete meta.types;
        delete meta.accounts;
        delete meta.rows;
        delete meta.totals;
        delete meta.cancelledTransfers;
        const loanPlans = row.types.flatMap((type) =>
          type.accounts.filter(({ id }) => byAccount.has(id)).map(({ id }) => [id, byAccount.get(id)] as const),
        );
        return {
          ...meta,
          types: row.types.map(offlineType),
          loanPlans: Object.fromEntries(loanPlans),
          operations: row.operations.map(offlineOperation),
          credits: reports.filter((report) =>
            row.types.some((type) => type.accounts.some((account) => account.id === report.id)),
          ),
        };
      }),
    };
    const etag = '"' + createHash('sha256').update(JSON.stringify(body)).digest('hex') + '"';
    response.setHeader('ETag', etag);
    if (ifNoneMatch === etag) {
      response.status(304);
      return;
    }
    return { ...body, version: etag.slice(1, -1) };
  }

  @Get('forecast')
  @ReadsPlan()
  async forecast(
    @Headers('cookie') cookie: string,
    @Query('start') start: string,
    @Query('today') today: string,
    @Query('months') count = '12',
    @Query('portfolio') portfolio?: string,
    @Query('metric') metric?: string,
  ) {
    const { user } = await this.access.require(cookie);
    return this.db.$transaction((tx) => projectFor(tx, user, start, today, count, portfolio, metric), {
      isolationLevel: 'RepeatableRead',
    });
  }

  @Get('spending')
  @ReadsPlan()
  async combinedSpending(
    @Headers('cookie') cookie: string,
    @Query('today') today: string,
    @Query('through') through: string,
  ) {
    const { user } = await this.access.require(cookie);
    const todayDate = dateOnly(today),
      throughDate = dateOnly(through);
    const end = new Date(todayDate);
    end.setUTCMonth(end.getUTCMonth() + 36, 1);
    if (throughDate < todayDate || Date.parse(throughDate) >= end.getTime()) throw new BadRequestException();
    const items = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: {
            ...accessible(user.id),
            archived: false,
            ...(user.selection.length ? { id: { in: user.selection } } : {}),
          },
          select: {
            minimum: true,
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    const minimum = items.reduce((sum, p) => sum + p.minimum, 0n);
    const result = spendingRoomView(
      items.flatMap((p) => p.types),
      items.flatMap((p) => p.operations),
      todayDate,
      throughDate,
      minimum,
      undefined,
      coreEnvelopes(items.flatMap((p) => p.envelopes)),
    );
    return { own: result.own, low: result.low, lowDate: result.lowDate, minimum: result.minimum };
  }
  @Get(':id/spending')
  @ReadsPlan()
  @PortfolioRead()
  async spending(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Query('today') today: string,
    @Query('through') through: string,
    @Query('before') before?: string,
  ) {
    const portfolioId = ctx.portfolioId;
    const todayDate = dateOnly(today),
      throughDate = dateOnly(through);
    const end = new Date(todayDate);
    end.setUTCMonth(end.getUTCMonth() + 36, 1);
    if (throughDate < todayDate || Date.parse(throughDate) >= end.getTime()) throw new BadRequestException();
    const stop = reference({ before }, 'before');
    const item = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findFirst({
          where: { id: portfolioId, archived: false },
          select: {
            minimum: true,
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (!item) throw new NotFoundException();
    if (
      stop &&
      !item.operations.some(
        (o) => o.id === stop && o.kind === 'INCOME' && !o.closed && !o.cancelled && o.due === throughDate,
      )
    )
      throw new ConflictException();
    const result = spendingRoomView(
      item.types,
      item.operations,
      todayDate,
      throughDate,
      item.minimum,
      stop ?? undefined,
      coreEnvelopes(item.envelopes),
    );
    return {
      own: result.own,
      withCredit: result.withCredit,
      low: result.low,
      lowDate: result.lowDate,
      minimum: result.minimum,
    };
  }

  @Post('skip')
  @HttpCode(204)
  async skip(@Headers('cookie') cookie: string) {
    const { userId } = await this.access.require(cookie);
    await this.changeIntro(userId, undefined);
  }

  @Post('intro')
  @HttpCode(204)
  async intro(@Headers('cookie') cookie: string, @Body() input: IntroInput) {
    const { userId } = await this.access.require(cookie);
    await this.changeIntro(userId, input);
  }

  private changeIntro(userId: string, input: IntroInput | undefined) {
    return this.db.$transaction((tx) =>
      updateIntro(tx, userId, input, (name) =>
        tx.portfolio.create({ data: seed(userId, settings({ name })), select: { id: true } }),
      ),
    );
  }

  @Post()
  async create(@Headers('cookie') cookie: string, @Body() body: PortfolioSettingsInput) {
    const { userId } = await this.access.require(cookie);
    const data = settings(body);
    const [, portfolio] = await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { onboarded: true } }),
      this.db.portfolio.create({
        data: seed(userId, data),
        select: portfolioSelection(),
      }),
    ]);
    return { ...presentPortfolio(portfolio, userId), credits: [] };
  }

  @Post(':id/settings')
  @HttpCode(204)
  @PortfolioWrite()
  async change(@Portfolio() ctx: WritePortfolioRequest, @Body() body: PortfolioSettingsInput) {
    const data = settings(body);
    await ctx.tx.portfolio.update({ where: { id: ctx.portfolioId }, data });
    ctx.declareAudit({ category: 'portfolio', action: 'portfolio.settings', entityId: ctx.portfolioId });
  }

  @Post([':id/categories', ':id/categories/:category'])
  @HttpCode(204)
  @PortfolioWrite()
  async category(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('category', new ParseUUIDPipe({ optional: true })) id: string | undefined,
    @Body() body: CategoryInput,
  ) {
    const { tx, portfolioId } = ctx;
    const name = nameOf(body);
    const data = { name, normalized: name.toLowerCase() };
    const archived = body.archived;
    try {
      if (id) {
        const result = await tx.category.updateMany({
          where: { id, portfolioId },
          data: { ...data, ...(archived !== undefined ? { archived } : {}) },
        });
        if (!result.count) throw new NotFoundException();
      } else await tx.category.create({ data: { ...data, portfolioId } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException();
      throw error;
    }
    ctx.declareAudit({
      category: 'portfolio',
      action: id
        ? body.archived === true
          ? 'category.archive'
          : body.archived === false
            ? 'category.restore'
            : 'category.update'
        : 'category.create',
      ...(id ? { entityId: id } : {}),
    });
  }
}
