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
  UseGuards,
} from '@nestjs/common';
import { loanProgress } from '@mintyflow/core';
import { progressOf as progress } from './core-adapters.js';
import { AuthGuard, nameOf } from './access.js';
import type { BatchInput, TemplateInput } from '@mintyflow/contracts';
import { writable } from './portfolio-access.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { TemplateStore } from './storage/collections.js';
import { accountFor, tagsOf } from './operations.js';
import { clearOperationDeliveries } from './payment-assignments.js';
import { dateOnly } from './accounts.js';
import { check, settleTransfer } from './transfers.js';

function shift(date: string, days: unknown) {
  if (typeof days !== 'number' || !Number.isInteger(days) || Math.abs(days) > 3650 || !days)
    throw new BadRequestException();
  const iso = new Date(Date.parse(date) + days * 86400000).toISOString();
  return dateOnly(iso.split('T')[0]!);
}

@Controller('api/portfolios/:portfolioId/operations')
@UseGuards(AuthGuard)
export class ToolsController {
  @Post(':id/template')
  @PortfolioWrite()
  async save(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TemplateInput,
  ) {
    const { tx, portfolioId } = ctx;
    const name = nameOf(body);
    const op = await tx.operation.findFirst({
      where: { id, portfolioId, purgeAt: null },
      include: { splits: true },
    });
    if (!op) throw new NotFoundException();
    if (op.kind === 'FEE' || op.kind === 'INTEREST') throw new BadRequestException();
    if (op.kind === 'REFUND' || op.kind.startsWith('ADJUST_')) throw new BadRequestException();
    if (await tx.operationTemplate.findFirst({ where: { portfolioId, name } })) throw new ConflictException();
    const legs = op.group ? await tx.operation.findMany({ where: { portfolioId, group: op.group } }) : [];
    const from = legs.find((l) => l.kind === 'TRANSFER_OUT'),
      to = legs.find((l) => l.kind === 'TRANSFER_IN');
    if (op.group && (!from || !to)) throw new BadRequestException();
    const fee = legs.find((l) => l.kind === 'FEE');
    const data = {
      name: op.name,
      amount: String(op.amount),
      kind: op.kind,
      accountId: op.accountId,
      categoryId: op.categoryId,
      comment: op.comment,
      tags: op.tags,
      splits: op.splits.map((s) => ({ categoryId: s.categoryId, amount: String(s.amount) })),
      ...(from && to
        ? {
            from: from.accountId,
            to: to.accountId,
            fee: String(fee?.amount ?? 0),
            feeAccount: fee?.accountId ?? null,
            interest: String(legs.find((l) => l.kind === 'INTEREST')?.amount ?? 0),
          }
        : {}),
    };
    const result = await tx.operationTemplate.create({
      data: { name, portfolioId, data: TemplateStore.encodeData(data) },
      select: { id: true },
    });
    ctx.declareAudit({ category: 'operations', action: 'template.create', entityId: result.id });
    return result;
  }

  @Post('templates/:id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string) {
    const { tx, portfolioId } = ctx;
    if (!(await tx.operationTemplate.deleteMany({ where: { portfolioId, id } })).count)
      throw new NotFoundException();
    ctx.declareAudit({ category: 'operations', action: 'template.remove', entityId: id });
  }

