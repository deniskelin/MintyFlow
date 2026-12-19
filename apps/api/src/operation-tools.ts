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
  UseGuards,
} from '@nestjs/common';
import { progressOf as progress } from './core-adapters.js';
import { Access, AuthGuard, nameOf, field } from './access.js';
import { Database } from './database.js';
import { writable } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { accountFor, reference, tagsOf } from './operations.js';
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
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post(':id/template')
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.access.require(cookie);
    const name = nameOf(body);
    return writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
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
        return tx.operationTemplate.create({ data: { name, portfolioId, data }, select: { id: true } });
      },
      {
        actorId: userId,
        category: 'operations',
        action: 'template.create',
        entityId: (result) => result.id,
      },
    );
  }

  @Post('templates/:id/remove')
  @HttpCode(204)
  async remove(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { userId } = await this.access.require(cookie);
    await writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
        if (!(await tx.operationTemplate.deleteMany({ where: { portfolioId, id } })).count)
          throw new NotFoundException();
      },
      {
        actorId: userId,
        category: 'operations',
        action: 'template.remove',
        entityId: id,
      },
    );
  }

  @Post('batch')
  @HttpCode(204)
  async batch(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId: authorId } = await this.access.require(cookie);
    const action = field(body, 'action');
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100)
      throw new BadRequestException();
    const items = body.items as unknown[];
    const selected = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      if (!item || typeof item !== 'object') throw new BadRequestException();
      const record = item as Record<string, unknown>;
      const id = reference(record, 'id');
      if (!id || selected.has(id)) throw new BadRequestException();
      selected.set(id, record);
    }
    await writePortfolios(
      this.db,
      async (tx) => {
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
        const categoryId = reference(body, 'categoryId');
        if (
          action === 'CATEGORY' &&
          (!categoryId ||
            !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
        )
          throw new NotFoundException();
        for (const op of rows) {
          if (op.kind === 'FEE' || op.kind === 'INTEREST') throw new BadRequestException();
          const { paid, outstanding } = progress(op);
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
          const accountId = action === 'ACCOUNT' ? reference(body, 'accountId') : op.accountId;
          if (action === 'ACCOUNT' && !accountId) throw new BadRequestException();
          if (action === 'TAG') {
            await tx.operation.updateMany({ where: target, data: { tags: tagsOf([...op.tags, body.tag]) } });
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
      },
      {
        actorId: authorId,
        category: 'operations',
        action: 'operation.batch',
        metadata: { action, count: selected.size },
      },
    );
  }
}
