import { currencyMovement, openingValue, replayOpening } from './currency.js';
import { readAppearance } from './appearance.js';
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
import { createIntroLoan } from './intro-loan.js';
import { linkIntro } from './intro.js';
import { AccountBase, CreditMode, Prisma } from './generated/prisma/client.js';
import { balanceView, toDateOnly, type DateOnly, type Envelope } from '@mintyflow/core';
import { AuthGuard, nameOf } from './access.js';
import { accountTypeColorInputSchema, type AccountInput, type TypeInput } from '@mintyflow/contracts';
import { defaultIconColor } from './icon-colors.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { PortfolioProjection } from './portfolio-projection.js';

export const typeQuery = {
  orderBy: [{ base: 'asc' }, { name: 'desc' }, { id: 'asc' }],
  include: {
    rules: true,
    accounts: {
      include: { rules: true, bank: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    },
  },
} satisfies Prisma.AccountTypeFindManyArgs;

export const operationQuery = {
  where: { purgeAt: null, suspended: false },
  include: { payments: { orderBy: { createdAt: 'asc' } }, splits: { orderBy: { categoryId: 'asc' } } },
  orderBy: [{ due: 'asc' }, { position: 'asc' }, { id: 'asc' }],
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

async function resolveBankId(tx: Prisma.TransactionClient, portfolioId: string, value: string | null | undefined) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const bank = await tx.bank.findFirst({ where: { id: value, portfolioId }, select: { id: true } });
  if (!bank) throw new BadRequestException();
  return bank.id;
}
@Controller('api/portfolios/:portfolioId')
@UseGuards(AuthGuard)
export class AccountsController {
  @Post(['types', 'types/:id'])
  @HttpCode(204)
  @PortfolioWrite()
  async type(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', new ParseUUIDPipe({ optional: true })) id: string | undefined,
    @Body() body: TypeInput,
  ) {
    const { tx, portfolioId } = ctx;
    const since = dateOnly(body.since);
    const data = { free: body.free, savings: body.savings, net: body.net };
    const parsedColor = accountTypeColorInputSchema.safeParse(body.color);
    if (id) {
      if (body.color !== undefined && !parsedColor.success) throw new BadRequestException();
      if (!(await tx.accountType.findFirst({ where: { id, portfolioId } }))) throw new NotFoundException();
      await tx.typeRule.upsert({
        where: { typeId_since: { typeId: id, since } },
        create: { typeId: id, since, ...data },
        update: data,
      });
      ctx.declareAudit({ category: 'accounts', action: 'type.update', metadata: { typeId: id } });
      return;
    }
    const base = body.base;
    const icon = (body.icon ?? '').trim();
    if (!base || !Object.values(AccountBase).includes(base) || !parsedColor.success || !icon || icon.length > 10)
      throw new BadRequestException();
    await tx.accountType.create({
      data: {
        portfolioId,
        base,
        name: nameOf(body),
        color: parsedColor.data,
        icon,
        rules: { create: { since, ...data } },
      },
    });
    ctx.declareAudit({ category: 'accounts', action: 'type.create' });
  }

  @Post('accounts')
  @HttpCode(200)
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: AccountInput) {
    ctx.declareAudit({ category: 'accounts', action: 'account.create' });
    const created = await this.persist(ctx, undefined, body);
    if (!created) throw new Error('Счёт не создан.');
    ctx.setFinalize((tx) =>
      PortfolioProjection.account(
        tx,
        ctx.portfolioId,
        created.id,
        ctx.userId,
        created.opening,
        ctx.user.calendarVersion,
      ),
    );
    return created.id;
  }

  @Post('accounts/:id')
  @HttpCode(204)
  @PortfolioWrite()
  async update(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: AccountInput,
  ) {
    ctx.declareAudit({ category: 'accounts', action: 'account.update', metadata: { accountId: id } });
    await this.persist(ctx, id, body);
  }

  private async persist(ctx: WritePortfolioRequest, id: string | undefined, body: AccountInput) {
    const { tx, portfolioId } = ctx;
    if (body.movement && !id) throw new BadRequestException();
    if (body.introLoan && (id || body.introRevision === undefined)) throw new BadRequestException();
    if (body.edit && (!id || body.renameOnly)) throw new BadRequestException();
    const name = nameOf(body);
    const creditMode: CreditMode = body.creditMode ?? 'OWN';
    if (!Object.values(CreditMode).includes(creditMode)) throw new BadRequestException();
    const rule = {
      free: body.free ?? null,
      savings: body.savings ?? null,
      net: body.net ?? null,
      creditMode,
    };
    const appearance = readAppearance(body);
    const bankId = await resolveBankId(tx, portfolioId, body.bankId);
    const config = {
      ...appearance,
      name,
      ...(bankId !== undefined ? { bankId } : {}),
      overdueIncome: body.overdueIncome ?? false,
      overdueExpense: body.overdueExpense ?? true,
      forbidNegative: body.forbidNegative ?? false,
    };
    if (id) {
      const since = dateOnly(body.since ?? '');
      const account = await tx.account.findFirst({
        where: { id, archivedOn: null, type: { portfolioId } },
        include: { type: { select: { base: true } } },
      });
      if (!account) throw new NotFoundException();
      if (since < account.opening) throw new BadRequestException();
      if (body.movement) return currencyMovement(ctx, account, since, body);
      const edit = body.edit;
      if (account.fx && edit?.section === 'product') throw new BadRequestException();
      if (edit?.section === 'limit') {
        if (account.type.base !== 'CREDIT') throw new BadRequestException();
        if (account.credit !== null || account.creditRevision !== edit.revision) throw new ConflictException();
        await tx.account.update({
          where: { id },
          data: { limit: BigInt(edit.value), creditRevision: { increment: 1 } },
        });
        return;
      }
      if (edit?.section === 'product') {
        const terms = edit.value;
        if (
          terms &&
          (terms.base !== account.type.base ||
            (terms.base === 'DEPOSIT' && terms.maturity <= account.opening) ||
            (terms.base === 'BROKERAGE' && terms.asOf < account.opening))
        )
          throw new BadRequestException();
        await tx.account.update({ where: { id }, data: { productTerms: terms ?? Prisma.DbNull } });
        return;
      }
      if (edit?.section === 'forecast') {
        const { overdueIncome, overdueExpense, forbidNegative } = edit;
        await tx.account.update({ where: { id }, data: { overdueIncome, overdueExpense, forbidNegative } });
        return;
      }
      if (body.renameOnly) {
        await tx.account.update({
          where: { id },
          data: { name, ...appearance, ...(bankId !== undefined ? { bankId } : {}) },
        });
        return;
      }
      if (edit?.section !== 'rules') await tx.account.update({ where: { id }, data: config });
      await tx.accountRule.upsert({
        where: { accountId_since: { accountId: id, since } },
        create: { accountId: id, since, ...rule },
        update: rule,
      });
      return;
    }
    const typeId = body.typeId ?? '';
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(typeId)) throw new BadRequestException();
    const type = await tx.accountType.findFirst({ where: { id: typeId, portfolioId } });
    if (!type) throw new NotFoundException();
    const opening = dateOnly(body.opening ?? '');
    const balance = amount(body.balance ?? '');
    const limit = body.limit === undefined ? 0n : amount(body.limit);
    if (
      (body.introLoan && type.base !== 'LOAN') ||
      (type.base === 'LOAN' && body.introRevision !== undefined && balance === 0n) ||
      limit < 0n ||
      (type.base !== 'CREDIT' && limit !== 0n) ||
      (type.base === 'LOAN' && balance > 0n) ||
      (type.base === 'RECEIVABLE' && balance < 0n)
    )
      throw new BadRequestException();
    const account = await tx.account.create({
      data: {
        ...config,
        color: appearance.color ?? defaultIconColor(),
        typeId,
        opening,
        ...(await openingValue(ctx, body, type.base, opening, balance)),
        limit,
        rules: { create: { since: opening, ...rule } },
      },
    });
    await replayOpening(ctx, account);
    if (body.introLoan) await createIntroLoan(ctx, account.id, opening, balance, body.introLoan);
    if (body.introRevision !== undefined)
      await linkIntro(ctx, body.introRevision, type.base === 'LOAN' ? 'loan' : 'account', account.id);
    return { id: account.id, opening: account.opening };
  }
}
