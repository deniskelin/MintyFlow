import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Schedule } from '@mintyflow/core';
import { Access, AuthGuard, field } from './access.js';
import { Database } from './database.js';
import { Prisma } from './generated/prisma/client.js';
import { lockGroups } from './history.js';
import { dateOnly } from './accounts.js';
import { reference } from './operations.js';
import { calculate } from './credit.js';
import { writePortfolios } from './plan.js';
import { projectFor } from './portfolios.js';

type Tx = Prisma.TransactionClient;
const digest = (data: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(data, (_: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v)))
    .digest('hex');
class Preview extends Error {
  constructor(readonly data: object) {
    super('preview');
  }
}
const include = {
  account: { select: { opening: true, archivedOn: true } },
  _count: { select: { payments: true } },
};
type Row = Prisma.OperationGetPayload<{ include: typeof include }>;
function snapshot({ id, due, planned, exception, manualDate, provisional }: Row) {
  return { id, due, planned, exception, manualDate, provisional };
}
type Undo = {
  id: string;
  userId: string;
  undo: string;
  states: ReturnType<typeof snapshot>[];
  expected: string;
  schedule: Prisma.InputJsonValue | null;
};
async function sync(tx: Tx, rows: Row[]) {
  const cards = await tx.account.findMany({
    where: {
      archivedOn: null,
      type: { base: 'CREDIT', portfolioId: { in: rows.map((r) => r.portfolioId) } },
    },
    include: { type: { select: { portfolioId: true } } },
    orderBy: { id: 'asc' },
  });
  const draws = [];
  for (const card of cards) {
    if (card.credit == null) continue;
    const report = await calculate(tx, card.type.portfolioId, card);
    draws.push(...report.draws.filter((d) => d.group === rows[0]!.group));
  }
  return draws;
}
function validate(row: Row, date: string) {
  if (
    row.closed ||
    row.cancelled ||
    row.purgeAt ||
    row._count.payments ||
    row.creditKey?.includes(':draw/') ||
    row.account?.archivedOn ||
    (row.account && date < row.account.opening)
  )
    throw new ConflictException();
}

@Controller('api/portfolios/:portfolioId/calendar')
@UseGuards(AuthGuard)
export class MovesController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post('move')
  async move(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { user } = await this.access.require(cookie);
    const id = reference(body ?? {}, 'id');
    if (!id) throw new BadRequestException();
    const where = { id, portfolioId };
    try {
      return await writePortfolios(
        this.db,
        async (tx) => {
          const initial = await tx.operation.findFirst({ where, select: { group: true } });
          await lockGroups(tx, portfolioId, initial?.group ? [initial.group] : [], user.id);
          const row = await tx.operation.findFirst({ where, include: { series: true } });
          if (!row || row.suspended || row.group !== initial?.group) throw new ConflictException();
          const series = row.series;
          const read = (filter: Prisma.OperationWhereInput) =>
            tx.operation.findMany({ where: filter, include, orderBy: { id: 'asc' } });
          const saveSchedule = async (schedule: Prisma.InputJsonValue) => {
            if (series)
              await tx.recurringSeries.update({
                where: { id: series.id },
                data: { schedule, revision: { increment: 1 } },
              });
          };
          if (body.undo !== undefined) {
            const last = (
              await tx.portfolio.findUniqueOrThrow({ where: { id: portfolioId }, select: { lastMove: true } })
            ).lastMove as Undo | null;
            if (!last || last.id !== id || last.userId !== user.id || last.undo !== body.undo)
              throw new ConflictException();
            const rows = await read({ id: { in: last.states.map((s) => s.id) } });
            if (last.expected !== digest([rows, series?.revision])) throw new ConflictException();
            for (const [i, { id: key, ...data }] of last.states.entries()) {
              validate(rows[i]!, data.due);
              await tx.operation.update({ where: { id: key }, data });
            }
            if (last.schedule) await saveSchedule(last.schedule);
            await sync(tx, rows);
            await tx.portfolio.update({ where: { id: portfolioId }, data: { lastMove: Prisma.DbNull } });
            return { restored: true };
          }
          const from = dateOnly(field(body, 'from')),
            to = dateOnly(field(body, 'to'));
          const scope = field(body, 'scope') || 'ONE';
          const delta = (Date.parse(to) - Date.parse(from)) / 86400000;
          if (!delta || Math.abs(delta) > 3650 || !['ONE', 'ALL', 'FUTURE'].includes(scope))
            throw new BadRequestException();
          if (row.due !== from) throw new ConflictException();
          const wide = scope !== 'ONE';
          if (wide && (!series || row.exception || !row.slot)) throw new ConflictException();
          const first = scope === 'ALL' ? '' : row.slot!;
          const rows = await read(
            wide
              ? {
                  seriesId: series!.id,
                  slot: { gte: first },
                  exception: false,
                  closed: false,
                  cancelled: false,
                  purgeAt: null,
                  payments: { none: {} },
                }
              : row.group
                ? { group: row.group }
                : where,
          );
          if (!rows.some((r) => r.id === id)) throw new ConflictException();
          for (const r of rows) {
            const due = wide
              ? dateOnly(new Date(Date.parse(r.due) + delta * 86400000).toISOString().split('T')[0]!)
              : to;
            validate(r, due);
            await tx.operation.update({
              where: { id: r.id },
              data: {
                due,
                ...(series
                  ? { planned: due, ...(!wide ? { manualDate: true, exception: true, provisional: false } : {}) }
                  : {}),
              },
            });
          }
          if (series) {
            const rule = series.schedule as Schedule;
            await saveSchedule(
              wide ? { ...rule, shifts: [...(rule.shifts ?? []), { from: first, days: delta }] } : rule,
            );
          }
          const draws = await sync(tx, rows);
          const after = await read({ id: { in: rows.map((r) => r.id) } });
          if (after.find((r) => r.id === id)?.due !== to) throw new ConflictException();
          const days = await projectFor(
            tx,
            user,
            field(body, 'start'),
            field(body, 'today'),
            String(body.months),
            body.combined === true ? undefined : portfolioId,
            field(body, 'metric') || 'free',
          );
          // Идентификаторы впервые созданных снятий меняются после отката предпросмотра.
          const projection = days.map((day) => ({
            ...day,
            steps: day.steps?.map((s) => ({
              actual: s.actual,
              change: s.change,
              balance: s.balance,
              free: s.free,
            })),
          }));
          const token = digest([user.id, id, scope, to, rows, series?.revision, projection, draws]);
          const deadline = row.creditKey?.split('/')[1] ?? (row.transfer === 'REPAY' ? row.planned : '');
          // Выход через исключение откатывает и перенос, и перерасчёт связанных снятий.
          if (body.confirm === undefined)
            throw new Preview({
              days,
              token,
              draws,
              late: !!deadline && to > deadline,
              count: wide ? rows.length : 1,
            });
          if (body.confirm !== token) throw new ConflictException();
          const undo = randomUUID();
          const lastMove = {
            id,
            userId: user.id,
            undo,
            states: rows.map(snapshot),
            expected: digest([after, series ? series.revision + 1 : undefined]),
            schedule: series?.schedule ?? null,
          };
          await tx.portfolio.update({ where: { id: portfolioId }, data: { lastMove } });
          return { undo };
        },
        {
          actorId: user.id,
          category: 'calendar',
          action: (result) => ('restored' in result ? 'calendar.move.undo' : 'calendar.move'),
          entityId: id,
          metadata: { scope: field(body, 'scope') || 'ONE' },
        },
      );
    } catch (error) {
      if (error instanceof Preview) return error.data;
      throw error;
    }
  }
}
