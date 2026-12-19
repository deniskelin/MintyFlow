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
  UseGuards,
} from '@nestjs/common';
import { Access, AuthGuard, nameOf } from './access.js';
import { Database } from './database.js';
import { Prisma, AccountBase } from './generated/prisma/client.js';
import { typeQuery, balances, dateOnly, operationQuery } from './accounts.js';
import { accessible } from './portfolio-access.js';
import { today as planningDay } from './schedule.js';
import {
  calendarVersion as currentCalendar,
  project,
  spendingRoom,
  kopeks,
  toDateOnly,
  operationId,
  type DateOnly,
} from '@mintyflow/core';
import { coreAccount, coreOperation } from './core-adapters.js';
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
  const accounts = portfolios.flatMap((p) =>
    p.types.flatMap((type) => type.accounts.map((account) => coreAccount(account, type.base, type.rules))),
  );
  if (
    metric &&
    !['free', 'available', 'savings', 'net', 'debt'].includes(metric) &&
    !accounts.some((a) => a.id === metric)
  )
    throw new NotFoundException();
  return project(
    accounts,
    portfolios.flatMap((p) => p.operations).map(coreOperation),
    startDate,
    Number(count),
    todayDate,
    metric,
    coreEnvelopes(portfolios.flatMap((p) => p.envelopes)),
  ).map(({ date, open, low, close, income, expense, steps, balances, freeLow, freeOpen, inflow, outflow }) => ({
    ...(metric
      ? {
          steps: steps.map((s) => ({
            ...s,
            balance: String(s.balance),
            free: String(s.free),
            change: String(s.change),
          })),
          balances: Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, String(v)])),
          freeLow: String(freeLow),
          freeOpen: String(freeOpen),
          inflow: String(inflow),
          outflow: String(outflow),
        }
      : {}),
    date,
    open: String(open),
    low: String(low),
    close: String(close),
    income: String(income),
    expense: String(expense),
  }));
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
        user: { select: { email: true, telegramAccount: { select: { username: true } } } },
      },
    },
    _count: { select: { invites: { where: { expiresAt: { gt: new Date() } } } } },
    id: true,
    name: true,
    color: true,
    minimum: true,
    categories: {
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, archived: true },
    },
  }) satisfies Prisma.PortfolioSelect;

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

function settings(body: PortfolioSettingsInput) {
  const color = body.color ?? '#059669';
  const minimum = body.minimum ?? '0';
  if (!/^#[a-f\d]{6}$/i.test(color) || !/^\d{1,18}$/.test(minimum)) throw new BadRequestException();
  return { name: nameOf(body), color, minimum: BigInt(minimum) };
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
    const { portfolios, trash, reports } = await this.db.$transaction(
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
        return { portfolios, trash, reports: await CreditReport.reports(tx, user.id) };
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
      onboarded: user.onboarded,
      trash,
      summary: combined.totals,
      rows: combined.rows,
      allSelected: !selected.size,
      selection: active.map((p) => p.id),
      portfolios: portfolios.map((row) => ({
        ...presentPortfolio(row, user.id, day, todayDate),
        credits: reports.filter((r) => row.types.some((t) => t.accounts.some((a) => a.id === r.id))),
      })),
    };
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
    const accounts = items.flatMap((p) =>
      p.types.flatMap((type) => type.accounts.map((a) => coreAccount(a, type.base, type.rules))),
    );
    const minimum = kopeks(items.reduce((sum, p) => sum + p.minimum, 0n));
    const result = spendingRoom(
      accounts,
      items.flatMap((p) => p.operations).map(coreOperation),
      todayDate,
      throughDate,
      minimum,
      undefined,
      coreEnvelopes(items.flatMap((p) => p.envelopes)),
    );
    return { own: String(result.own), low: String(result.low), lowDate: result.lowDate, minimum: String(minimum) };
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
    const accounts = item.types.flatMap((type) =>
      type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
    );
    const result = spendingRoom(
      accounts,
      item.operations.map(coreOperation),
      todayDate,
      throughDate,
      kopeks(item.minimum),
      stop ? operationId(stop) : undefined,
      coreEnvelopes(item.envelopes),
    );
    return {
      own: String(result.own),
      withCredit: result.withCredit === null ? null : String(result.withCredit),
      low: String(result.low),
      lowDate: result.lowDate,
      minimum: String(item.minimum),
    };
  }

  @Post('skip')
  @HttpCode(204)
  async skip(@Headers('cookie') cookie: string) {
    const { userId } = await this.access.require(cookie);
    await this.db.user.update({ where: { id: userId }, data: { onboarded: true } });
  }

  @Post()
  async create(@Headers('cookie') cookie: string, @Body() body: PortfolioSettingsInput) {
    const { userId } = await this.access.require(cookie);
    const data = settings(body);
    const [, portfolio] = await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { onboarded: true } }),
      this.db.portfolio.create({
        data: {
          ...data,
          ownerId: userId,
          types: { create: Object.values(AccountBase).map((base) => ({ base })) },
          categories: { create: defaults.map((name) => ({ name, normalized: name.toLowerCase() })) },
        },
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
  }
}
