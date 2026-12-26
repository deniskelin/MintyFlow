import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { progressOf as progress } from './core-adapters.js';
import { AuthGuard } from './access.js';
import { Database } from './database.js';
import { writable } from './portfolio-access.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import type { ArchiveAccountInput, HistoryLifecycleInput, ReconcileInput } from '@mintyflow/contracts';
import { balanceAt } from './operations.js';
import { dateOnly } from './accounts.js';
import { authorLabel, authorSelect } from './authors.js';
import { check } from './transfers.js';
import { PortfolioStorage } from './storage/portfolio.js';
import type { Prisma } from './generated/prisma/client.js';

const author = authorSelect;
const byAccount = { select: { archivedOn: true } };
type Tx = Prisma.TransactionClient;

export async function lockGroups(tx: Tx, portfolioId: string, groups: string[], userId: string) {
  const peers = groups.length
    ? await tx.operation.findMany({ where: { group: { in: groups } }, select: { portfolioId: true } })
    : [];
  for (const id of [...new Set([portfolioId, ...peers.map((p) => p.portfolioId)])].sort())
    await writable(tx, id, userId);
}

async function verifyRefunds(tx: Tx, sourceId: string) {
  const source = await tx.operation.findFirst({
    where: { id: sourceId, purgeAt: null },
    include: { payments: true, refunds: { where: { purgeAt: null }, include: { payments: true } } },
  });
  if (!source) throw new ConflictException();
  const reserved = source.refunds.reduce((sum, r) => {
    const { paid, outstanding } = progress(r);
    return sum + paid + outstanding;
  }, 0n);
  if (reserved > progress(source).paid) throw new ConflictException();
}

@Controller('api/portfolios/:portfolioId')
@UseGuards(AuthGuard)
export class HistoryController {
  constructor(private readonly db: Database) {}

