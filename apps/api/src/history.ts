import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { progressOf as progress } from './core-adapters.js';
import { Access, AuthGuard, field } from './access.js';
import { Database } from './database.js';
import { accessible, writable } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { balanceAt, reference } from './operations.js';
import { dateOnly } from './accounts.js';
import { authorLabel, authorSelect } from './authors.js';
import { check } from './transfers.js';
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
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get('operations/history')
  async history(@Headers('cookie') cookie: string, @Param('portfolioId', ParseUUIDPipe) portfolioId: string) {
    const { userId } = await this.access.require(cookie);
    const portfolio = await this.db.portfolio.findFirst({
      where: { id: portfolioId, ...accessible(userId) },
      select: {
        operations: {
          where: { suspended: false, OR: [{ purgeAt: null }, { purgeAt: { gt: new Date() } }] },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            kind: true,
            group: true,
            transfer: true,
            sourceId: true,
            createdAt: true,
            author,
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
      amount: String(o.amount),
      payments: o.payments.map((p) => ({ ...p, amount: String(p.amount), author: authorLabel(p.author) })),
      changes: o.changes.map((c) => ({ ...c, author: authorLabel(c.author) })),
    }));
  }

  @Post('operations/lifecycle')
  @HttpCode(204)
  async lifecycle(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId } = await this.access.require(cookie);
    const restore = body.action === 'RESTORE';
    if (!restore && body.action !== 'TRASH') throw new BadRequestException();
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 100) throw new BadRequestException();
    const ids = body.ids.map((id) => {
      const uuid = reference({ id }, 'id');
      if (!uuid) throw new BadRequestException();
      return uuid;
    });
    if (new Set(ids).size !== ids.length) throw new BadRequestException();
    await writePortfolios(
      this.db,
      async (tx) => {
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
            await tx.operation.updateMany({
              where: { id: { in: unit } },
              data: { trashId: randomUUID(), purgeAt },
            });
        }
      },
      {
        actorId: userId,
        category: 'operations',
        action: restore ? 'operation.restore' : 'operation.trash',
        metadata: { count: ids.length },
      },
    );
  }

  @Post('accounts/:id/reconcile')
  async reconcile(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId: authorId } = await this.access.require(cookie);
    const date = dateOnly(field(body, 'date'));
    const text = field(body, 'balance'),
      comment = field(body, 'comment').trim();
    if (!/^-?\d{1,18}$/.test(text) || comment.length > 2000 || comment.includes('\0'))
      throw new BadRequestException();
    const balance = BigInt(text);
    return writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, authorId);
        const account = await tx.account.findFirst({
          where: { id, archivedOn: null, type: { portfolioId } },
          include: { type: true },
        });
        if (!account) throw new NotFoundException();
        if (account.opening > date || (account.type.base === 'LOAN' && balance > 0n))
          throw new BadRequestException();
        const current = await balanceAt(tx, account, date);
        if (String(current) !== body.expected) throw new ConflictException();
        const delta = balance - current;
        if (!delta) throw new BadRequestException();
        const amount = delta > 0n ? delta : -delta;
        return tx.operation.create({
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
      },
      {
        actorId: authorId,
        category: 'accounts',
        action: 'account.reconcile',
        entityId: id,
        metadata: (result) => ({ operationId: result.id }),
      },
    );
  }

  @Post('accounts/:id/archive')
  @HttpCode(204)
  async archive(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId } = await this.access.require(cookie);
    const restore = body.action === 'RESTORE';
    if (!restore && body.action !== 'ARCHIVE') throw new BadRequestException();
    await writePortfolios(
      this.db,
      async (tx) => {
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
          return;
        }
        const date = dateOnly(field(body, 'date'));
        if (
          date < account.opening ||
          (await balanceAt(tx, account, date)) !== 0n ||
          (await tx.payment.findFirst({
            where: { accountId: id, operation: { purgeAt: null }, date: { gt: date } },
          }))
        )
          throw new ConflictException();
        const plans = await tx.operation.findMany({ where });
        const decisions: unknown[] = Array.isArray(body.plans) ? (body.plans as unknown[]) : [];
        const keys = new Set(plans.map((o) => o.group ?? o.id));
        if (keys.size !== decisions.length || plans.some((o) => o.group && !groups.includes(o.group)))
          throw new ConflictException();
        for (const key of keys) {
          const choice = decisions.find(
            (d) => !!d && typeof d === 'object' && (d as { id?: unknown }).id === key,
          ) as Record<string, unknown> | undefined;
          if (!choice) throw new ConflictException();
          const plan = plans.find((o) => (o.group ?? o.id) === key)!;
          const target = plan.group ? { group: plan.group } : { id: plan.id };
          if (choice.action === 'CANCEL') {
            await tx.operation.updateMany({ where: { ...target, closed: false }, data: { cancelled: true } });
            continue;
          }
          let accountId: string | null = null;
          if (choice.action === 'MOVE') {
            accountId = reference(choice, 'accountId');
            if (!accountId || accountId === id) throw new BadRequestException();
            const dest = await tx.account.findFirst({
              where: { id: accountId, type: { portfolioId }, archivedOn: null },
              include: { type: true },
            });
            if (
              !dest ||
              dest.opening > plan.due ||
              dest.type.base === 'BROKERAGE' ||
              (!plan.group && dest.type.base === 'LOAN')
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
      },
      {
        actorId: userId,
        category: 'accounts',
        action: restore ? 'account.restore' : 'account.archive',
        entityId: id,
      },
    );
  }
}
