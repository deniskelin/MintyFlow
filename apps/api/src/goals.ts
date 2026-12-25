import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ledger, type Kopeks } from '@mintyflow/core';
import type { GoalSaveInput, GoalView, PlanGoal } from '@mintyflow/contracts';
import { AuthGuard, nameOf } from './access.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { Database } from './database.js';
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

type GoalRow = Prisma.PlanGoalGetPayload<{ select: typeof goalSelect }>;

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
        const balances = new Map<string, Kopeks>(actual.map((account) => [account.id, account.balance]));
        return goals.map((row) => {
          const goal = present(row);
          let saved = 0n;
          for (const accountId of goal.accountIds) {
            const balance = balances.get(accountId);
            if (balance) saved += balance;
          }
          const projected = saved + contributionSum(goal.contributions, today, goal.targetDate);
          return {
            ...goal,
            saved: saved.toString(),
            projected: projected.toString(),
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