  @Post('batch')
  @HttpCode(204)
  @PortfolioWrite()
  async batch(@Portfolio() ctx: WritePortfolioRequest, @Body() body: BatchInput) {
    const { tx, portfolioId, userId: authorId } = ctx;
    const action = body.action ?? '';
    const items = body.items;
    if (!items || !items.length || items.length > 100) throw new BadRequestException();
    type BatchItem = (typeof items)[number];
    const selected = new Map<string, BatchItem>();
    for (const item of items) {
      if (!item || typeof item !== 'object') throw new BadRequestException();
      const id = item.id;
      if (!id || selected.has(id)) throw new BadRequestException();
      selected.set(id, item);
    }
    const where = { portfolioId, suspended: false, purgeAt: null, id: { in: [...selected.keys()] } };
    const links = await tx.operation.findMany({ where, select: { group: true } });
    const groups = links.flatMap((o) => (o.group ? [o.group] : []));
    if (new Set(groups).size !== groups.length) throw new BadRequestException();
    const peers = await tx.operation.findMany({
      where: { group: { in: groups } },
      select: { portfolioId: true },
    });
    for (const id of [...new Set([portfolioId, ...peers.map((p) => p.portfolioId)])].sort())
      await writable(tx, id, authorId);
    const rows = await tx.operation.findMany({
      where,
      include: { payments: true },
      orderBy: [{ due: 'asc' }, { position: 'asc' }],
    });
    if (rows.length !== selected.size) throw new NotFoundException();
    const categoryId = body.categoryId || null;
    if (
      action === 'CATEGORY' &&
      (!categoryId || !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
    )
      throw new NotFoundException();
    for (const op of rows) {
      if (op.kind === 'FEE' || op.kind === 'INTEREST') throw new BadRequestException();
      const { paid, outstanding } =
        op.group && op.transfer === 'LOAN_PAYMENT'
          ? loanProgress(
              await tx.operation.findMany({
                where: { group: op.group, suspended: false, purgeAt: null },
                include: { payments: true },
              }),
            )
          : progress(op);
      const item = selected.get(op.id)!;
      if (!outstanding || item.date !== op.due || item.paid !== String(paid) || item.accountId !== op.accountId)
        throw new ConflictException();
      const target = op.group ? { group: op.group } : { id: op.id };
      if (op.seriesId && action !== 'CONFIRM')
        await tx.operation.update({
          where: { id: op.id },
          data: { exception: true, ...(action === 'SHIFT' ? { provisional: false, manualDate: true } : {}) },
        });
      const date = action === 'SHIFT' ? shift(op.due, body.days) : op.due;
      const accountId = action === 'ACCOUNT' ? body.accountId || null : op.accountId;
      if (action === 'ACCOUNT' && !accountId) throw new BadRequestException();
      if (action === 'TAG') {
        await tx.operation.updateMany({
          where: target,
          data: { tags: tagsOf([...op.tags, body.tag ?? '']) },
        });
      } else if (action === 'CANCEL') {
        await tx.operation.updateMany({ where: { ...target, closed: false }, data: { cancelled: true } });
      } else if (action === 'CATEGORY') {
        if (op.group || op.sourceId || paid) throw new BadRequestException();
        await tx.operation.update({ where: { id: op.id }, data: { categoryId, splits: { deleteMany: {} } } });
      } else if (action === 'CONFIRM' && op.group) {
        await settleTransfer(
          tx,
          op.group,
          authorId,
          { expectedPaid: String(paid), allowNegative: body.allowNegative },
          date,
          outstanding,
        );
      } else if (action === 'SHIFT' || action === 'ACCOUNT' || action === 'CONFIRM') {
        if (op.group) {
          const legs = await tx.operation.findMany({ where: { group: op.group, closed: false } });
          if (
            !legs.some((l) => l.kind === 'TRANSFER_IN') ||
            !legs.some((l) => l.kind === 'TRANSFER_OUT') ||
            legs.some((l) => !l.accountId)
          )
            throw new ConflictException();
          if (action === 'ACCOUNT' && op.kind !== 'TRANSFER_OUT') throw new BadRequestException();
          await check(
            tx,
            legs.map((l) => ({ ...l, accountId: op.id === l.id ? accountId! : l.accountId! })),
            authorId,
            date,
            op.transfer!,
            false,
            false,
          );
        } else {
          await accountFor(
            tx,
            portfolioId,
            { date, accountId, amount: String(outstanding), allowNegative: body.allowNegative },
            op.kind,
            action === 'CONFIRM',
          );
        }
        if (action === 'SHIFT')
          await tx.operation.updateMany({ where: { ...target, closed: false }, data: { due: date } });
        else if (action === 'ACCOUNT') await tx.operation.update({ where: { id: op.id }, data: { accountId } });
        else
          await tx.operation.update({
            where: { id: op.id },
            data: {
              closed: true,
              payments: { create: { authorId, accountId: accountId!, date, amount: outstanding } },
            },
          });
      } else throw new BadRequestException();
    }
    if (action !== 'TAG')
      await clearOperationDeliveries(
        tx,
        rows.map((op) => op.id),
      );
    ctx.declareAudit({
      category: 'operations',
      action: 'operation.batch',
      metadata: { action: body.action, count: items.length },
    });
  }
}
