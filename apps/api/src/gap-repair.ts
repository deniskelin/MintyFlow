import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  accountId,
  daysBetween,
  kopeks,
  operationId,
  plusDays,
  repairGap,
  toDateOnly,
  type AccountId,
  type DateOnly,
  type GapChange,
  type GapRepairInput,
  type GapRepairResult as CoreGapRepairResult,
  type Kopeks,
} from '@mintyflow/core';
import type {
  GapChange as ContractGapChange,
  GapRepairApplyInput,
  GapRepairApplyResponse,
  GapRepairPreviewInput,
  GapRepairResult as ContractGapRepairResult,
} from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { CreditReport } from './credit/index.js';
import { coreEnvelopes } from './envelopes.js';
import { Portfolio, PortfolioPreview, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { SeriesPlan } from './series/index.js';
import type { Prisma } from './generated/prisma/client.js';

function unsigned(value: string | undefined, name: string) {
  if (value === undefined) return kopeks(0n);
  if (!/^\d{1,18}$/.test(value)) throw new BadRequestException();
  const parsed = BigInt(value);
  if (name === 'feeRate' && parsed > 10000n) throw new BadRequestException();
  return kopeks(parsed);
}

function money(value: Kopeks) {
  return String(value);
}

function serializeChange(change: GapChange): ContractGapChange {
  switch (change.type) {
    case 'TRANSFER':
      return {
        ...change,
        fromAccountId: change.fromAccountId,
        toAccountId: change.toAccountId,
        feeAccountId: change.feeAccountId ? change.feeAccountId : null,
        amount: money(change.amount),
        fee: money(change.fee),
        position: String(change.position),
      };
    case 'MOVE':
      return {
        ...change,
        operationId: change.operationId,
        operationIds: change.operationIds,
      };
    case 'REDUCE':
      return {
        ...change,
        operationId: change.operationId,
        previousAmount: money(change.previousAmount),
        amount: money(change.amount),
      };
    case 'REORDER':
      return {
        ...change,
        operationId: change.operationId,
        otherId: change.otherId,
        position: String(change.position),
        otherPosition: String(change.otherPosition),
      };
  }
}

function serializeGap(result: CoreGapRepairResult): ContractGapRepairResult {
  const deficits = result.baseline.deficits.map((deficit) => ({
    kind: deficit.kind,
    date: deficit.date,
    operationId: deficit.operationId ? (deficit.operationId as string) : null,
    accountId: deficit.accountId ? (deficit.accountId as string) : null,
    amount: money(deficit.amount),
  }));
  return {
    problem: result.problem
      ? {
          kind: result.problem.kind,
          operationId: result.problem.operationId ? result.problem.operationId : null,
          accountId: result.problem.accountId ? result.problem.accountId : null,
          date: result.problem.date,
          amount: money(result.problem.amount),
          freeAfter: money(result.problem.freeAfter),
        }
      : null,
    incomplete: result.incomplete,
    issues: result.issues.map((issue) => ({
      code: issue.code,
      operationId: issue.operationId,
      accountId: issue.accountId ? (issue.accountId as string) : null,
      name: issue.name,
      date: issue.date,
    })),
    baseline: {
      freeLow: money(result.baseline.freeLow),
      freeLowDate: result.baseline.freeLowDate,
      remainingGap: money(result.baseline.remainingGap),
      deficits,
      recoveryDate: result.baseline.recoveryDate,
    },
    options: result.options.map((option) => ({
      id: option.id,
      type: option.type,
      change: serializeChange(option.change),
      resolvesProblem: option.resolvesProblem,
      recommended: option.recommended,
      reasons: option.reasons,
      comparison: {
        freeLow: money(option.comparison.freeLow),
        freeLowDate: option.comparison.freeLowDate,
        freeLowDelta: money(option.comparison.freeLowDelta),
        accountLows: option.comparison.accountLows.map((item) => ({
          accountId: item.accountId,
          low: money(item.low),
          baselineLow: money(item.baselineLow),
          delta: money(item.delta),
        })),
        newDeficits: option.comparison.newDeficits.map((deficit) => ({
          kind: deficit.kind,
          date: deficit.date,
          operationId: deficit.operationId ? (deficit.operationId as string) : null,
          accountId: deficit.accountId ? (deficit.accountId as string) : null,
          amount: money(deficit.amount),
        })),
        remainingGap: money(option.comparison.remainingGap),
        deficitDelta: money(option.comparison.deficitDelta),
        recoveryDate: option.comparison.recoveryDate,
        baselineRecoveryDate: option.comparison.baselineRecoveryDate,
      },
    })),
    explanation: result.explanation,
    token: result.token,
  };
}

type Loaded = {
  input: GapRepairInput;
  focus: { operationId?: ReturnType<typeof operationId>; date?: DateOnly } | undefined;
};

async function loadInput(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  body: GapRepairPreviewInput,
): Promise<Loaded> {
  const today = dateOnly(body.today);
  const through = dateOnly(body.through);
  if (through < today) throw new BadRequestException();
  const item = await tx.portfolio.findUnique({
    where: { id: portfolioId },
    select: {
      minimum: true,
      types: typeQuery,
      operations: operationQuery,
      envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
    },
  });
  if (!item) throw new NotFoundException();
  const accounts = item.types.flatMap((type) =>
    type.accounts.map((account) => ({
      ...coreAccount(account, type.base, type.rules),
      portfolioId,
      name: account.name,
    })),
  );
  const operations = item.operations.map((operation) => ({
    ...coreOperation(operation),
    portfolioId,
    name: operation.name,
    creditKey: operation.creditKey ?? null,
    seriesId: operation.seriesId ?? null,
    transfer: operation.transfer ?? null,
  }));
  const feeAccount = body.feeAccount ? accountId(body.feeAccount) : null;
  const fixed = unsigned(body.fee, 'fee');
  const rate = unsigned(body.feeRate, 'feeRate');
  const hasFee = body.fee !== undefined || body.feeRate !== undefined || !!body.feeAccount;
  const input: GapRepairInput = {
    accounts,
    operations,
    today,
    through,
    minimum: kopeks(item.minimum),
    envelopes: coreEnvelopes(item.envelopes),
    ...(hasFee
      ? {
          fee: {
            fixed,
            basisPoints: rate,
            ...(feeAccount ? { accountId: feeAccount } : {}),
          },
        }
      : {}),
  };
  const focus = body.operationId
    ? { operationId: operationId(body.operationId) }
    : body.date
      ? { date: dateOnly(body.date) }
      : undefined;
  return { input, focus };
}

async function applyTransfer(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  userId: string,
  change: Extract<GapChange, { type: 'TRANSFER' }>,
): Promise<string> {
  const ids = [change.fromAccountId, change.toAccountId, ...(change.feeAccountId ? [change.feeAccountId] : [])];
  const accounts = await tx.account.findMany({
    where: { id: { in: ids }, archivedOn: null, type: { portfolioId } },
    select: { id: true, opening: true },
  });
  if (accounts.length !== new Set(ids as string[]).size) throw new ConflictException();
  for (const account of accounts) {
    if (account.opening > change.date) throw new ConflictException();
  }
  const group = randomUUID();
  const date = change.date;
  const legs: { kind: 'TRANSFER_OUT' | 'TRANSFER_IN' | 'FEE'; accountId: AccountId; amount: Kopeks }[] = [
    { kind: 'TRANSFER_OUT', accountId: change.fromAccountId, amount: change.amount },
    { kind: 'TRANSFER_IN', accountId: change.toAccountId, amount: change.amount },
  ];
  if (change.fee > 0n) {
    legs.push({
      kind: 'FEE',
      accountId: change.feeAccountId ?? change.fromAccountId,
      amount: change.fee,
    });
  }
  for (const leg of legs) {
    await tx.operation.create({
      data: {
        group,
        transfer: 'TRANSFER',
        tags: [],
        portfolioId,
        authorId: userId,
        kind: leg.kind,
        accountId: leg.accountId,
        amount: leg.amount,
        planned: date,
        due: date,
        name: '',
        comment: '',
        closed: false,
        position: change.position,
      },
    });
  }
  return group;
}

async function applyMove(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  change: Extract<GapChange, { type: 'MOVE' }>,
): Promise<void> {
  const single = change.scope === 'SINGLE';
  const ids = single ? [change.operationId as string] : (change.operationIds as string[]);
  const rows = await tx.operation.findMany({
    where: { id: { in: ids }, portfolioId, purgeAt: null },
    include: { payments: true, series: true },
  });
  if (rows.length !== new Set(ids).size) throw new ConflictException();
  if (rows.some((row) => row.closed || row.cancelled || row.suspended)) throw new ConflictException();
  if (single) {
    const row = rows[0]!;
    if (row.due !== change.from) throw new ConflictException();
    if (row.series && row.seriesId) {
      if (row.payments.length) throw new ConflictException();
      await SeriesPlan.change(tx, portfolioId, row.seriesId, {
        revision: row.series.revision,
        action: 'EDIT',
        scope: 'ONE',
        slot: row.slot ?? '',
        date: change.to,
      });
      return;
    }
    if (row.group) throw new ConflictException();
    await tx.operation.update({ where: { id: row.id }, data: { due: change.to } });
    return;
  }
  if (rows.some((row) => row.payments.length > 0)) throw new ConflictException();
  const delta = daysBetween(change.from, change.to);
  for (const row of rows) {
    const due = plusDays(toDateOnly(row.due), delta);
    await tx.operation.update({ where: { id: row.id }, data: { due } });
  }
  const cards = await tx.account.findMany({
    where: { archivedOn: null, type: { base: 'CREDIT', portfolioId } },
    orderBy: { id: 'asc' },
  });
  for (const card of cards) {
    if (card.credit != null) await CreditReport.recalculate(tx, portfolioId, card);
  }
}

async function applyReduce(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  change: Extract<GapChange, { type: 'REDUCE' }>,
): Promise<void> {
  const row = await tx.operation.findFirst({
    where: { id: change.operationId, portfolioId, purgeAt: null },
    include: { payments: true, series: true },
  });
  if (!row) throw new NotFoundException();
  if (
    row.kind !== 'EXPENSE' ||
    row.closed ||
    row.cancelled ||
    row.suspended ||
    row.group ||
    row.creditKey ||
    row.amount !== change.previousAmount
  )
    throw new ConflictException();
  if (row.series && row.seriesId) {
    if (row.payments.length) throw new ConflictException();
    await SeriesPlan.change(tx, portfolioId, row.seriesId, {
      revision: row.series.revision,
      action: 'EDIT',
      scope: 'ONE',
      slot: row.slot ?? '',
      amount: String(change.amount),
    });
    return;
  }
  await tx.operation.update({ where: { id: row.id }, data: { amount: change.amount } });
}

async function applyReorder(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  change: Extract<GapChange, { type: 'REORDER' }>,
): Promise<void> {
  const rows = await tx.operation.findMany({
    where: { id: { in: [change.operationId, change.otherId] as string[] }, portfolioId, purgeAt: null },
    include: { payments: true },
  });
  const first = rows.find((row) => row.id === (change.operationId as string));
  const second = rows.find((row) => row.id === (change.otherId as string));
  if (
    !first ||
    !second ||
    first.closed ||
    first.cancelled ||
    first.suspended ||
    second.closed ||
    second.cancelled ||
    second.suspended ||
    first.payments.length ||
    second.payments.length ||
    first.group ||
    second.group ||
    first.creditKey ||
    second.creditKey ||
    first.due !== second.due ||
    first.due !== change.date ||
    first.position !== change.otherPosition ||
    second.position !== change.position
  )
    throw new ConflictException();
  await tx.operation.update({ where: { id: first.id }, data: { position: change.position } });
  await tx.operation.update({ where: { id: second.id }, data: { position: change.otherPosition } });
}

@Controller('api/portfolios/:portfolioId/gap-repair')
@UseGuards(AuthGuard)
export class GapRepairController {
  @Post('preview')
  @PortfolioPreview()
  async preview(
    @Portfolio() ctx: WritePortfolioRequest,
    @Body() body: GapRepairPreviewInput,
  ): Promise<ContractGapRepairResult> {
    const loaded = await loadInput(ctx.tx, ctx.portfolioId, body);
    return serializeGap(repairGap(loaded.input, loaded.focus));
  }

  @Post('apply')
  @PortfolioWrite()
  async apply(
    @Portfolio() ctx: WritePortfolioRequest,
    @Body() body: GapRepairApplyInput,
  ): Promise<GapRepairApplyResponse> {
    const { tx, portfolioId, userId } = ctx;
    const loaded = await loadInput(tx, portfolioId, body);
    const result = repairGap(loaded.input, loaded.focus);
    if (result.token !== body.token) throw new ConflictException();
    const option = result.options.find((item) => item.id === body.optionId);
    if (!option || !option.resolvesProblem) throw new ConflictException();
    const change = option.change;
    let groupId: string | null = null;
    switch (change.type) {
      case 'TRANSFER':
        groupId = await applyTransfer(tx, portfolioId, userId, change);
        break;
      case 'MOVE':
        await applyMove(tx, portfolioId, change);
        break;
      case 'REDUCE':
        await applyReduce(tx, portfolioId, change);
        break;
      case 'REORDER':
        await applyReorder(tx, portfolioId, change);
        break;
    }
    const entityId = groupId ?? (change.type === 'TRANSFER' ? option.id : change.operationId);
    ctx.declareAudit({
      category: 'calendar',
      action: 'calendar.gapRepair',
      entityId,
      metadata: { option: option.type },
    });
    return { applied: true, optionId: option.id, groupId };
  }
}
