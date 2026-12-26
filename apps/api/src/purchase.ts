import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  accountId as brandAccountId,
  kopeks,
  operationId as brandOperationId,
  purchaseCheck,
  purchaseCheckView,
} from '@mintyflow/core';
import type { PurchaseCheckInput, PurchaseCheckResponse, PurchasePlanInput } from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { Database } from './database.js';
import { coreEnvelopes } from './envelopes.js';
import { tagsOf } from './operations.js';
import { ReadsPlan } from './plan-read.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import type { Prisma } from './generated/prisma/client.js';

const purchasePortfolioSelect = {
  minimum: true,
  types: typeQuery,
  operations: operationQuery,
  envelopes: {
    orderBy: { id: 'asc' },
    select: { id: true, categoryId: true, month: true, amount: true },
  },
  categories: { orderBy: { id: 'asc' }, select: { id: true, archived: true } },
} satisfies Prisma.PortfolioSelect;

type PurchasePortfolio = Prisma.PortfolioGetPayload<{ select: typeof purchasePortfolioSelect }>;

function horizon(today: string, through: string) {
  const todayDate = dateOnly(today);
  const throughDate = dateOnly(through);
  const end = new Date(todayDate);
  end.setUTCMonth(end.getUTCMonth() + 36, 1);
  if (throughDate < todayDate || Date.parse(throughDate) >= end.getTime()) throw new BadRequestException();
  return { todayDate, throughDate };
}

function categoryOf(value: string | null | undefined) {
  return value ? value : null;
}

async function loadPurchasePortfolio(
  tx: Prisma.TransactionClient,
  portfolioId: string,
): Promise<PurchasePortfolio> {
  const portfolio = await tx.portfolio.findFirst({
    where: { id: portfolioId, archived: false },
    select: purchasePortfolioSelect,
  });
  if (!portfolio) throw new NotFoundException();
  return portfolio;
}

function assertCategory(portfolio: PurchasePortfolio, categoryId: string | null) {
  if (categoryId && !portfolio.categories.some((category) => category.id === categoryId && !category.archived))
    throw new NotFoundException();
}

function assertBeforeIncome(portfolio: PurchasePortfolio, before: string | null, through: string) {
  if (
    before &&
    !portfolio.operations.some(
      (operation) =>
        operation.id === before &&
        operation.kind === 'INCOME' &&
        !operation.closed &&
        !operation.cancelled &&
        operation.due === through,
    )
  )
    throw new ConflictException();
}

function tokenFor(
  userId: string,
  portfolioId: string,
  portfolio: PurchasePortfolio,
  input: {
    today: string;
    through: string;
    price: string;
    accountId: string;
    categoryId: string | null;
    before: string | null;
  },
) {
  return createHash('sha256')
    .update(
      JSON.stringify({ v: 1, userId, portfolioId, portfolio, input }, (_, value: unknown) =>
        typeof value === 'bigint' ? String(value) : value,
      ),
    )
    .digest('hex');
}

type PositionOperation = {
  id: string;
  due: string;
  position: bigint;
  closed?: boolean;
  payments: readonly { date: string }[];
};

function maxPosition(operations: readonly PositionOperation[]) {
  return operations.reduce((max, operation) => (operation.position > max ? operation.position : max), 0n);
}

function positionFor(
  operations: readonly PositionOperation[],
  date: string,
  today: string,
  evaluation: { slot: number; beforeOperationId: string | null; afterOperationId: string | null },
) {
  const byId = new Map(operations.map((operation) => [operation.id, operation]));
  const dayOperations = operations.filter(
    (operation) => operation.due === date || operation.payments.some((payment) => payment.date === date),
  );
  const before = evaluation.beforeOperationId ? byId.get(evaluation.beforeOperationId) : undefined;
  if (!before) return maxPosition(dayOperations) + 1n;
  const after = evaluation.afterOperationId ? byId.get(evaluation.afterOperationId) : undefined;
  const actualToday =
    date === today
      ? operations.filter((operation) => operation.payments.some((payment) => payment.date === date))
      : [];
  const floor = actualToday.length ? maxPosition(actualToday) : undefined;
  const lower =
    after && floor !== undefined ? (after.position > floor ? after.position : floor) : (after?.position ?? floor);
  if (lower === undefined) return before.position - 1n;
  if (before.position > lower + 1n) return lower + 1n;
  const position = lower + 1n;
  return { position, shift: position - before.position + 1n, from: before.position };
}

