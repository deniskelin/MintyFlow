import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  accountId as brandAccountId,
  goalSchedule,
  kopeks,
  ledger,
  operationId as brandOperationId,
  type GoalScheduleBlocker as CoreGoalScheduleBlocker,
  type GoalScheduleLimiting,
  type GoalSchedulePlanned,
  type GoalScheduleResult,
} from '@mintyflow/core';
import type {
  GoalLinkedTransfer,
  GoalSaveInput,
  GoalScheduleApplyInput,
  GoalScheduleApplyResponse,
  GoalScheduleInput,
  GoalScheduleResponse,
  GoalView,
  PlanGoal,
} from '@mintyflow/contracts';
import { AuthGuard, nameOf } from './access.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation, progressOf } from './core-adapters.js';
import { Database } from './database.js';
import { coreEnvelopes } from './envelopes.js';
import { applyPurchasePosition } from './purchase.js';
import { accessible, writable } from './portfolio-access.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import { GoalStore } from './storage/collections.js';
import type { Prisma } from './generated/prisma/client.js';

export const goalSelect = {
  id: true,
  portfolioId: true,
  name: true,
  targetAmount: true,
  targetDate: true,
  contributions: true,
  accounts: { select: { accountId: true }, orderBy: { accountId: 'asc' } },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PlanGoalSelect;

const schedulePortfolioSelect = {
  id: true,
  minimum: true,
  archived: true,
  types: typeQuery,
  operations: operationQuery,
  envelopes: {
    orderBy: { id: 'asc' },
    select: { id: true, categoryId: true, month: true, amount: true },
  },
} satisfies Prisma.PortfolioSelect;

type GoalRow = Prisma.PlanGoalGetPayload<{ select: typeof goalSelect }>;
type SchedulePortfolio = Prisma.PortfolioGetPayload<{ select: typeof schedulePortfolioSelect }>;
type ScheduleOperation = SchedulePortfolio['operations'][number];
type LinkOperation = Prisma.OperationGetPayload<{ include: { payments: true; splits: true } }>;

export function present(row: GoalRow): PlanGoal {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    name: row.name,
    targetAmount: row.targetAmount.toString(),
    targetDate: row.targetDate,
    accountIds: row.accounts.map((item) => item.accountId),
    contributions: GoalStore.decodeContributions(row.contributions),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function pad(value: number, length: number) {
  return String(value).padStart(length, '0');
}

function monthlyDates(start: string, through: string) {
  const [startYear = 0, startMonth = 1, startDay = 1] = start.split('-').map(Number);
  const dates: string[] = [];
  let year = startYear;
  let month = startMonth;
  for (let guard = 0; guard < 1200; guard++) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(Math.min(startDay, lastDay), 2)}`;
    if (date > through) break;
    dates.push(date);
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return dates;
}

export function contributionSum(contributions: PlanGoal['contributions'], today: string, targetDate: string) {
  if (targetDate < today) return 0n;
  let total = 0n;
  for (const contribution of contributions) {
    const amount = BigInt(contribution.amount);
    if (!contribution.recurring) {
      if (contribution.date >= today && contribution.date <= targetDate) total += amount;
      continue;
    }
    for (const date of monthlyDates(contribution.date, targetDate)) {
      if (date >= today) total += amount;
    }
  }
  return total;
}

function legacyContributions(goal: PlanGoal, today: string, targetDate: string): GoalSchedulePlanned[] {
  if (targetDate < today) return [];
  const result: GoalSchedulePlanned[] = [];
  for (const contribution of goal.contributions) {
    const amount = kopeks(BigInt(contribution.amount));
    if (!contribution.recurring) {
      if (contribution.date >= today && contribution.date <= targetDate)
        result.push({ date: dateOnly(contribution.date), amount });
      continue;
    }
    for (const date of monthlyDates(contribution.date, targetDate)) {
      if (date >= today) result.push({ date: dateOnly(date), amount });
    }
  }
  return result;
}

type LinkedRaw = {
  groupId: string;
  date: string;
  amount: bigint;
  paid: bigint;
  remaining: bigint;
  sourceAccountId: string | null;
  destinationAccountId: string | null;
  cancelled: boolean;
};

type LinkedAnalysis = {
  linked: LinkedRaw[];
  planned: GoalSchedulePlanned[];
};

function analyzeLinked(
  goal: GoalRow,
  operations: readonly (ScheduleOperation | LinkOperation)[],
  extraRows: readonly LinkOperation[],
  today: string,
  targetDate: string,
  linkGroupIds: readonly string[] = [],
): LinkedAnalysis {
  const all = new Map<string, ScheduleOperation | LinkOperation>();
  for (const operation of [...operations, ...extraRows]) all.set(operation.id, operation);
  const requestedGroups = new Set(linkGroupIds);
  const groups = new Set<string>();
  for (const operation of all.values()) {
    if (!operation.group || (operation.kind !== 'TRANSFER_IN' && operation.kind !== 'TRANSFER_OUT')) continue;
    if (operation.goalId === goal.id || (operation.goalId === null && requestedGroups.has(operation.group)))
      groups.add(operation.group);
  }
  const byGroup = new Map<string, (ScheduleOperation | LinkOperation)[]>();
  for (const operation of all.values()) {
    if (!operation.group || (operation.kind !== 'TRANSFER_IN' && operation.kind !== 'TRANSFER_OUT')) continue;
    const list = byGroup.get(operation.group);
    if (list) list.push(operation);
    else byGroup.set(operation.group, [operation]);
  }
  const linked: LinkedRaw[] = [];
  const planned: GoalSchedulePlanned[] = [];
  for (const groupId of groups) {
    const legs = byGroup.get(groupId) ?? [];
    const out = legs.find((leg) => leg.kind === 'TRANSFER_OUT');
    const incoming = legs.find((leg) => leg.kind === 'TRANSFER_IN');
    if (!incoming) continue;
    const leg = out ?? incoming;
    const progress = progressOf(leg);
    const cancelled = legs.some((item) => item.cancelled);
    const remaining = cancelled ? 0n : progress.outstanding;
    linked.push({
      groupId,
      date: leg.due,
      amount: leg.amount,
      paid: progress.paid,
      remaining,
      sourceAccountId: out?.accountId ?? null,
      destinationAccountId: incoming.accountId,
      cancelled,
    });
    if (remaining > 0n && leg.due <= targetDate)
      planned.push({ date: dateOnly(leg.due), amount: kopeks(remaining) });
  }
  return { linked, planned };
}

function presentLinked(item: LinkedRaw): GoalLinkedTransfer {
  return {
    groupId: item.groupId,
    date: item.date,
    amount: item.amount.toString(),
    paid: item.paid.toString(),
    remaining: item.remaining.toString(),
    sourceAccountId: item.sourceAccountId,
    destinationAccountId: item.destinationAccountId,
    cancelled: item.cancelled,
  };
}

function linkedProjection(linked: readonly LinkedRaw[], today: string, targetDate: string) {
  if (targetDate < today) return 0n;
  let total = 0n;
  for (const item of linked)
    if (item.remaining > 0n && item.date >= today && item.date <= targetDate) total += item.remaining;
  return total;
}

async function validateGoal(tx: Prisma.TransactionClient, portfolioId: string, body: GoalSaveInput) {
  const name = nameOf(body);
  const contributions = body.contributions;
  if (contributions.length > 100) throw new BadRequestException();
  const accountIds = [...new Set(body.accountIds)];
  if (accountIds.length !== body.accountIds.length || accountIds.length > 50) throw new BadRequestException();
  if (accountIds.length) {
    const accounts = await tx.account.findMany({
      where: { id: { in: accountIds }, archivedOn: null, type: { portfolioId } },
      select: { id: true },
    });
    if (accounts.length !== accountIds.length) throw new BadRequestException();
  }
  return {
    name,
    targetAmount: BigInt(body.targetAmount),
    targetDate: body.targetDate,
    accountIds,
    contributions,
  };
}

function horizon(today: string, through: string) {
  const todayDate = dateOnly(today);
  const throughDate = dateOnly(through);
  const end = new Date(todayDate);
  end.setUTCMonth(end.getUTCMonth() + 36, 1);
  if (throughDate < todayDate || Date.parse(throughDate) >= end.getTime()) throw new BadRequestException();
  return { todayDate, throughDate };
}

function inputTokenFields(body: GoalScheduleInput | GoalScheduleApplyInput) {
  return {
    today: body.today,
    horizon: body.horizon,
    sourceAccountId: body.sourceAccountId,
    destinationAccountId: body.destinationAccountId,
    anchor: body.anchor,
    linkGroupIds: body.linkGroupIds ?? [],
  };
}

function scheduleToken(
  userId: string,
  portfolioId: string,
  portfolio: SchedulePortfolio,
  goal: GoalRow,
  body: GoalScheduleInput | GoalScheduleApplyInput,
  extraRows: readonly LinkOperation[],
) {
  const extra = [...extraRows].sort((a, b) => a.id.localeCompare(b.id));
  return createHash('sha256')
    .update(
      JSON.stringify(
        { v: 1, userId, portfolioId, portfolio, goal, input: inputTokenFields(body), extra },
        (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value),
      ),
    )
    .digest('hex');
}

function presentBlocker(blocker: CoreGoalScheduleBlocker) {
  return { ...blocker, amount: String(blocker.amount) };
}

function presentLimiting(limiting: GoalScheduleLimiting | null) {
  return limiting ? { ...limiting, amount: String(limiting.amount) } : null;
}

function presentSchedule(result: GoalScheduleResult): Omit<GoalScheduleResponse, 'token'> {
  return {
    status: result.status,
    complete: result.complete,
    reason: result.reason,
    today: result.today,
    horizon: result.horizon,
    targetDate: result.targetDate,
    targetAmount: String(result.targetAmount),
    saved: String(result.saved),
    planned: String(result.planned),
    remaining: String(result.remaining),
    contributions: result.contributions.map((item) => ({
      ...item,
      amount: String(item.amount),
      balanceAfter: String(item.balanceAfter),
      freeAfter: String(item.freeAfter),
      remainingAfter: String(item.remainingAfter),
      blockers: item.blockers.map(presentBlocker),
      limiting: presentLimiting(item.limiting),
      reducedAmount: item.reducedAmount === null ? null : String(item.reducedAmount),
    })),
    shortfall: String(result.shortfall),
    achievableDate: result.achievableDate,
    horizonLimited: result.horizonLimited,
    blockers: result.blockers.map(presentBlocker),
    limiting: presentLimiting(result.limiting),
  };
}

function computeSchedule(
  portfolio: SchedulePortfolio,
  goal: GoalRow,
  body: GoalScheduleInput,
  extraRows: readonly LinkOperation[],
): Omit<GoalScheduleResponse, 'token'> {
  const { todayDate, throughDate } = horizon(body.today, body.horizon);
  const goalData = present(goal);
  if (!goalData.accountIds.includes(body.destinationAccountId)) throw new BadRequestException();
  const accounts = portfolio.types.flatMap((type) =>
    type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
  );
  const operations = portfolio.operations.map(coreOperation);
  const actual = ledger(accounts, operations, todayDate, todayDate).accounts;
  const balances = new Map<string, bigint>(actual.map((account) => [account.id, account.balance]));
  let saved = 0n;
  for (const id of goalData.accountIds) saved += balances.get(id) ?? 0n;
  const linked = analyzeLinked(
    goal,
    portfolio.operations,
    extraRows,
    todayDate,
    goal.targetDate,
    body.linkGroupIds ?? [],
  );
  const plannedContributions = [...legacyContributions(goalData, todayDate, goal.targetDate), ...linked.planned];
  const anchor =
    body.anchor.kind === 'DAY_OF_MONTH'
      ? ({ kind: 'DAY_OF_MONTH', day: body.anchor.day } as const)
      : {
          kind: 'AFTER_INCOME' as const,
          operationId: body.anchor.operationId ? brandOperationId(body.anchor.operationId) : undefined,
        };
  const result = goalSchedule({
    accounts,
    operations,
    envelopes: coreEnvelopes(portfolio.envelopes),
    today: todayDate,
    horizon: throughDate,
    targetAmount: kopeks(goal.targetAmount),
    targetDate: dateOnly(goal.targetDate),
    saved: kopeks(saved),
    sourceAccountId: brandAccountId(body.sourceAccountId),
    destinationAccountId: brandAccountId(body.destinationAccountId),
    minimum: kopeks(portfolio.minimum),
    anchor,
    plannedContributions,
  });
  return presentSchedule(result);
}

async function loadLinkGroups(tx: Prisma.TransactionClient, ids: readonly string[]): Promise<LinkOperation[]> {
  if (!ids.length) return [];
  return tx.operation.findMany({
    where: { group: { in: [...ids] }, purgeAt: null, suspended: false },
    include: { payments: { orderBy: { createdAt: 'asc' } }, splits: { orderBy: { categoryId: 'asc' } } },
    orderBy: { id: 'asc' },
  });
}

function validateLinkGroups(ids: readonly string[], rows: readonly LinkOperation[], goal: GoalRow, goalId: string) {
  if (new Set(ids).size !== ids.length) throw new BadRequestException();
  const byGroup = new Map<string, LinkOperation[]>();
  for (const row of rows) {
    if (!row.group) continue;
    const list = byGroup.get(row.group);
    if (list) list.push(row);
    else byGroup.set(row.group, [row]);
  }
  const seen = new Set<string>();
  for (const groupId of ids) {
    const legs = byGroup.get(groupId) ?? [];
    const out = legs.find((leg) => leg.kind === 'TRANSFER_OUT');
    const incoming = legs.find((leg) => leg.kind === 'TRANSFER_IN');
    if (
      !out ||
      !incoming ||
      out.transfer !== 'TRANSFER' ||
      legs.some((leg) => leg.cancelled) ||
      !goal.accounts.some((item) => item.accountId === incoming.accountId)
    )
      throw new BadRequestException();
    if (legs.some((leg) => leg.goalId !== null && leg.goalId !== goalId)) throw new ConflictException();
    seen.add(groupId);
  }
  if (seen.size !== ids.length) throw new BadRequestException();
  return [...byGroup.values()].flat();
}

@Controller('api/portfolios/:portfolioId/goals')
@UseGuards(AuthGuard)
export class GoalsController {
  constructor(private readonly db: Database) {}

  @Get()
  @PortfolioRead()
  async list(@Portfolio() ctx: ReadPortfolioRequest, @Query('today') rawToday: string): Promise<GoalView[]> {
    const { portfolioId } = ctx;
    const today = dateOnly(rawToday);
    return this.db.$transaction(
      async (tx) => {
        const goals = await tx.planGoal.findMany({
          where: { portfolioId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: goalSelect,
        });
        if (!goals.length) return [];
        const item = await tx.portfolio.findUnique({
          where: { id: portfolioId },
          select: { types: typeQuery, operations: operationQuery },
        });
        if (!item) throw new NotFoundException();
        const accounts = item.types.flatMap((type) =>
          type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
        );
        const actual = ledger(accounts, item.operations.map(coreOperation), today, today).accounts;
        const balances = new Map<string, bigint>(actual.map((account) => [account.id, account.balance]));
        return goals.map((row) => {
          const goal = present(row);
          let saved = 0n;
          for (const accountId of goal.accountIds) {
            const balance = balances.get(accountId);
            if (balance) saved += balance;
          }
          const linked = analyzeLinked(row, item.operations, [], today, goal.targetDate);
          const projected =
            saved +
            contributionSum(goal.contributions, today, goal.targetDate) +
            linkedProjection(linked.linked, today, goal.targetDate);
          return {
            ...goal,
            saved: saved.toString(),
            projected: projected.toString(),
            ...(linked.linked.length ? { linkedTransfers: linked.linked.map(presentLinked) } : {}),
          };
        });
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  @Post()
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: GoalSaveInput): Promise<PlanGoal> {
    const { tx, portfolioId } = ctx;
    const data = await validateGoal(tx, portfolioId, body);
    const row = await tx.planGoal.create({
      data: {
        portfolioId,
        name: data.name,
        targetAmount: data.targetAmount,
        targetDate: data.targetDate,
        contributions: GoalStore.encodeContributions(data.contributions),
        accounts: { create: data.accountIds.map((accountId) => ({ accountId })) },
      },
      select: goalSelect,
    });
    ctx.declareAudit({ category: 'portfolio', action: 'goal.create', entityId: row.id });
    return present(row);
  }

  @Post(':id')
  @PortfolioWrite()
  async save(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: GoalSaveInput,
  ): Promise<PlanGoal> {
    const { tx, portfolioId } = ctx;
    const existing = await tx.planGoal.findFirst({ where: { id, portfolioId }, select: { id: true } });
    if (!existing) throw new NotFoundException();
    const data = await validateGoal(tx, portfolioId, body);
    const row = await tx.planGoal.update({
      where: { id },
      data: {
        name: data.name,
        targetAmount: data.targetAmount,
        targetDate: data.targetDate,
        contributions: GoalStore.encodeContributions(data.contributions),
        accounts: {
          deleteMany: {},
          create: data.accountIds.map((accountId) => ({ accountId })),
        },
      },
      select: goalSelect,
    });
    ctx.declareAudit({ category: 'portfolio', action: 'goal.update', entityId: id });
    return present(row);
  }

  @Post(':id/schedule-preview')
  @HttpCode(200)
  @PortfolioRead()
  async preview(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: GoalScheduleInput,
  ): Promise<GoalScheduleResponse> {
    if (ctx.archived) throw new ForbiddenException();
    return this.db.$transaction(
      async (tx) => {
        const portfolio = await tx.portfolio.findFirst({
          where: { id: ctx.portfolioId, archived: false, ...accessible(ctx.userId) },
          select: schedulePortfolioSelect,
        });
        if (!portfolio) throw new NotFoundException();
        const goal = await tx.planGoal.findFirst({
          where: { id, portfolioId: ctx.portfolioId },
          select: goalSelect,
        });
        if (!goal) throw new NotFoundException();
        const linkIds = body.linkGroupIds ?? [];
        const extraRows = await loadLinkGroups(tx, linkIds);
        if (linkIds.length) {
          const portfolioIds = [...new Set(extraRows.map((row) => row.portfolioId))];
          const allowed = await tx.portfolio.findMany({
            where: { id: { in: portfolioIds }, ...accessible(ctx.userId) },
            select: { id: true },
          });
          if (allowed.length !== portfolioIds.length) throw new NotFoundException();
        }
        validateLinkGroups(linkIds, extraRows, goal, id);
        const result = computeSchedule(portfolio, goal, body, extraRows);
        const token = scheduleToken(ctx.userId, ctx.portfolioId, portfolio, goal, body, extraRows);
        return { ...result, token };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  @Post(':id/schedule-apply')
  @PortfolioWrite()
  async apply(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: GoalScheduleApplyInput,
  ): Promise<GoalScheduleApplyResponse> {
    const { tx, portfolioId, userId } = ctx;
    const portfolio = await tx.portfolio.findFirst({
      where: { id: portfolioId, archived: false },
      select: schedulePortfolioSelect,
    });
    if (!portfolio) throw new NotFoundException();
    const goal = await tx.planGoal.findFirst({ where: { id, portfolioId }, select: goalSelect });
    if (!goal) throw new NotFoundException();
    const linkIds = body.linkGroupIds ?? [];
    const extraRows = await loadLinkGroups(tx, linkIds);
    for (const otherId of [...new Set(extraRows.map((row) => row.portfolioId))].sort()) {
      if (otherId !== portfolioId) await writable(tx, otherId, userId);
    }
    validateLinkGroups(linkIds, extraRows, goal, id);
    const token = scheduleToken(userId, portfolioId, portfolio, goal, body, extraRows);
    if (body.token !== token) throw new ConflictException();
    const { todayDate } = horizon(body.today, body.horizon);
    const result = computeSchedule(portfolio, goal, body, extraRows);
    if (result.status === 'INVALID') throw new BadRequestException();
    for (const groupId of linkIds) {
      await tx.operation.updateMany({
        where: { group: groupId, goalId: null },
        data: { goalId: id },
      });
    }
    const created: string[] = [];
    for (const contribution of result.contributions) {
      if (contribution.status !== 'OK') continue;
      const date = dateOnly(contribution.date);
      const position = await applyPurchasePosition(tx, portfolio.operations, contribution.date, todayDate, {
        slot: contribution.slot,
        beforeOperationId: contribution.beforeOperationId,
        afterOperationId: contribution.afterOperationId,
      });
      const group = randomUUID();
      const amount = BigInt(contribution.amount);
      const base = {
        group,
        transfer: 'TRANSFER',
        goalId: id,
        portfolioId,
        authorId: userId,
        planned: date,
        due: date,
        amount,
        position,
        name: '',
        comment: '',
        closed: false,
        tags: [] as string[],
      };
      await tx.operation.create({
        data: { ...base, kind: 'TRANSFER_OUT', accountId: body.sourceAccountId },
      });
      await tx.operation.create({
        data: { ...base, kind: 'TRANSFER_IN', accountId: body.destinationAccountId },
      });
      created.push(group);
    }
    const groups = [...new Set([...created, ...linkIds])];
    if (created.length || linkIds.length) {
      ctx.declareAudit({
        category: 'portfolio',
        action: 'goal.schedule',
        entityId: id,
        metadata: { created: created.length, linked: linkIds.length },
      });
    } else {
      ctx.declareNoAudit();
    }
    return {
      goal: present(goal),
      groups,
      created,
      linked: linkIds,
    };
  }

  @Post(':id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const { tx, portfolioId } = ctx;
    const result = await tx.planGoal.deleteMany({ where: { id, portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'portfolio', action: 'goal.remove', entityId: id });
  }
}