  @Get('operations/history')
  @PortfolioRead()
  async history(@Portfolio() ctx: ReadPortfolioRequest) {
    const portfolio = await this.db.portfolio.findFirst({
      where: { id: ctx.portfolioId },
      select: {
        operations: {
          where: { suspended: false, OR: [{ purgeAt: null }, { purgeAt: { gt: new Date() } }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            kind: true,
            group: true,
            transfer: true,
            sourceId: true,
            createdAt: true,
            author,
            payerId: true,
            payer: author,
            name: true,
            comment: true,
            planned: true,
            due: true,
            amount: true,
            accountId: true,
            closed: true,
            cancelled: true,
            purgeAt: true,
            trashId: true,
            payments: {
              orderBy: { createdAt: 'asc' },
              select: { accountId: true, date: true, amount: true, createdAt: true, author },
            },
            changes: {
              orderBy: { id: 'desc' },
              select: { author, createdAt: true, previous: true, current: true },
            },
          },
        },
      },
    });
    if (!portfolio) throw new NotFoundException();
    return portfolio.operations.map((o) => ({
      ...o,
      author: authorLabel(o.author),
      payer: o.payer ? authorLabel(o.payer) : null,
      amount: String(o.amount),
      payments: o.payments.map((p) => ({ ...p, amount: String(p.amount), author: authorLabel(p.author) })),
      changes: o.changes.map((c) => ({
        ...c,
        author: authorLabel(c.author),
        previous: PortfolioStorage.decodeOperationChange(c.previous),
        current: PortfolioStorage.decodeOperationChange(c.current),
      })),
    }));
  }

  @Post('operations/lifecycle')
  @HttpCode(204)
  @PortfolioWrite()
  async lifecycle(@Portfolio() ctx: WritePortfolioRequest, @Body() body: HistoryLifecycleInput) {
    const { tx, portfolioId, userId } = ctx;
    const restore = body.action === 'RESTORE';
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 100) throw new BadRequestException();
    const ids = body.ids;
    if (new Set(ids).size !== ids.length) throw new BadRequestException();
    const where = { portfolioId, suspended: false, id: { in: ids } };
    const links = await tx.operation.findMany({ where, select: { group: true } });
    const groups = links.flatMap((o) => (o.group ? [o.group] : []));
    await lockGroups(tx, portfolioId, groups, userId);
    const now = new Date();
    const selected = await tx.operation.findMany({ where });
    if (selected.length !== ids.length) throw new NotFoundException();
    if (selected.some((o) => (restore ? !o.purgeAt || o.purgeAt <= now : !!o.purgeAt)))
      throw new ConflictException();
    const affected = await tx.operation.findMany({
      where: restore
        ? { trashId: { in: selected.map((o) => o.trashId!) }, purgeAt: { gt: now } }
        : { purgeAt: null, OR: [where, { group: { in: groups } }, { portfolioId, sourceId: { in: ids } }] },
      include: { account: byAccount, payments: { select: { account: byAccount } } },
    });
    if (
      !affected.length ||
      affected.some(
        (o) =>
          o.payments.some((p) => p.account.archivedOn) ||
          (restore && o.account?.archivedOn && !o.closed && !o.cancelled),
      )
    )
      throw new ConflictException();
    const purgeAt = new Date(now.getTime() + 30 * 86400000);
    // Каждый перевод и каждая покупка с возвратами восстанавливаются как единое целое.
    const units = new Map<string, string[]>();
    for (const op of affected) {
      const key = op.group ?? (op.sourceId && ids.includes(op.sourceId) ? op.sourceId : op.id);
      const unit = units.get(key) ?? [];
      unit.push(op.id);
      units.set(key, unit);
    }
    if (restore) {
      await tx.operation.updateMany({
        where: { id: { in: affected.map((o) => o.id) } },
        data: { trashId: null, purgeAt: null },
      });
      for (const source of new Set(affected.flatMap((o) => (o.sourceId ? [o.sourceId] : []))))
        await verifyRefunds(tx, source);
    } else {
      for (const unit of units.values())
        await tx.operation.updateMany({ where: { id: { in: unit } }, data: { trashId: randomUUID(), purgeAt } });
    }
    ctx.declareAudit({
      category: 'operations',
      action: restore ? 'operation.restore' : 'operation.trash',
      metadata: { count: ids.length },
    });
  }

  @Post('accounts/:id/reconcile')
  @PortfolioWrite()
  async reconcile(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReconcileInput,
  ) {
    const { tx, portfolioId, userId: authorId } = ctx;
    const date = dateOnly(body.date);
    const text = body.balance,
      comment = (body.comment ?? '').trim();
    if (!/^-?\d{1,18}$/.test(text) || comment.length > 2000 || comment.includes('\0'))
      throw new BadRequestException();
    const balance = BigInt(text);
    const account = await tx.account.findFirst({
      where: { id, archivedOn: null, type: { portfolioId } },
      include: { type: true },
    });
    if (!account) throw new NotFoundException();
    if (
      account.opening > date ||
      (account.type.base === 'LOAN' && balance > 0n) ||
      (account.type.base === 'RECEIVABLE' && balance < 0n)
    )
      throw new BadRequestException();
    const current = await balanceAt(tx, account, date);
    if (String(current) !== body.expected) throw new ConflictException();
    const delta = balance - current;
    if (!delta) throw new BadRequestException();
    if (account.type.base === 'RECEIVABLE' && delta < 0n) {
      // Не оставляем в прогнозе ожидаемый возврат уже списанной части долга.
      const plans = await tx.operation.findMany({
        where: {
          accountId: id,
          kind: 'TRANSFER_OUT',
          purgeAt: null,
          suspended: false,
          cancelled: false,
          closed: false,
        },
        include: { payments: true },
      });
      if (plans.reduce((sum, row) => sum + progress(row).outstanding, 0n) > balance) throw new ConflictException();
    }
    const amount = delta > 0n ? delta : -delta;
    const result = await tx.operation.create({
      data: {
        portfolioId,
        authorId,
        kind: delta > 0n ? 'ADJUST_UP' : 'ADJUST_DOWN',
        name: '',
        comment,
        amount,
        planned: date,
        due: date,
        closed: true,
        accountId: id,
        payments: { create: { authorId, date, amount, accountId: id } },
      },
      select: { id: true },
    });
    ctx.declareAudit({
      category: 'accounts',
      action: 'account.reconcile',
      entityId: id,
      metadata: { operationId: result.id },
    });
    return result;
  }

