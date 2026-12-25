import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CreditReport } from './credit/index.js';
import { randomUUID } from 'node:crypto';
import { loanDraftSchema } from '@mintyflow/contracts';
import { progressOf } from './core-adapters.js';
import { distributeLoan, loanProgress, feeAmount, signed, kopeks } from '@mintyflow/core';
import { AuthGuard } from './access.js';
import { dateOnly } from './accounts.js';
import { accessible, writable } from './portfolio-access.js';
import { Portfolio, PortfolioTransaction, type TransactionRequest } from './portfolio-request.js';
import { amount, validateBalance, remainder, tagsOf } from './operations.js';
import type { OperationKind, Prisma } from './generated/prisma/client.js';
import type { RemainderInput, TransferConfirmInput, TransferInput } from '@mintyflow/contracts';

function optional(value: string | null | undefined) {
  const text = value ?? '0';
  if (!/^\d{1,18}$/.test(text)) throw new BadRequestException();
  return BigInt(text);
}
type Leg = { kind: OperationKind; accountId: string; amount: bigint };
export async function check(
  tx: Prisma.TransactionClient,
  legs: Leg[],
  authorId: string,
  date: string,
  transfer: string,
  actual: boolean,
  allow: boolean,
) {
  const ids = [...new Set(legs.map((l) => l.accountId))];
  const accounts = await tx.account.findMany({
    where: { id: { in: ids }, archivedOn: null, type: { portfolio: accessible(authorId) } },
    include: { type: true },
  });
  if (accounts.length !== ids.length) throw new NotFoundException();
  // Обе стороны блокируются в том же порядке и при встречном переводе.
  const portfolios = new Set(accounts.map((a) => a.type.portfolioId));
  for (const id of [...portfolios].sort()) await writable(tx, id, authorId);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const from = byId.get(legs.find((l) => l.kind === 'TRANSFER_OUT')!.accountId)!;
  const to = byId.get(legs.find((l) => l.kind === 'TRANSFER_IN')!.accountId)!;
  if (from.id === to.id || portfolios.size > new Set([from.type.portfolioId, to.type.portfolioId]).size)
    throw new BadRequestException();
  const source = from.type.base,
    target = to.type.base;
  const expected =
    source === 'LOAN'
      ? 'LOAN_RECEIPT'
      : target === 'LOAN'
        ? 'LOAN_PAYMENT'
        : source === 'CREDIT'
          ? 'WITHDRAW'
          : target === 'CREDIT'
            ? 'REPAY'
            : 'TRANSFER';
  if (transfer !== expected || (source === 'LOAN' && target === 'LOAN')) throw new BadRequestException();
  for (const a of accounts) {
    if (
      a.opening > date ||
      a.type.base === 'BROKERAGE' ||
      (['LOAN', 'RECEIVABLE'].includes(a.type.base) && legs.some((l) => l.kind === 'FEE' && l.accountId === a.id))
    )
      throw new BadRequestException();
    if (actual) {
      const delta = legs
        .filter((l) => l.accountId === a.id)
        .reduce((sum, leg) => sum + signed(leg.kind, kopeks(leg.amount)), 0n);
      await validateBalance(tx, a, date, delta, allow);
    }
  }
  return byId;
}

