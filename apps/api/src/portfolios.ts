import { readAppearance } from './appearance.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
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
import { updateIntro } from './intro.js';
import type { IntroInput } from '@mintyflow/contracts';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { Access, AuthGuard, nameOf } from './access.js';
import { Database } from './database.js';
import { Prisma, AccountBase } from './generated/prisma/client.js';
import { typeQuery, dateOnly, operationQuery } from './accounts.js';
import { accessible } from './portfolio-access.js';
import { today as planningDay } from './schedule.js';
import { forecastReport, spendingRoomView, validateForecast } from '@mintyflow/core';
import { envelopeSelect, coreEnvelopes } from './envelopes.js';
import { reference } from './operations.js';
import {
  colorReferenceSchema,
  portfolioIconSchema,
  type CategoryInput,
  type PortfolioSettingsInput,
} from '@mintyflow/contracts';
import { defaultIconColor } from './icon-colors.js';
import { assertDemoQuota, DEMO_LOCK_KEY } from './demo/quota.js';
import { ReadsPlan } from './plan-read.js';
import { PortfolioProjection, portfolioSelection } from './portfolio-projection.js';
import { requestedPortfolios } from './portfolio-query.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';

export async function projectFor(
  tx: Prisma.TransactionClient,
  user: { id: string; selection: string[] },
  start: string,
  today: string,
  count: string,
  portfolio?: string | readonly string[],
  metric?: string,
) {
  if (!/^[1-9]\d*$/.test(count)) throw new BadRequestException();
  const period = validateForecast({ start, months: Number(count), today });
  if (!period.ok) throw new BadRequestException();
  const requested = requestedPortfolios(portfolio);
  const portfolios = await tx.portfolio.findMany({
    where: {
      ...accessible(user.id),
      ...(requested.single
        ? { id: requested.single }
        : { archived: false, ...(requested.ids.length ? { id: { in: [...requested.ids] } } : {}) }),
    },
    select: {
      types: typeQuery,
      operations: operationQuery,
      envelopes: { select: envelopeSelect },
    },
  });
  if (requested.single && !portfolios.length) throw new NotFoundException();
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
    period.value.start,
    period.value.months,
    period.value.today,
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
function parsePortfolioColor(raw: unknown) {
  if (raw === null || raw === undefined) throw new BadRequestException();
  const parsed = colorReferenceSchema.safeParse(raw);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}

function settingsFields(body: PortfolioSettingsInput) {
  const minimum = body.minimum ?? '0';
  if (!/^\d{1,18}$/.test(minimum)) throw new BadRequestException();
  if (body.icon !== undefined && !portfolioIconSchema.safeParse(body.icon).success) throw new BadRequestException();
  return { name: nameOf(body), ...(body.icon !== undefined && { icon: body.icon }), minimum: BigInt(minimum) };
}

function creationSettings(body: PortfolioSettingsInput) {
  const color = body.color === undefined ? defaultIconColor() : parsePortfolioColor(body.color);
  return { ...settingsFields(body), color };
}

function updateSettings(body: PortfolioSettingsInput) {
  const fields = settingsFields(body);
  return body.color === undefined ? fields : { ...fields, color: parsePortfolioColor(body.color) };
}

function seed(userId: string, data: ReturnType<typeof creationSettings>, calendarVersion: number) {
  return {
    ...data,
    ownerId: userId,
    calendarVersion,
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
    return this.db.$transaction((tx) => PortfolioProjection.workspace(tx, user, day, todayDate), {
      isolationLevel: 'RepeatableRead',
      timeout: 20000,
    });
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
    const body = await this.db.$transaction((tx) => PortfolioProjection.offline(tx, user, serverToday), {
      isolationLevel: 'RepeatableRead',
      timeout: 20000,
    });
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
    @Query('portfolio') portfolio?: string | string[],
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
    @Query('portfolio') portfolio?: string | string[],
  ) {
    const { user } = await this.access.require(cookie);
    const todayDate = dateOnly(today),
      throughDate = dateOnly(through);
    const end = new Date(todayDate);
    end.setUTCMonth(end.getUTCMonth() + 36, 1);
    if (throughDate < todayDate || Date.parse(throughDate) >= end.getTime()) throw new BadRequestException();
    const requested = requestedPortfolios(portfolio);
    const items = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: {
            ...accessible(user.id),
            archived: false,
            ...(requested.single
              ? { id: requested.single }
              : requested.ids.length
                ? { id: { in: [...requested.ids] } }
                : {}),
          },
          select: {
            minimum: true,
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: envelopeSelect },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (requested.single && !items.length) throw new NotFoundException();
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
            envelopes: { select: envelopeSelect },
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
    const session = await this.access.require(cookie);
    if (session.demo)
      throw new ForbiddenException({ code: 'demo_forbidden', message: 'Действие недоступно в демо-режиме.' });
    await this.changeIntro(session.userId, undefined);
  }

  @Post('intro')
  @HttpCode(204)
  async intro(@Headers('cookie') cookie: string, @Body() input: IntroInput) {
    const session = await this.access.require(cookie);
    if (
      session.demo &&
      !['hint', 'hints', 'hints-reset', 'tour'].includes((input as { action?: string } | undefined)?.action ?? '')
    )
      throw new ForbiddenException({ code: 'demo_forbidden', message: 'Действие недоступно в демо-режиме.' });
    await this.changeIntro(session.userId, input);
  }

  private changeIntro(userId: string, input: IntroInput | undefined) {
    return this.db.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { calendarVersion: true },
      });
      return updateIntro(tx, userId, input, (name) =>
        tx.portfolio.create({
          data: seed(userId, creationSettings({ name }), user.calendarVersion),
          select: { id: true },
        }),
      );
    });
  }

  @Post()
  async create(@Headers('cookie') cookie: string, @Body() body: PortfolioSettingsInput) {
    const session = await this.access.require(cookie);
    const { userId, user } = session;
    const data = creationSettings(body);
    const portfolio = await this.db.$transaction(async (tx) => {
      if (session.demo) {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
        await tx.$queryRaw`SELECT id FROM "DemoCabinet" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
      }
      await tx.user.update({ where: { id: userId }, data: { onboarded: true } });
      const created = await tx.portfolio.create({
        data: seed(userId, data, user.calendarVersion),
        select: portfolioSelection(),
      });
      if (session.demo) await assertDemoQuota(tx, userId);
      return created;
    });
    return PortfolioProjection.created(portfolio, userId, user.calendarVersion);
  }

  @Post(':id/settings')
  @HttpCode(204)
  @PortfolioWrite()
  async change(@Portfolio() ctx: WritePortfolioRequest, @Body() body: PortfolioSettingsInput) {
    const data = updateSettings(body);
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
    const base = { name, normalized: name.toLowerCase() };
    const appearance = readAppearance(body);
    const hasIcon = appearance.icon !== undefined;
    const hasColor = appearance.color !== undefined;
    const archived = body.archived;
    try {
      if (id) {
        const existing = await tx.category.findFirst({
          where: { id, portfolioId },
          select: { icon: true, color: true },
        });
        if (!existing) throw new NotFoundException();
        if (!hasIcon && !hasColor) {
          await tx.category.updateMany({
            where: { id, portfolioId },
            data: { ...base, ...(archived !== undefined ? { archived } : {}) },
          });
        } else {
          const icon = hasIcon ? (appearance.icon ?? null) : existing.icon;
          let color = hasColor ? (appearance.color ?? null) : existing.color;
          if (icon === null) {
            if (hasColor && appearance.color !== null) throw new BadRequestException();
            color = null;
          }
          await tx.category.updateMany({
            where: { id, portfolioId },
            data: { ...base, icon, color, ...(archived !== undefined ? { archived } : {}) },
          });
        }
      } else {
        const icon = hasIcon ? (appearance.icon ?? null) : null;
        if (icon === null && hasColor && appearance.color !== null) throw new BadRequestException();
        const color = icon === null ? null : (appearance.color ?? defaultIconColor());
        await tx.category.create({ data: { ...base, icon, color, portfolioId } });
      }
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
