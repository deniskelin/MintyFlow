import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AccountBase, CreditMode, Prisma } from './generated/prisma/client.js';
import { balanceView, toDateOnly, type DateOnly, type Envelope } from '@mintyflow/core';
import { Access, AuthGuard, field, nameOf } from './access.js';
import { writable } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { Database } from './database.js';

export const typeQuery = {
  orderBy: [{ base: 'asc' }, { name: 'desc' }, { id: 'asc' }],
  include: { rules: true, accounts: { include: { rules: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
} satisfies Prisma.AccountTypeFindManyArgs;

export const operationQuery = {
  where: { purgeAt: null, suspended: false },
  include: { payments: { orderBy: { createdAt: 'asc' } }, splits: { orderBy: { categoryId: 'asc' } } },
} satisfies Prisma.OperationFindManyArgs;
export function balances(
  types: Prisma.AccountTypeGetPayload<typeof typeQuery>[],
  date: DateOnly,
  operations: Prisma.OperationGetPayload<typeof operationQuery>[],
  today: DateOnly,
  envelopes: readonly Envelope[] = [],
) {
  return balanceView(types, date, operations, today, envelopes);
}

export function dateOnly(text: string): DateOnly {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    text < '0001-01-01' ||
    !Number.isFinite(Date.parse(text)) ||
    new Date(text).toISOString().slice(0, 10) !== text
  )
    throw new BadRequestException();
  return toDateOnly(text);
}

function amount(text: string) {
  if (!/^-?\d{1,18}$/.test(text)) throw new BadRequestException();
  return BigInt(text);
}
function bool(value: unknown) {
  if (typeof value !== 'boolean') throw new BadRequestException();
  return value;
}
function optional(value: unknown) {
  return value == null ? null : bool(value);
}

@Controller('api/portfolios/:portfolioId')
@UseGuards(AuthGuard)
export class AccountsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post(['types', 'types/:id'])
  @HttpCode(204)
  async type(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', new ParseUUIDPipe({ optional: true })) id: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId } = await this.access.require(cookie);
    const since = dateOnly(field(body, 'since'));
    const data = { free: bool(body.free), savings: bool(body.savings), net: bool(body.net) };
    await writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
        if (id) {
          if (!(await tx.accountType.findFirst({ where: { id, portfolioId } }))) throw new NotFoundException();
          await tx.typeRule.upsert({
            where: { typeId_since: { typeId: id, since } },
            create: { typeId: id, since, ...data },
            update: data,
          });
          return;
        }
        const base = field(body, 'base') as AccountBase;
        const color = field(body, 'color');
        const icon = field(body, 'icon').trim();
        if (
          !Object.values(AccountBase).includes(base) ||
          !/^#[0-9a-f]{6}$/i.test(color) ||
          !icon ||
          icon.length > 10
        )
          throw new BadRequestException();
        await tx.accountType.create({
          data: { portfolioId, base, name: nameOf(body), color, icon, rules: { create: { since, ...data } } },
        });
      },
      {
        actorId: userId,
        category: 'accounts',
        action: id ? 'type.update' : 'type.create',
        ...(id ? { metadata: { typeId: id } } : {}),
      },
    );
  }

  @Post(['accounts', 'accounts/:id'])
  @HttpCode(204)
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', new ParseUUIDPipe({ optional: true })) id: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId } = await this.access.require(cookie);
    const name = nameOf(body);
    const creditMode = (body.creditMode ?? 'OWN') as CreditMode;
    if (!Object.values(CreditMode).includes(creditMode)) throw new BadRequestException();
    const rule = {
      free: optional(body.free),
      savings: optional(body.savings),
      net: optional(body.net),
      creditMode,
    };
    const config = {
      name,
      overdueIncome: bool(body.overdueIncome ?? false),
      overdueExpense: bool(body.overdueExpense ?? true),
      forbidNegative: bool(body.forbidNegative ?? false),
    };
    await writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
        if (id) {
          const since = dateOnly(field(body, 'since'));
          const account = await tx.account.findFirst({ where: { id, archivedOn: null, type: { portfolioId } } });
          if (!account) throw new NotFoundException();
          if (since < account.opening) throw new BadRequestException();
          await tx.account.update({ where: { id }, data: config });
          await tx.accountRule.upsert({
            where: { accountId_since: { accountId: id, since } },
            create: { accountId: id, since, ...rule },
            update: rule,
          });
          return;
        }
        const typeId = field(body, 'typeId');
        if (
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(typeId) ||
          (body.currency !== undefined && body.currency !== 'RUB')
        )
          throw new BadRequestException();
        const type = await tx.accountType.findFirst({ where: { id: typeId, portfolioId } });
        if (!type) throw new NotFoundException();
        const opening = dateOnly(field(body, 'opening'));
        const balance = amount(field(body, 'balance'));
        const limit = body.limit === undefined ? 0n : amount(field(body, 'limit'));
        if (limit < 0n || (type.base !== 'CREDIT' && limit !== 0n) || (type.base === 'LOAN' && balance > 0n))
          throw new BadRequestException();
        await tx.account.create({
          data: { ...config, typeId, opening, balance, limit, rules: { create: { since: opening, ...rule } } },
        });
      },
      {
        actorId: userId,
        category: 'accounts',
        action: id ? 'account.update' : 'account.create',
        ...(id ? { metadata: { accountId: id } } : {}),
      },
    );
  }
}
