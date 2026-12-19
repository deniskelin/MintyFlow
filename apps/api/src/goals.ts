import {
  BadRequestException,
  Body,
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
import { ledger, type Kopeks } from '@mintyflow/core';
import { goalContributionsSchema, goalSaveInputSchema, type GoalView, type PlanGoal } from '@mintyflow/contracts';
import { Access, AuthGuard, nameOf } from './access.js';
import { audit } from './audit.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { Database } from './database.js';
import { accessible, writable } from './portfolio-access.js';
import type { Prisma } from './generated/prisma/client.js';

const goalSelect = {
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

function storedContributions(raw: unknown) {
  const parsed = goalContributionsSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

function present(row: GoalRow): PlanGoal {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    name: row.name,
    targetAmount: row.targetAmount.toString(),
    targetDate: row.targetDate,
    accountIds: row.accounts.map((item) => item.accountId),
    contributions: storedContributions(row.contributions),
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

function contributionSum(contributions: PlanGoal['contributions'], today: string, targetDate: string) {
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

async function validateGoal(tx: Prisma.TransactionClient, portfolioId: string, body: unknown) {
  const parsed = goalSaveInputSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException();
  const name = nameOf(parsed.data);
  const contributions = parsed.data.contributions;
  if (contributions.length > 100) throw new BadRequestException();
  const accountIds = [...new Set(parsed.data.accountIds)];
  if (accountIds.length !== parsed.data.accountIds.length || accountIds.length > 50)
    throw new BadRequestException();
  if (accountIds.length) {
    const accounts = await tx.account.findMany({
      where: { id: { in: accountIds }, archivedOn: null, type: { portfolioId } },
      select: { id: true },
    });
    if (accounts.length !== accountIds.length) throw new BadRequestException();
  }
  return {
    name,
    targetAmount: BigInt(parsed.data.targetAmount),
    targetDate: parsed.data.targetDate,
    accountIds,
    contributions,
  };
}

@Controller('api/portfolios/:portfolioId/goals')
@UseGuards(AuthGuard)
export class GoalsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async list(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Query('today') rawToday: string,
  ): Promise<GoalView[]> {
    const { userId } = await this.access.require(cookie);
    const today = dateOnly(rawToday);
    return this.db.$transaction(
      async (tx) => {
        const portfolio = await tx.portfolio.findFirst({
          where: { id: portfolioId, ...accessible(userId) },
          select: { id: true },
        });
        if (!portfolio) throw new NotFoundException();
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
  async create(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: unknown,
  ): Promise<PlanGoal> {
    const { userId } = await this.access.require(cookie);
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const data = await validateGoal(tx, portfolioId, body);
      const row = await tx.planGoal.create({
        data: {
          portfolioId,
          name: data.name,
          targetAmount: data.targetAmount,
          targetDate: data.targetDate,
          contributions: data.contributions,
          accounts: { create: data.accountIds.map((accountId) => ({ accountId })) },
        },
        select: goalSelect,
      });
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'goal.create',
        portfolioIds: [portfolioId],
        entityId: row.id,
      });
      return present(row);
    });
  }

  @Post(':id')
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<PlanGoal> {
    const { userId } = await this.access.require(cookie);
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const existing = await tx.planGoal.findFirst({ where: { id, portfolioId }, select: { id: true } });
      if (!existing) throw new NotFoundException();
      const data = await validateGoal(tx, portfolioId, body);
      const row = await tx.planGoal.update({
        where: { id },
        data: {
          name: data.name,
          targetAmount: data.targetAmount,
          targetDate: data.targetDate,
          contributions: data.contributions,
          accounts: {
            deleteMany: {},
            create: data.accountIds.map((accountId) => ({ accountId })),
          },
        },
        select: goalSelect,
      });
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'goal.update',
        portfolioIds: [portfolioId],
        entityId: id,
      });
      return present(row);
    });
  }

  @Post(':id/remove')
  @HttpCode(204)
  async remove(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const { userId } = await this.access.require(cookie);
    await this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const result = await tx.planGoal.deleteMany({ where: { id, portfolioId } });
      if (!result.count) throw new NotFoundException();
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'goal.remove',
        portfolioIds: [portfolioId],
        entityId: id,
      });
    });
  }
}