@Controller('api/portfolios/transfers')
@UseGuards(AuthGuard)
export class TransfersController {
  @Post()
  @PortfolioTransaction()
  async create(@Portfolio() ctx: TransactionRequest, @Body() body: TransferInput) {
    const { tx, userId: authorId } = ctx;
    const date = dateOnly(body.date);
    const value = amount(body);
    const transfer = body.transfer;
    const from = body.from,
      to = body.to;
    const rate = optional(body.rate);
    const interest = optional(body.interest);
    const fee = feeAmount(kopeks(value), kopeks(optional(body.fee)), kopeks(rate));
    if (
      !from ||
      !to ||
      rate > 10000n ||
      (interest && transfer !== 'LOAN_PAYMENT') ||
      (body.done !== undefined && typeof body.done !== 'boolean')
    )
      throw new BadRequestException();
    const legs: Leg[] = [
      { kind: 'TRANSFER_OUT', accountId: from, amount: value },
      { kind: 'TRANSFER_IN', accountId: to, amount: value },
    ];
    if (fee) legs.push({ kind: 'FEE', accountId: body.feeAccount || from, amount: fee });
    if (interest) legs.push({ kind: 'INTEREST', accountId: from, amount: interest });
    const closed = body.done === true;
    const accounts = await check(tx, legs, authorId, date, transfer, closed, body.allowNegative === true);
    const group = body.group ?? randomUUID();
    let position: bigint | undefined;
    for (const leg of legs) {
      const { kind, amount, accountId } = leg;
      const portfolioId = accounts.get(accountId)!.type.portfolioId;
      const created: { position: bigint } = await tx.operation.create({
        data: {
          group,
          transfer,
          creditTransfer: transfer === 'WITHDRAW' && body.creditTransfer === true,
          tags: tagsOf(body.tags),
          portfolioId,
          authorId,
          kind,
          accountId,
          amount,
          planned: date,
          due: date,
          name:
            accounts.get(from)!.type.base === 'RECEIVABLE' && leg.kind === 'TRANSFER_OUT'
              ? 'Возврат займа · ' + accounts.get(from)!.name
              : '',
          comment: '',
          closed,
          ...(position !== undefined ? { position } : {}),
          ...(closed ? { payments: { create: { accountId, amount, date, authorId } } } : {}),
        },
        select: { position: true },
      });
      position = created.position;
    }
    ctx.declareAudit({
      category: 'operations',
      action: 'transfer.create',
      entityId: group,
      metadata: { from, to },
    });
    return { group };
  }

  @Post(':group/confirm')
  @HttpCode(204)
  @PortfolioTransaction()
  async confirm(
    @Portfolio() ctx: TransactionRequest,
    @Param('group', ParseUUIDPipe) group: string,
    @Body() body: TransferConfirmInput,
  ) {
    const { tx, userId: authorId } = ctx;
    const date = dateOnly(body.date),
      value = amount(body);
    await settleTransfer(tx, group, authorId, body, date, value);
    ctx.declareAudit({ category: 'operations', action: 'transfer.confirm', entityId: group });
  }
}

type TransferSettlementInput = RemainderInput &
  Pick<TransferConfirmInput, 'allocation' | 'bankPenalty' | 'loanRevision'> & {
    cancelRemainder?: boolean | undefined;
    from?: string | null | undefined;
    allowNegative?: boolean | undefined;
  };

