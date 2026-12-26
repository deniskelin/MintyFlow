import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  detectSubscriptions,
  kopeks,
  toDateOnly,
  type SubscriptionSuggestion as CoreSuggestion,
} from '@mintyflow/core';
import type {
  SeriesCreateInput,
  SubscriptionAcceptResponse,
  SubscriptionKeyInput,
  SubscriptionList,
  SubscriptionSuggestion,
} from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { Database } from './database.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import { today } from './schedule.js';
import { SeriesPlan } from './series/index.js';
import { SeriesPlanStore } from './storage/series.js';
import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

type Candidate = {
  fingerprint: string;
  suggestion: CoreSuggestion;
};

function fingerprintOf(key: string) {
  return createHash('sha256').update(key).digest('hex');
}

function presentSuggestion(suggestion: CoreSuggestion, fingerprint: string): SubscriptionSuggestion {
  return {
    ...suggestion,
    key: fingerprint,
    sources: suggestion.sources.map((source) => ({ ...source, amount: String(source.amount) })),
    previousPrice: String(suggestion.previousPrice),
    currentPrice: String(suggestion.currentPrice),
    priceChange: String(suggestion.priceChange),
    yearlyEstimate: String(suggestion.yearlyEstimate),
    existingSeriesAmount: suggestion.existingSeriesAmount === null ? null : String(suggestion.existingSeriesAmount),
  };
}

async function detect(tx: Tx, portfolioId: string): Promise<Candidate[]> {
  const [accounts, categories, operations, series] = await Promise.all([
    tx.account.findMany({
      where: { type: { portfolioId } },
      select: { id: true, name: true, archivedOn: true },
    }),
    tx.category.findMany({ where: { portfolioId }, select: { id: true, name: true } }),
    tx.operation.findMany({
      where: {
        portfolioId,
        kind: 'EXPENSE',
        group: null,
        transfer: null,
        sourceId: null,
        creditKey: null,
        creditTransfer: false,
        suspended: false,
        purgeAt: null,
        payments: { some: {} },
        refunds: { none: {} },
      },
      select: {
        id: true,
        kind: true,
        group: true,
        transfer: true,
        sourceId: true,
        creditKey: true,
        name: true,
        comment: true,
        categoryId: true,
        payments: { select: { id: true, accountId: true, date: true, amount: true } },
      },
    }),
    tx.recurringSeries.findMany({
      where: { portfolioId },
      select: { id: true, portfolioId: true, versions: true, pauses: true },
    }),
  ]);
  const expenses = operations.flatMap((operation) =>
    operation.payments.map((payment) => ({
      id: operation.id,
      paymentId: payment.id,
      portfolioId,
      accountId: payment.accountId,
      categoryId: operation.categoryId,
      name: operation.name,
      comment: operation.comment,
      amount: kopeks(payment.amount),
      date: toDateOnly(payment.date),
      kind: operation.kind,
      group: operation.group,
      transfer: operation.transfer,
      sourceId: operation.sourceId,
      creditKey: operation.creditKey,
    })),
  );
  const seriesInfo = series.flatMap((item) => {
    const versions = SeriesPlanStore.decodeVersions(item.versions);
    const plan = versions.at(-1)?.plan;
    if (!plan) return [];
    return [
      {
        id: item.id,
        portfolioId: item.portfolioId,
        name: plan.name,
        kind: plan.kind,
        amount: kopeks(BigInt(plan.amount)),
        accountId: plan.accountId,
        categoryId: plan.categoryId,
        paused: SeriesPlanStore.decodePauses(item.pauses).length > 0,
      },
    ];
  });
  const found = detectSubscriptions({
    portfolioId,
    expenses,
    accounts: accounts.map((account) => ({
      id: account.id,
      name: account.name,
      archived: !!account.archivedOn,
    })),
    categories,
    series: seriesInfo,
    today: today(),
  });
  return found.map((suggestion) => ({
    fingerprint: fingerprintOf(suggestion.key),
    suggestion,
  }));
}

async function listSubscriptions(tx: Tx, portfolioId: string): Promise<SubscriptionList> {
  const [candidates, decisions] = await Promise.all([
    detect(tx, portfolioId),
    tx.subscriptionDecision.findMany({ where: { portfolioId }, select: { fingerprint: true, action: true } }),
  ]);
  const states = new Map(decisions.map((decision) => [decision.fingerprint, decision.action]));
  const suggestions: SubscriptionSuggestion[] = [];
  const dismissed: SubscriptionSuggestion[] = [];
  for (const candidate of candidates) {
    const state = states.get(candidate.fingerprint);
    if (!state) suggestions.push(presentSuggestion(candidate.suggestion, candidate.fingerprint));
    else if (state === 'DISMISS') dismissed.push(presentSuggestion(candidate.suggestion, candidate.fingerprint));
  }
  return { suggestions, dismissed };
}

async function candidateByKey(tx: Tx, portfolioId: string, key: string) {
  const candidates = await detect(tx, portfolioId);
  const candidate = candidates.find((item) => item.fingerprint === key);
  if (!candidate) throw new NotFoundException();
  const decision = await tx.subscriptionDecision.findUnique({
    where: { portfolioId_fingerprint: { portfolioId, fingerprint: key } },
  });
  return { candidate, decision };
}

