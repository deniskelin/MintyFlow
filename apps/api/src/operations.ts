import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { Access, AuthGuard, field } from './access.js';
import { dateOnly } from './accounts.js';
import { signed } from '@mintyflow/core';
import { Database } from './database.js';
import { writable } from './portfolio-access.js';
import type { OperationKind, Prisma, Account, AccountType } from './generated/prisma/client.js';

export function amount(body: unknown) {
  const text = field(body, 'amount');
  if (!/^[1-9]\d{0,17}$/.test(text)) throw new BadRequestException();
  return BigInt(text);
}
export function reference(body: Record<string, unknown>, key: string) {
  const value = body[key];
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value))
    throw new BadRequestException();
  return value;
}
async function accountFor(
  tx: Prisma.TransactionClient,
  portfolioId: string,
  body: Record<string, unknown>,
  kind: OperationKind,
  actual: boolean,
) {
  const accountId = reference(body, 'accountId');
  if (!accountId) {
    if (actual) throw new BadRequestException();
    return null;
  }
  const account = await tx.account.findFirst({
    where: { id: accountId, type: { portfolioId } },
    include: { type: true },
  });
  if (!account) throw new NotFoundException();
  const date = dateOnly(field(body, 'date'));
  if (account.opening > date || ['BROKERAGE', 'LOAN'].includes(account.type.base)) throw new BadRequestException();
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
  const accountId = account.id;
  const payments = await tx.payment.findMany({
    where: { accountId, date: { lte: date } },
    select: { amount: true, operation: { select: { kind: true } } },
  });
  const current = payments.reduce((sum, p) => sum + signed(p.operation.kind, p.amount), account.balance);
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

@Controller('api/portfolios/:portfolioId/operations')
@UseGuards(AuthGuard)
export class OperationsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post()
  async create(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId: authorId } = await this.access.require(cookie);
    const kind = field(body, 'kind');
    if (kind !== 'INCOME' && kind !== 'EXPENSE') throw new BadRequestException();
    const planned = dateOnly(field(body, 'date'));
    const value = amount(body);
    const categoryId = reference(body, 'categoryId');
    const name = field(body, 'name').trim();
    const comment = field(body, 'comment').trim();
    if (
      name.length > 120 ||
      comment.length > 2000 ||
      name.includes('\0') ||
      comment.includes('\0') ||
      (body.done !== undefined && typeof body.done !== 'boolean')
    )
      throw new BadRequestException();
    const closed = body.done === true;
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, authorId);
      if (categoryId && !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
        throw new NotFoundException();
      const accountId = await accountFor(tx, portfolioId, body, kind, closed);
      return tx.operation.create({
        data: {
          portfolioId,
          authorId,
          kind,
          planned,
          due: planned,
          amount: value,
          closed,
          categoryId,
          name,
          comment,
          accountId,
          payments:
            closed && accountId ? { create: { accountId, amount: value, date: planned, authorId } } : undefined,
        },
        select: { id: true },
      });
    });
  }

  @Post(':id/confirm')
  @HttpCode(204)
  async confirm(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId: authorId } = await this.access.require(cookie);
    const date = dateOnly(field(body, 'date'));
    const value = amount(body);
    await this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, authorId);
      const operation = await tx.operation.findFirst({ where: { id, portfolioId } });
      if (!operation) throw new NotFoundException();
      if (operation.closed || operation.group || operation.cancelled) throw new ConflictException();
      const accountId = await accountFor(tx, portfolioId, body, operation.kind, true);
      if (!accountId) throw new BadRequestException();
      await tx.operation.update({
        where: { id },
        data: { closed: true, payments: { create: { date, amount: value, authorId, accountId } } },
      });
    });
  }
}