type SettlementLeg = Prisma.OperationGetPayload<{ include: { payments: true } }>;
async function settleLoan(
  tx: Prisma.TransactionClient,
  rows: SettlementLeg[],
  body: TransferSettlementInput,
  authorId: string,
  date: string,
  value: bigint,
) {
  const out = rows.find((r) => r.kind === 'TRANSFER_OUT')!,
    incoming = rows.find((r) => r.kind === 'TRANSFER_IN')!;
  const group = out.group!;
  const progress = loanProgress(rows);
  if (
    rows.some((r) => r.cancelled) ||
    !progress.outstanding ||
    String(progress.paid) !== (body.expectedPaid ?? '0')
  )
    throw new ConflictException();
  if (body.cancelRemainder) {
    await tx.operation.updateMany({ where: { group, closed: false }, data: { cancelled: true } });
    return;
  }
  const source = body.from || out.accountId!;
  if (
    source !== out.accountId &&
    !(await tx.account.findFirst({ where: { id: source, type: { portfolioId: out.portfolioId } } }))
  )
    throw new NotFoundException();
  let fee = rows.find((r) => r.kind === 'FEE');
  if (body.bankPenalty !== undefined) {
    const charge = optional(body.bankPenalty);
    if (date <= out.due || out.loanPenalty != null) throw new ConflictException();
    await tx.operation.update({ where: { id: out.id }, data: { loanPenalty: String(charge) } });
    if (charge) {
      if (fee) {
        fee.amount += charge;
        fee.closed = false;
        await tx.operation.update({ where: { id: fee.id }, data: { amount: fee.amount, closed: false } });
      } else {
        fee = await tx.operation.create({
          data: {
            group,
            portfolioId: out.portfolioId,
            accountId: out.accountId,
            transfer: 'LOAN_PAYMENT',
            kind: 'FEE',
            authorId,
            amount: charge,
            due: out.due,
            planned: out.planned,
            position: out.position,
            name: '',
            comment: '',
          },
          include: { payments: true },
        });
        rows.push(fee);
      }
    }
  }
  const interest = rows.find((r) => r.kind === 'INTEREST');
  const debt = {
    principal: progressOf(out).outstanding,
    interest: interest ? progressOf(interest).outstanding : 0n,
    fee: fee ? progressOf(fee).outstanding : 0n,
  };
  const plan = await tx.loanPlan.findUnique({
    where: { accountId: incoming.accountId! },
    select: { terms: true, revision: true },
  });
  if (body.loanRevision !== undefined && body.loanRevision !== (plan?.revision ?? 0)) throw new ConflictException();
  const priority = loanDraftSchema.safeParse(plan?.terms).data?.priority;
  const a = body.allocation;
  const manual = a
    ? { principal: optional(a.principal), fee: optional(a.fee), interest: optional(a.interest) }
    : undefined;
  let allocation;
  try {
    allocation = distributeLoan(debt, value, priority, manual);
  } catch {
    throw new BadRequestException();
  }
  const { principal, interest: paidInterest, fee: paidFee } = allocation;
  const legs = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    accountId: r.kind === 'TRANSFER_IN' || r.accountId !== out.accountId ? r.accountId! : source,
    amount: r.kind === 'INTEREST' ? paidInterest : r.kind === 'FEE' ? paidFee : principal,
    remaining: progressOf(r).outstanding,
  }));
  await check(tx, legs, authorId, date, 'LOAN_PAYMENT', true, body.allowNegative === true);
  const batch = randomUUID();
  const due = body.remainder === 'MOVE' ? dateOnly(body.nextDate ?? '') : out.due;
  for (const leg of legs) {
    const closed = leg.remaining === leg.amount;
    await tx.operation.update({
      where: { id: leg.id },
      data: {
        closed,
        ...(!closed ? { due } : {}),
        ...(leg.amount
          ? { payments: { create: { authorId, amount: leg.amount, date, batch, accountId: leg.accountId } } }
          : {}),
      },
    });
  }
}
export async function settleTransfer(
  tx: Prisma.TransactionClient,
  group: string,
  authorId: string,
  body: TransferSettlementInput,
  date: string,
  value: bigint,
) {
  const links = await tx.operation.findMany({ where: { group }, select: { portfolioId: true } });
  for (const id of [...new Set(links.map((l) => l.portfolioId))].sort()) await writable(tx, id, authorId);
  const rows = await tx.operation.findMany({
    where: { group, suspended: false, purgeAt: null },
    include: { payments: true },
  });
  if (
    !rows.some((r) => r.kind === 'TRANSFER_IN') ||
    !rows.some((r) => r.kind === 'TRANSFER_OUT') ||
    !rows.every((r) => r.accountId)
  )
    throw new NotFoundException();
  const original = rows.find((r) => r.kind === 'TRANSFER_OUT')!;
  if (original.transfer === 'LOAN_PAYMENT') return settleLoan(tx, rows, body, authorId, date, value);
  if (body.cancelRemainder !== true) await CreditReport.checkDraw(tx, original, date, value);
  const next = remainder(original, value, body);
  if (body.cancelRemainder === true) {
    await tx.operation.updateMany({ where: { group, closed: false }, data: { cancelled: true } });
    return;
  }
  const replacement = body.from || null;
  if (
    replacement &&
    !(await tx.account.findFirst({ where: { id: replacement, type: { portfolioId: original.portfolioId } } }))
  )
    throw new NotFoundException();
  const legs = rows
    .filter((r) => !r.closed)
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      accountId: r.kind === 'TRANSFER_OUT' && replacement ? replacement : r.accountId!,
      amount: r.kind === 'FEE' || r.kind === 'INTEREST' ? r.amount : value,
    }));
  await check(tx, legs, authorId, date, rows[0]!.transfer!, true, body.allowNegative === true);
  await tx.operation.updateMany({
    where: { group, kind: { in: ['TRANSFER_OUT', 'TRANSFER_IN'] } },
    data: next,
  });
  await tx.operation.updateMany({
    where: { group, kind: { in: ['FEE', 'INTEREST'] } },
    data: { closed: true },
  });
  const batch = randomUUID();
  await tx.payment.createMany({
    data: legs.map((l) => ({
      operationId: l.id,
      authorId,
      accountId: l.accountId,
      amount: l.amount,
      date,
      batch,
    })),
  });
}