function seriesSchedule(suggestion: CoreSuggestion): SeriesCreateInput['schedule'] {
  if (suggestion.schedule.unit === 'END') {
    return {
      start: suggestion.schedule.start,
      unit: 'END',
      interval: 1,
      offset: 0,
      weekend: suggestion.schedule.weekend,
      calendar: 'WEEK',
    };
  }
  if (suggestion.schedule.day === null) throw new Error('subscription schedule day');
  return {
    start: suggestion.schedule.start,
    unit: 'MONTH',
    interval: 1,
    days: [suggestion.schedule.day],
    missing: 'LAST',
    weekend: suggestion.schedule.weekend,
    calendar: 'WEEK',
  };
}

async function acceptSubscription(
  tx: Tx,
  portfolioId: string,
  userId: string,
  body: SubscriptionKeyInput,
): Promise<SubscriptionAcceptResponse> {
  const { candidate, decision } = await candidateByKey(tx, portfolioId, body.key);
  if (decision) throw new ConflictException();
  const suggestion = candidate.suggestion;
  let seriesId: string;
  if (suggestion.action === 'CREATE') {
    const created = await SeriesPlan.create(
      tx,
      portfolioId,
      {
        name: suggestion.name.slice(0, 120),
        kind: 'EXPENSE',
        amount: String(suggestion.currentPrice),
        accountId: suggestion.accountId,
        categoryId: suggestion.categoryId,
        comment: '',
        tags: [],
        schedule: seriesSchedule(suggestion),
      },
      userId,
    );
    seriesId = created.id;
  } else if (suggestion.action === 'LINK') {
    if (!suggestion.existingSeriesId) throw new ConflictException();
    const series = await tx.recurringSeries.findFirst({
      where: { id: suggestion.existingSeriesId, portfolioId },
      select: { id: true },
    });
    if (!series) throw new ConflictException();
    seriesId = series.id;
  } else {
    if (!suggestion.existingSeriesId) throw new ConflictException();
    const series = await tx.recurringSeries.findFirst({
      where: { id: suggestion.existingSeriesId, portfolioId },
      select: { id: true, revision: true },
    });
    if (!series) throw new ConflictException();
    const slot = await tx.operation.findFirst({
      where: {
        seriesId: series.id,
        portfolioId,
        slot: { gte: suggestion.schedule.start },
        purgeAt: null,
      },
      orderBy: { slot: 'asc' },
      select: { slot: true },
    });
    if (!slot?.slot) throw new ConflictException();
    await SeriesPlan.change(
      tx,
      portfolioId,
      series.id,
      {
        revision: series.revision,
        action: 'EDIT',
        scope: 'FUTURE',
        slot: slot.slot,
        amount: String(suggestion.currentPrice),
        replace: false,
      },
      { allowSuspended: true },
    );
    seriesId = series.id;
  }
  await tx.subscriptionDecision.create({
    data: { portfolioId, fingerprint: body.key, action: 'ACCEPT', createdBy: userId },
  });
  return { id: seriesId, action: suggestion.action };
}

@Controller('api/portfolios/:portfolioId/subscriptions')
@UseGuards(AuthGuard)
export class SubscriptionsController {
  constructor(private readonly db: Database) {}

  @Get()
  @PortfolioRead()
  async list(@Portfolio() ctx: ReadPortfolioRequest): Promise<SubscriptionList> {
    return this.db.$transaction((tx) => listSubscriptions(tx, ctx.portfolioId), {
      isolationLevel: 'RepeatableRead',
      timeout: 20000,
    });
  }

  @Post('accept')
  @PortfolioWrite()
  async accept(
    @Portfolio() ctx: WritePortfolioRequest,
    @Body() body: SubscriptionKeyInput,
  ): Promise<SubscriptionAcceptResponse> {
    const result = await acceptSubscription(ctx.tx, ctx.portfolioId, ctx.userId, body);
    if (result.action === 'CREATE') {
      ctx.declareAudit({ category: 'series', action: 'series.create', entityId: result.id });
    } else if (result.action === 'LINK') {
      ctx.declareAudit({
        category: 'series',
        action: 'series.link',
        entityId: result.id,
        metadata: { action: 'LINK' },
      });
    } else {
      ctx.declareAudit({
        category: 'series',
        action: 'series.change',
        entityId: result.id,
        metadata: { action: 'EDIT', scope: 'FUTURE' },
      });
    }
    return result;
  }

  @Post('dismiss')
  @HttpCode(204)
  @PortfolioWrite()
  async dismiss(@Portfolio() ctx: WritePortfolioRequest, @Body() body: SubscriptionKeyInput) {
    const { candidate, decision } = await candidateByKey(ctx.tx, ctx.portfolioId, body.key);
    if (decision) {
      if (decision.action !== 'DISMISS') throw new ConflictException();
      ctx.declareNoAudit();
      return;
    }
    await ctx.tx.subscriptionDecision.create({
      data: {
        portfolioId: ctx.portfolioId,
        fingerprint: candidate.fingerprint,
        action: 'DISMISS',
        createdBy: ctx.userId,
      },
    });
    ctx.declareAudit({
      category: 'series',
      action: 'series.subscription.dismiss',
      metadata: { fingerprint: candidate.fingerprint },
    });
  }

  @Post('restore')
  @HttpCode(204)
  @PortfolioWrite()
  async restore(@Portfolio() ctx: WritePortfolioRequest, @Body() body: SubscriptionKeyInput) {
    if (!/^[a-f0-9]{64}$/.test(body.key)) throw new BadRequestException();
    const removed = await ctx.tx.subscriptionDecision.deleteMany({
      where: { portfolioId: ctx.portfolioId, fingerprint: body.key, action: 'DISMISS' },
    });
    if (!removed.count) {
      ctx.declareNoAudit();
      return;
    }
    ctx.declareAudit({
      category: 'series',
      action: 'series.subscription.restore',
      metadata: { fingerprint: body.key },
    });
  }
}
