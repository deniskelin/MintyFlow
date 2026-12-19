import {
  Body,
  ConflictException,
  Controller,
  Headers,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { allocate, signed, kopeks, toDateOnly } from '@mintyflow/core';
import type { ExportInput, ImportInput } from '@mintyflow/contracts';
import { progressOf } from './core-adapters.js';
import { Access, AuthGuard } from './access.js';
import { operationQuery } from './accounts.js';
import { Database } from './database.js';
import { createOperation } from './operations.js';
import { accessible, writable } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { ReadsPlan } from './plan-read.js';

function uniqueIds(ids: readonly string[]) {
  return [...new Set(ids)];
}
const key = (kind: string, date: string, value: bigint, accountId: string | null) =>
  [kind, date, value, accountId].join('|');

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class ExchangeController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post(':id/operations/import')
  async importRows(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) portfolioId: string,
    @Body() body: ImportInput,
  ) {
    const { userId } = await this.access.require(cookie);
    const rows = body.rows;
    const keys = rows.map((row) => key(row.kind, row.date, BigInt(row.amount), row.accountId || null));
    return writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
        const existing = await tx.operation.findMany({
          where: { ...operationQuery.where, portfolioId, kind: { in: ['INCOME', 'EXPENSE'] } },
          select: {
            kind: true,
            due: true,
            amount: true,
            accountId: true,
            closed: true,
            cancelled: true,
            payments: { select: { date: true, amount: true, accountId: true } },
          },
        });
        const seen = new Set<string>();
        for (const o of existing) {
          const { outstanding } = progressOf(o);
          if (outstanding) seen.add(key(o.kind, o.due, outstanding, o.accountId));
          for (const p of o.payments) seen.add(key(o.kind, p.date, p.amount, p.accountId));
        }
        const duplicates: number[] = [];
        keys.forEach((v, i) => {
          if (seen.has(v)) duplicates.push(i);
          seen.add(v);
        });
        const token = createHash('sha256')
          .update(JSON.stringify([userId, portfolioId, rows, duplicates, existing.length]))
          .digest('hex');
        if (body.confirm === undefined) return { token, duplicates };
        if (body.confirm !== token) throw new ConflictException();
        const selected = [...(body.selected ?? [])].sort((a, b) => a - b);
        for (const i of selected)
          await createOperation(tx, portfolioId, userId, {
            ...rows[i]!,
            allowNegative: body.allowNegative === true,
          });
        return { created: selected.length };
      },
      {
        actorId: userId,
        category: 'exchange',
        action: 'operations.import',
        metadata: (result) => ({ count: result.created }),
      },
    );
  }

  @Post('exchange/export')
  @ReadsPlan()
  async exportRows(@Headers('cookie') cookie: string, @Body() body: ExportInput) {
    const { userId } = await this.access.require(cookie);
    const from = body.from,
      to = body.to;
    const portfolios = uniqueIds(body.portfolios),
      accounts = uniqueIds(body.accounts ?? []),
      categories = uniqueIds(body.categories ?? []);
    const scope = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: { ...accessible(userId), id: { in: portfolios } },
          select: {
            id: true,
            name: true,
            types: { select: { accounts: { select: { id: true, name: true } } } },
            categories: { select: { id: true, name: true } },
            operations: { ...operationQuery, orderBy: { position: 'asc' } },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (scope.length !== portfolios.length) throw new NotFoundException();
    const rows = [];
    for (const p of scope) {
      const names = new Map(p.types.flatMap((t) => t.accounts.map((a) => [a.id, a.name] as const)));
      const labels = new Map(p.categories.map((c) => [c.id, c.name]));
      const byId = new Map(p.operations.map((o) => [o.id, o]));
      for (const op of p.operations) {
        const { outstanding } = progressOf(op);
        const events: {
          date: ReturnType<typeof toDateOnly>;
          accountId: string | null;
          amount: ReturnType<typeof kopeks>;
          actual: boolean;
        }[] = op.payments.map((e) => ({
          date: toDateOnly(e.date),
          accountId: e.accountId,
          amount: kopeks(e.amount),
          actual: true,
        }));
        if (outstanding)
          events.push({ date: toDateOnly(op.due), accountId: op.accountId, amount: outstanding, actual: false });
        const source = op.sourceId ? (byId.get(op.sourceId) ?? op) : op;
        for (const e of events) {
          if (
            e.date < from ||
            e.date > to ||
            (accounts.length && (!e.accountId || !accounts.includes(e.accountId)))
          )
            continue;
          const values = allocate(
            e.amount,
            source.splits.map((s) => kopeks(s.amount)),
          );
          const parts = values.length
            ? source.splits.map((s, i) => ({ id: s.categoryId, value: values[i] }))
            : [{ id: source.categoryId, value: e.amount }];
          for (const part of parts) {
            const partValue = part.value;
            if (!partValue || (categories.length && (!part.id || !categories.includes(part.id)))) continue;
            rows.push({
              date: e.date,
              amount: String(signed(op.kind, partValue)),
              kind: op.kind,
              name: op.name,
              actual: e.actual,
              portfolio: p.name,
              account: names.get(e.accountId ?? '') ?? '',
              category: labels.get(part.id ?? '') ?? '',
              tags: op.tags,
              comment: op.comment,
              transfer: op.transfer,
              operationId: op.id,
              group: op.group,
              portfolioId: p.id,
              accountId: e.accountId,
              categoryId: part.id,
            });
          }
        }
      }
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }
}
