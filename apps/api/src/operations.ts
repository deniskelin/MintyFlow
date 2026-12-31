import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, field } from './access.js';
import type {
  ConfirmOperationInput,
  CreateOperationInput,
  EditOperationInput,
  OperationPayerInput,
  OrderInput,
  RefundInput,
  RemainderInput,
} from '@mintyflow/contracts';
import { dateOnly } from './accounts.js';
import { signed, kopeks } from '@mintyflow/core';
import { progressOf } from './core-adapters.js';
import { clearOperationDeliveries, eligiblePayer, validatePayer } from './payment-assignments.js';
import { writable } from './portfolio-access.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import type { OperationKind, Prisma, Account, AccountType } from './generated/prisma/client.js';
import type { Kopeks } from '@mintyflow/core';

export function amount(body: unknown) {
  const text = field(body, 'amount');
  if (!/^[1-9]\d{0,17}$/.test(text)) throw new BadRequestException();
  return BigInt(text);
}
export function remainder(
  op: {
    amount: bigint;
    closed: boolean;
    cancelled?: boolean;
    due: string;
    payments: readonly { amount: bigint }[];
  },
  value: Kopeks | bigint,
  body: RemainderInput & { date?: string },
) {
  const { paid, outstanding } = progressOf(op);
  if (!outstanding || (body.expectedPaid ?? '0') !== String(paid)) throw new ConflictException();
  const choice = body.remainder ?? 'FINISH';
  if (choice !== 'FINISH' && choice !== 'KEEP' && choice !== 'MOVE') throw new BadRequestException();
  const closed = value >= outstanding || choice === 'FINISH';
  const due = !closed && choice === 'MOVE' ? dateOnly(body.nextDate ?? '') : op.due;
  return { closed, due };
}
export function reference(body: object, key: string) {
  if (!(key in body)) return null;
  const value = (body as { [key: string]: unknown })[key];
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value))
    throw new BadRequestException();
  return value;
}
export function tagsOf(input: unknown) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 50) throw new BadRequestException();
  const tags = new Map<string, string>();
  for (const raw of input) {
    if (typeof raw !== 'string') throw new BadRequestException();
    const tag = raw.trim().normalize().replace(/\s+/gu, ' ');
    if (!tag || tag.length > 48 || /[,#\p{Cc}]/u.test(tag)) throw new BadRequestException();
    const key = tag.toLowerCase();
    if (!tags.has(key)) tags.set(key, tag);
  }
  return [...tags.values()];
}
async function splitsFor(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  input: unknown,
  total: bigint,
  categoryId: string | null,
) {
  if (input === undefined || (Array.isArray(input) && !input.length)) return [];
  if (!Array.isArray(input) || input.length < 2 || input.length > 50 || categoryId) throw new BadRequestException();
  const items = input as unknown[];
  const parts = items.map((part) => {
    if (!part || typeof part !== 'object') throw new BadRequestException();
    const id = reference(part, 'categoryId');
    if (!id) throw new BadRequestException();
    return { categoryId: id, amount: amount(part) };
  });
  const ids = parts.map((p) => p.categoryId);
  if (new Set(ids).size !== ids.length || parts.reduce((s, p) => s + p.amount, 0n) !== total)
    throw new BadRequestException();
  if ((await tx.category.count({ where: { portfolioId, archived: false, id: { in: ids } } })) !== ids.length)
    throw new NotFoundException();
  return parts;
}
export async function accountFor(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  body: {
    accountId?: string | null | undefined;
    date?: string | undefined;
    allowNegative?: boolean | undefined;
    amount?: string | undefined;
  },
  kind: OperationKind,
  actual: boolean,
) {
  const accountId = body.accountId || null;
  if (!accountId) {
    if (actual) throw new BadRequestException();
    return null;
  }
  const account = await tx.account.findFirst({
    where: { id: accountId, archivedOn: null, type: { portfolioId } },
    include: { type: true },
  });
  if (!account) throw new NotFoundException();
  const date = dateOnly(body.date ?? '');
  if (
    account.currency !== 'RUB' ||
    account.opening > date ||
    ['BROKERAGE', 'RECEIVABLE', 'LOAN'].includes(account.type.base)
  )
    throw new BadRequestException();
  if (actual && kind === 'EXPENSE') {
    await validateBalance(tx, account, date, -amount(body), body.allowNegative === true);
  }
  return accountId;
}

export async function validateBalance(
  tx: Prisma.TransactionClient,
  account: Account & { type: AccountType },
  date: string,
  delta: bigint,
  allowNegative: boolean,
) {
  const current = await balanceAt(tx, account, date);
  if (account.type.base === 'RECEIVABLE' && current + delta < 0n) throw new BadRequestException();
  if (account.type.base === 'LOAN') {
    if (current + delta > 0n) throw new BadRequestException();
    return;
  }
  if (delta < 0n && current + delta < -account.limit) {
    if (account.forbidNegative || account.type.base === 'CREDIT')
      throw new UnprocessableEntityException({ code: 'blocked' });
    if (!allowNegative) throw new UnprocessableEntityException({ code: 'negative' });
  }
}
export async function balanceAt(tx: Prisma.TransactionClient, account: Account, date: string) {
  const accountId = account.id;
  const payments = await tx.payment.findMany({
    where: { accountId, date: { lte: date }, operation: { purgeAt: null } },
    select: { amount: true, operation: { select: { kind: true } } },
  });
  return payments.reduce((sum, p) => sum + signed(p.operation.kind, kopeks(p.amount)), account.balance);
}

export async function createOperation(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  authorId: string,
  body: CreateOperationInput,
) {
  const kind = body.kind;
  if (kind !== 'INCOME' && kind !== 'EXPENSE') throw new BadRequestException();
  const planned = dateOnly(body.date);
  const value = amount(body);
  const categoryId = body.categoryId || null;
  const name = (body.name ?? '').trim();
  const comment = (body.comment ?? '').trim();
  if (
    name.length > 120 ||
    comment.length > 2000 ||
    name.includes('\0') ||
    comment.includes('\0') ||
    (body.done !== undefined && typeof body.done !== 'boolean')
  )
    throw new BadRequestException();
  const closed = body.done === true;
  if (categoryId && !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
    throw new NotFoundException();
  const accountId = await accountFor(tx, portfolioId, body, kind, closed);
  const splits = await splitsFor(tx, portfolioId, body.splits, value, categoryId);
  const payerId = await validatePayer(tx, portfolioId, reference(body, 'payerId'), kind, closed);
  const id = reference(body, 'id') ?? undefined;
  return tx.operation.create({
    data: {
      ...(id ? { id } : {}),
      tags: tagsOf(body.tags),
      splits: { create: splits },
      portfolioId,
      authorId,
      payerId,
      kind,
      planned,
      due: planned,
      amount: value,
      closed,
      categoryId,
      name,
      comment,
      accountId,
      ...(closed && accountId
        ? { payments: { create: { accountId, amount: value, date: planned, authorId } } }
        : {}),
    },
    select: { id: true },
  });
}
export async function confirmPlanPayment(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  authorId: string,
  id: string,
  body: ConfirmOperationInput,
) {
  const date = dateOnly(body.date);
  const value = amount(body);
  const operation = await tx.operation.findFirst({
    where: { id, portfolioId, suspended: false, purgeAt: null },
    include: { payments: true },
  });
  if (!operation) throw new NotFoundException();
  if (operation.closed || operation.group || operation.cancelled) throw new ConflictException();
  const next = remainder(operation, value, body);
  if (operation.kind === 'REFUND' && value > progressOf(operation).outstanding) throw new BadRequestException();
  const accountId = await accountFor(tx, portfolioId, body, operation.kind, true);
  if (!accountId) throw new BadRequestException();
  await tx.operation.update({
    where: { id },
    data: { ...next, payments: { create: { date, amount: value, authorId, accountId } } },
  });
  await clearOperationDeliveries(tx, [id]);
}

export async function setOperationPayer(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  id: string,
  body: OperationPayerInput,
) {
  const payerId = body.payerId === '' ? null : body.payerId;
  const operation = await tx.operation.findFirst({
    where: { id, portfolioId, suspended: false, purgeAt: null },
    select: { id: true, kind: true, group: true, closed: true, cancelled: true, payerId: true },
  });
  if (!operation) throw new NotFoundException();
  if (operation.kind !== 'EXPENSE' || operation.group) throw new BadRequestException();
  if (operation.closed || operation.cancelled) throw new ConflictException();
  if (payerId && !(await eligiblePayer(tx, portfolioId, payerId))) throw new BadRequestException();
  if (operation.payerId !== payerId) {
    await tx.operation.update({ where: { id }, data: { payerId } });
  }
  await clearOperationDeliveries(tx, [id]);
  return { payerId, changed: operation.payerId !== payerId };
}
export async function editCompletedOperation(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  authorId: string,
  id: string,
  body: EditOperationInput,
) {
  const operation = await tx.operation.findFirst({
    where: { id, portfolioId, suspended: false, purgeAt: null },
    include: { payments: { orderBy: { createdAt: 'asc' } }, splits: true },
  });
  if (!operation) throw new NotFoundException();
  const adjustment = operation.kind === 'ADJUST_UP' || operation.kind === 'ADJUST_DOWN';
  if (
    operation.group ||
    operation.sourceId ||
    (!adjustment && operation.kind !== 'INCOME' && operation.kind !== 'EXPENSE')
  )
    throw new BadRequestException();
  let kind: OperationKind = operation.kind;
  if (body.kind !== undefined && body.kind !== operation.kind) {
    if (!adjustment || (body.kind !== 'ADJUST_UP' && body.kind !== 'ADJUST_DOWN')) throw new BadRequestException();
    kind = body.kind;
  }
  if (body.revision !== undefined && operation.revision !== body.revision) throw new ConflictException();
  const paid = operation.payments.reduce((sum, payment) => sum + payment.amount, 0n);
  if ((body.expectedPaid ?? '0') !== String(paid)) throw new ConflictException();
  const payment = operation.payments.find((item) => item.id === body.paymentId);
  if (!payment) throw new NotFoundException();
  const date = dateOnly(body.date);
  const value = amount(body);
  if (adjustment) {
    if ((body.name ?? '').trim() || body.tags?.length || body.categoryId || body.splits?.length)
      throw new BadRequestException();
  }
  const name = adjustment ? operation.name : (body.name ?? operation.name).trim();
  const comment = (body.comment ?? operation.comment).trim();
  if (name.length > 120 || comment.length > 2000 || name.includes('\0') || comment.includes('\0'))
    throw new BadRequestException();
  const tags = adjustment ? operation.tags : body.tags === undefined ? operation.tags : tagsOf(body.tags);
  let categoryId = adjustment ? null : operation.categoryId;
  let splits: { categoryId: string; amount: bigint }[] | undefined;
  if (!adjustment) {
    if (body.splits !== undefined) {
      categoryId = body.categoryId === undefined ? null : body.categoryId || null;
      if (categoryId && !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
        throw new NotFoundException();
      splits = await splitsFor(tx, portfolioId, body.splits, value, categoryId);
    } else if (body.categoryId !== undefined) {
      categoryId = body.categoryId || null;
      if (categoryId) {
        if (operation.splits.length) throw new BadRequestException();
        if (!(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
          throw new NotFoundException();
      }
    }
  }
  const accountId = body.accountId || null;
  if (!accountId) throw new BadRequestException();
  const account = await tx.account.findFirst({
    where: { id: accountId, archivedOn: null, type: { portfolioId } },
    include: { type: true },
  });
  if (!account) throw new NotFoundException();
  if (account.currency !== 'RUB' || account.opening > date) throw new BadRequestException();
  if (!adjustment && ['BROKERAGE', 'RECEIVABLE', 'LOAN'].includes(account.type.base))
    throw new BadRequestException();
  const current = await balanceAt(tx, account, date);
  const oldEffect =
    payment.accountId === account.id && payment.date <= date ? signed(operation.kind, kopeks(payment.amount)) : 0n;
  const result = current - oldEffect + signed(kind, kopeks(value));
  if (account.type.base === 'RECEIVABLE' && result < 0n) throw new BadRequestException();
  if (account.type.base === 'LOAN' && result > 0n) throw new BadRequestException();
  if (!adjustment && kind === 'EXPENSE' && result < -account.limit) {
    if (account.forbidNegative || account.type.base === 'CREDIT')
      throw new UnprocessableEntityException({ code: 'blocked' });
    if (body.allowNegative !== true) throw new UnprocessableEntityException({ code: 'negative' });
  }
  const nextPaid = paid - payment.amount + value;
  const direct = adjustment || operation.initialPlan === null;
  await tx.operation.update({
    where: { id },
    data: {
      name,
      comment,
      categoryId,
      tags,
      ...(splits ? { splits: { deleteMany: {}, create: splits } } : {}),
      ...(operation.seriesId && !operation.exception ? { exception: true } : {}),
      ...(direct ? { planned: date, due: date, amount: value, accountId, kind } : {}),
      ...(!operation.closed && !operation.cancelled && nextPaid >= operation.amount ? { closed: true } : {}),
    },
  });
  await tx.payment.update({ where: { id: payment.id }, data: { accountId, date, amount: value } });
  const previous: Record<string, string> = {};
  const currentPayment: Record<string, string> = {};
  if (payment.date !== date) {
    previous.paymentDate = payment.date;
    currentPayment.paymentDate = date;
  }
  if (payment.amount !== value) {
    previous.paymentAmount = String(payment.amount);
    currentPayment.paymentAmount = String(value);
  }
  if (payment.accountId !== accountId) {
    previous.paymentAccountId = payment.accountId;
    currentPayment.paymentAccountId = accountId;
  }
  if (Object.keys(currentPayment).length)
    await tx.operationChange.create({
      data: { operationId: id, authorId, previous, current: currentPayment },
    });
  await clearOperationDeliveries(tx, [id]);
}

@Controller('api/portfolios/:portfolioId/operations')
@UseGuards(AuthGuard)
export class OperationsController {
  @Post()
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: CreateOperationInput) {
    const result = await createOperation(ctx.tx, ctx.portfolioId, ctx.userId, body);
    ctx.declareAudit({ category: 'operations', action: 'operation.create', entityId: result.id });
    return result;
  }

  @Post('order')
  @HttpCode(204)
  @PortfolioWrite()
  async order(@Portfolio() ctx: WritePortfolioRequest, @Body() body: OrderInput) {
    const { tx, portfolioId, userId } = ctx;
    const first = body.first,
      second = body.second;
    if (!first || !second || first === second) throw new BadRequestException();
    const where = { portfolioId, suspended: false, purgeAt: null, id: { in: [first, second] } };
    const links = await tx.operation.findMany({ where, select: { group: true } });
    const groups = links.flatMap((link) => (link.group ? [link.group] : []));
    const peers = await tx.operation.findMany({
      where: { group: { in: groups } },
      select: { portfolioId: true },
    });
    for (const id of [...new Set([portfolioId, ...peers.map((p) => p.portfolioId)])].sort())
      await writable(tx, id, userId);
    const rows = await tx.operation.findMany({
      where: { ...where, closed: false, cancelled: false, payments: { none: {} } },
    });
    const a = rows.find((r) => r.id === first),
      b = rows.find((r) => r.id === second);
    if (
      !a ||
      !b ||
      a.due !== b.due ||
      a.position === b.position ||
      String(a.position) !== body.firstPosition ||
      String(b.position) !== body.secondPosition
    )
      throw new ConflictException();
    for (const [row, position] of [
      [a, b.position],
      [b, a.position],
    ] as const) {
      if (row.group) {
        const parent = row.creditKey?.split(':draw/')[1];
        const conflict = await tx.operation.findFirst({
          where: {
            portfolioId,
            due: row.due,
            purgeAt: null,
            suspended: false,
            cancelled: false,
            OR: [
              ...(parent ? [{ group: parent, position: { gte: position } }] : []),
              { creditKey: { endsWith: ':draw/' + row.group }, position: { lte: position } },
            ],
          },
        });
        if (conflict) throw new ConflictException();
      }
      await tx.operation.updateMany({
        where: row.group ? { group: row.group } : { id: row.id },
        data: { position },
      });
    }
    ctx.declareAudit({
      category: 'operations',
      action: 'operation.order',
      metadata: { first, second },
    });
  }

  @Post(':id/edit')
  @HttpCode(204)
  @PortfolioWrite()
  async edit(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EditOperationInput,
  ) {
    await editCompletedOperation(ctx.tx, ctx.portfolioId, ctx.userId, id, body);
    ctx.declareAudit({ category: 'operations', action: 'operation.edit', entityId: id });
  }

  @Post(':id/confirm')
  @HttpCode(204)
  @PortfolioWrite()
  async confirm(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmOperationInput,
  ) {
    await confirmPlanPayment(ctx.tx, ctx.portfolioId, ctx.userId, id, body);
    ctx.declareAudit({ category: 'operations', action: 'operation.confirm', entityId: id });
  }

  @Post(':id/payer')
  @HttpCode(204)
  @PortfolioWrite()
  async payer(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: OperationPayerInput,
  ) {
    const { payerId, changed } = await setOperationPayer(ctx.tx, ctx.portfolioId, id, body);
    ctx.declareAudit({
      category: 'operations',
      action: 'operation.payer',
      entityId: id,
      metadata: { payerId, changed },
    });
  }

  @Post(':id/cancel')
  @HttpCode(204)
  @PortfolioWrite()
  async cancel(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RemainderInput,
  ) {
    const { tx, portfolioId } = ctx;
    const op = await tx.operation.findFirst({
      where: { id, portfolioId, suspended: false, purgeAt: null },
      include: { payments: true },
    });
    if (!op) throw new NotFoundException();
    if (op.group) throw new BadRequestException();
    remainder(op, kopeks(0n), body);
    await tx.operation.update({ where: { id }, data: { cancelled: true, exception: !!op.seriesId } });
    await clearOperationDeliveries(tx, [id]);
    ctx.declareAudit({ category: 'operations', action: 'operation.cancel', entityId: id });
  }

  @Post(':id/refund')
  @PortfolioWrite()
  async refund(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RefundInput,
  ) {
    const { tx, portfolioId, userId: authorId } = ctx;
    const value = amount(body);
    const date = dateOnly(body.date);
    const op = await tx.operation.findFirst({
      where: { id, portfolioId, suspended: false, purgeAt: null, kind: 'EXPENSE' },
      include: { payments: true, refunds: { where: { purgeAt: null }, include: { payments: true } } },
    });
    if (!op) throw new NotFoundException();
    const reserved = op.refunds.reduce((sum, r) => {
      const { paid, outstanding } = progressOf(r);
      return sum + paid + outstanding;
    }, 0n);
    if (value + reserved > progressOf(op).paid) throw new BadRequestException();
    const accountId = await accountFor(tx, portfolioId, body, 'REFUND', false);
    if (body.cancelRemainder === true) {
      remainder(op, kopeks(0n), body);
      await tx.operation.update({ where: { id }, data: { cancelled: true, exception: !!op.seriesId } });
      await clearOperationDeliveries(tx, [id]);
    }
    const refundId = reference(body, 'id') ?? undefined;
    const result = await tx.operation.create({
      data: {
        ...(refundId ? { id: refundId } : {}),
        name: op.name,
        sourceId: id,
        tags: op.tags,
        kind: 'REFUND',
        categoryId: op.categoryId,
        planned: date,
        due: date,
        amount: value,
        comment: '',
        accountId,
        authorId,
        portfolioId,
      },
      select: { id: true },
    });
    ctx.declareAudit({
      category: 'operations',
      action: 'operation.refund',
      entityId: id,
      metadata: { refundId: result.id },
    });
    return result;
  }
}
