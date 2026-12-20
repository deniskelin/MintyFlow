import {
  BadRequestException,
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
import { feeAmount, signed, kopeks } from '@mintyflow/core';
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
  }
}

type TransferSettlementInput = RemainderInput & {
  cancelRemainder?: boolean | undefined;
  from?: string | null | undefined;
  allowNegative?: boolean | undefined;
};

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