  @Post('accounts/:id/archive')
  @HttpCode(204)
  @PortfolioWrite()
  async archive(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ArchiveAccountInput,
  ) {
    const { tx, portfolioId, userId } = ctx;
    const restore = body.action === 'RESTORE';
    if (!restore && body.action !== 'ARCHIVE') throw new BadRequestException();
    const where = {
      portfolioId,
      accountId: id,
      suspended: false,
      closed: false,
      cancelled: false,
      purgeAt: null,
    };
    const links = await tx.operation.findMany({ where, select: { group: true } });
    const groups = links.flatMap((o) => (o.group ? [o.group] : []));
    await lockGroups(tx, portfolioId, groups, userId);
    const account = await tx.account.findFirst({ where: { id, type: { portfolioId } } });
    if (!account) throw new NotFoundException();
    if (!!account.archivedOn !== restore) throw new ConflictException();
    if (restore) {
      await tx.account.update({ where: { id }, data: { archivedOn: null } });
      ctx.declareAudit({ category: 'accounts', action: 'account.restore', entityId: id });
      return;
    }
    const date = dateOnly(body.date ?? '');
    if (
      date < account.opening ||
      (await balanceAt(tx, account, date)) !== 0n ||
      (await tx.payment.findFirst({
        where: { accountId: id, operation: { purgeAt: null }, date: { gt: date } },
      }))
    )
      throw new ConflictException();
    const plans = await tx.operation.findMany({ where });
    const decisions = body.plans ?? [];
    const keys = new Set(plans.map((o) => o.group ?? o.id));
    if (keys.size !== decisions.length || plans.some((o) => o.group && !groups.includes(o.group)))
      throw new ConflictException();
    for (const key of keys) {
      const choice = decisions.find((d) => d.id === key);
      if (!choice) throw new ConflictException();
      const plan = plans.find((o) => (o.group ?? o.id) === key)!;
      const target = plan.group ? { group: plan.group } : { id: plan.id };
      if (choice.action === 'CANCEL') {
        await tx.operation.updateMany({ where: { ...target, closed: false }, data: { cancelled: true } });
        continue;
      }
      let accountId: string | null = null;
      if (choice.action === 'MOVE') {
        accountId = choice.accountId ?? null;
        if (!accountId || accountId === id) throw new BadRequestException();
        const dest = await tx.account.findFirst({
          where: { id: accountId, type: { portfolioId }, archivedOn: null },
          include: { type: true },
        });
        if (
          !dest ||
          dest.opening > plan.due ||
          dest.type.base === 'BROKERAGE' ||
          (!plan.group && ['LOAN', 'RECEIVABLE'].includes(dest.type.base))
        )
          throw new BadRequestException();
        if (plan.group) {
          const legs = await tx.operation.findMany({
            where: { group: plan.group, closed: false, purgeAt: null },
          });
          if (!legs.some((l) => l.kind === 'TRANSFER_IN') || !legs.some((l) => l.kind === 'TRANSFER_OUT'))
            throw new ConflictException();
          await check(
            tx,
            legs.map((l) => ({ ...l, accountId: l.accountId === id ? accountId! : l.accountId! })),
            userId,
            plan.due,
            plan.transfer!,
            false,
            false,
          );
        }
      } else if (choice.action !== 'UNASSIGN' || plan.group) throw new BadRequestException();
      await tx.operation.updateMany({ where: { ...where, ...target }, data: { accountId } });
    }
    await tx.account.update({ where: { id }, data: { archivedOn: date } });
    ctx.declareAudit({ category: 'accounts', action: 'account.archive', entityId: id });
  }
}