export async function applyPurchasePosition(
  tx: Prisma.TransactionClient,
  operations: readonly PositionOperation[],
  date: string,
  today: string,
  evaluation: { slot: number; beforeOperationId: string | null; afterOperationId: string | null },
) {
  const planned = positionFor(operations, date, today, evaluation);
  if (typeof planned === 'bigint') return planned;
  const targets = operations
    .filter(
      (operation) =>
        operation.position >= planned.from &&
        (operation.due === date || operation.payments.some((payment) => payment.date === date)) &&
        !(date === today && operation.closed && operation.payments.some((payment) => payment.date === date)),
    )
    .map((operation) => operation.id);
  if (targets.length)
    await tx.operation.updateMany({
      where: { id: { in: targets } },
      data: { position: { increment: planned.shift } },
    });
  return planned.position;
}

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class PurchaseController {
  constructor(private readonly db: Database) {}

  @Post(':id/purchase-check')
  @HttpCode(200)
  @ReadsPlan()
  @PortfolioRead()
  async check(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Body() body: PurchaseCheckInput,
  ): Promise<PurchaseCheckResponse> {
    const { todayDate, throughDate } = horizon(body.today, body.through);
    const categoryId = categoryOf(body.categoryId);
    const before = categoryOf(body.before);
    const requested = body.date === undefined ? undefined : dateOnly(body.date);
    if (requested !== undefined && (requested < todayDate || requested > throughDate))
      throw new BadRequestException();
    const portfolio = await this.db.$transaction((tx) => loadPurchasePortfolio(tx, ctx.portfolioId), {
      isolationLevel: 'RepeatableRead',
    });
    assertCategory(portfolio, categoryId);
    assertBeforeIncome(portfolio, before, throughDate);
    const result = purchaseCheckView(
      portfolio.types,
      portfolio.operations,
      todayDate,
      throughDate,
      portfolio.minimum,
      body.price,
      body.accountId,
      categoryId,
      requested,
      coreEnvelopes(portfolio.envelopes),
      before ?? undefined,
    );
    const token = tokenFor(ctx.userId, ctx.portfolioId, portfolio, {
      today: todayDate,
      through: throughDate,
      price: body.price,
      accountId: body.accountId,
      categoryId,
      before,
    });
    return { ...result, token };
  }

  @Post(':portfolioId/purchase-plan')
  @PortfolioWrite()
  async plan(@Portfolio() ctx: WritePortfolioRequest, @Body() body: PurchasePlanInput) {
    const { tx, portfolioId, userId } = ctx;
    const { todayDate, throughDate } = horizon(body.today, body.through);
    const chosenDate = dateOnly(body.date);
    if (chosenDate < todayDate || chosenDate > throughDate) throw new BadRequestException();
    const categoryId = categoryOf(body.categoryId);
    const before = categoryOf(body.before);
    const portfolio = await loadPurchasePortfolio(tx, portfolioId);
    assertCategory(portfolio, categoryId);
    assertBeforeIncome(portfolio, before, throughDate);
    const name = (body.name ?? '').trim();
    const comment = (body.comment ?? '').trim();
    if (name.includes('\0') || comment.includes('\0') || name.length > 120 || comment.length > 2000)
      throw new BadRequestException();
    const token = tokenFor(userId, portfolioId, portfolio, {
      today: todayDate,
      through: throughDate,
      price: body.price,
      accountId: body.accountId,
      categoryId,
      before,
    });
    if (body.token !== token) throw new ConflictException();
    const accounts = portfolio.types.flatMap((type) =>
      type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
    );
    const operations = portfolio.operations.map(coreOperation);
    const result = purchaseCheck({
      accounts,
      operations,
      envelopes: coreEnvelopes(portfolio.envelopes),
      today: todayDate,
      through: throughDate,
      minimum: kopeks(portfolio.minimum),
      price: kopeks(BigInt(body.price)),
      accountId: brandAccountId(body.accountId),
      categoryId,
      date: chosenDate,
      ...(before ? { before: brandOperationId(before) } : {}),
    });
    if (result.status === 'INVALID') throw new BadRequestException();
    const evaluation = result.requested;
    if (
      result.status !== 'OK' ||
      !result.complete ||
      !evaluation ||
      !evaluation.available ||
      evaluation.date !== chosenDate ||
      evaluation.slot !== body.slot
    )
      throw new ConflictException();
    const position = await applyPurchasePosition(tx, portfolio.operations, chosenDate, todayDate, evaluation);
    const created = await tx.operation.create({
      data: {
        portfolioId,
        authorId: userId,
        kind: 'EXPENSE',
        planned: chosenDate,
        due: chosenDate,
        amount: kopeks(BigInt(body.price)),
        closed: false,
        categoryId,
        name,
        comment,
        accountId: brandAccountId(body.accountId),
        position,
        tags: tagsOf(body.tags),
      },
      select: { id: true },
    });
    ctx.declareAudit({ category: 'operations', action: 'operation.create', entityId: created.id });
    return created;
  }
}
