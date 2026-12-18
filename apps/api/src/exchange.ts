import {
  BadRequestException,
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
import { progressOf } from './core-adapters.js';
import { Access, AuthGuard, field } from './access.js';
import { dateOnly, operationQuery } from './accounts.js';
import { Database } from './database.js';
import { amount, createOperation, reference } from './operations.js';
import { accessible, writable } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { ReadsPlan } from './plan-read.js';

type Input = Record<string, unknown>;
function ids(value: unknown) {
  if (!Array.isArray(value)) throw new BadRequestException();
  return [
    ...new Set(
      value.map((id) => {
        const key = reference({ id }, 'id');
        if (!key) throw new BadRequestException();
        return key;
      }),
    ),
  ];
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
    @Body() body: Input,
  ) {
    const { userId } = await this.access.require(cookie);
    const rows = body?.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 300) throw new BadRequestException();
    const importRows = rows as Input[];
    const keys = importRows.map((r) => {
      const kind = field(r, 'kind');
      if (!['INCOME', 'EXPENSE'].includes(kind) || r.splits !== undefined) throw new BadRequestException();
      return key(kind, dateOnly(field(r, 'date')), amount(r), reference(r, 'accountId'));
    });
    return writePortfolios(this.db, async (tx) => {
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
        .update(JSON.stringify([userId, portfolioId, importRows, duplicates, existing.length]))
        .digest('hex');
      if (body.confirm === undefined) return { token, duplicates };
      if (body.confirm !== token) throw new ConflictException();
      const indices = body.selected;
      if (
        !Array.isArray(indices) ||
        !indices.length ||
        indices.some((i) => !Number.isInteger(i) || i < 0 || i >= importRows.length) ||
        new Set(indices).size !== indices.length
      )
        throw new BadRequestException();
      const selected = (indices as number[]).slice().sort((a, b) => a - b);
      for (const i of selected)
        await createOperation(tx, portfolioId, userId, {
          ...importRows[i]!,
          allowNegative: body.allowNegative === true,
        });
      return { created: selected.length };
    });
  }

  @Post('exchange/export')
  @ReadsPlan()
  async exportRows(@Headers('cookie') cookie: string, @Body() body: Input) {
    const { userId } = await this.access.require(cookie);
    const from = dateOnly(field(body, 'from')),
      to = dateOnly(field(body, 'to'));
    const portfolios = ids(body.portfolios),
      accounts = ids(body.accounts ?? []),
      categories = ids(body.categories ?? []);
    if (!portfolios.length || from > to) throw new BadRequestException();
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
