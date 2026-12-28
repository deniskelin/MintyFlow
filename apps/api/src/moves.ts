import { BadRequestException, Body, ConflictException, Controller, Post, UseGuards } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Schedule } from '@mintyflow/core';
import { AuthGuard } from './access.js';
import type { MoveInput } from '@mintyflow/contracts';
import { Prisma } from './generated/prisma/client.js';
import { lockGroups } from './history.js';
import { dateOnly } from './accounts.js';
import { CreditReport } from './credit/index.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { PortfolioRollback } from './portfolio-write.js';
import { clearOperationDeliveries } from './payment-assignments.js';
import { projectFor } from './portfolios.js';
import { SeriesPlan } from './series/index.js';
import { PortfolioStorage } from './storage/portfolio.js';

type Tx = Prisma.TransactionClient;
const digest = (data: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(data, (_: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v)))
    .digest('hex');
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
  schedule: Schedule | null;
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
    const report = await CreditReport.recalculate(tx, card.type.portfolioId, card);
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
  @Post('move')
  @PortfolioWrite()
  async move(@Portfolio() ctx: WritePortfolioRequest, @Body() body: MoveInput) {
    const { tx, portfolioId, user } = ctx;
    const id = body.id;
    const where = { id, portfolioId };
    const initial = await tx.operation.findFirst({ where, select: { group: true } });
    await lockGroups(tx, portfolioId, initial?.group ? [initial.group] : [], user.id);
    const row = await tx.operation.findFirst({ where, include: { series: true } });
    if (!row || row.suspended || row.group !== initial?.group) throw new ConflictException();
    const series = row.series;
    const read = (filter: Prisma.OperationWhereInput) =>
      tx.operation.findMany({ where: filter, include, orderBy: { id: 'asc' } });
    if (body.undo !== undefined) {
      const saved = await tx.portfolio.findUniqueOrThrow({
        where: { id: portfolioId },
        select: { lastMove: true },
      });
      const last = PortfolioStorage.decodeLastMove(saved.lastMove);
      if (!last || last.id !== id || last.userId !== user.id || last.undo !== body.undo)
        throw new ConflictException();
      const rows = await read({ id: { in: last.states.map((s) => s.id) } });
      if (last.expected !== digest([rows, series?.revision])) throw new ConflictException();
      for (const [i, { id: key, ...data }] of last.states.entries()) {
        validate(rows[i]!, data.due);
        await tx.operation.update({ where: { id: key }, data });
      }
      if (last.schedule && series) await SeriesPlan.saveSchedule(tx, series.id, last.schedule);
      await sync(tx, rows);
      await clearOperationDeliveries(
        tx,
        rows.map((r) => r.id),
      );
      await tx.portfolio.update({ where: { id: portfolioId }, data: { lastMove: Prisma.DbNull } });
      ctx.declareAudit({
        category: 'calendar',
        action: 'calendar.move.undo',
        entityId: id,
        metadata: { scope: body.scope || 'ONE' },
      });
      return { restored: true };
    }
    const from = dateOnly(body.from ?? ''),
      to = dateOnly(body.to ?? '');
    const scope = body.scope || 'ONE';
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
      const due = wide ? dateOnly(new Date(Date.parse(r.due) + delta * 86400000).toISOString().split('T')[0]!) : to;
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
      const rule = SeriesPlan.schedule(series.schedule);
      await SeriesPlan.saveSchedule(
        tx,
        series.id,
        wide ? { ...rule, shifts: [...(rule.shifts ?? []), { from: first, days: delta }] } : rule,
      );
    }
    const draws = await sync(tx, rows);
    const after = await read({ id: { in: rows.map((r) => r.id) } });
    if (after.find((r) => r.id === id)?.due !== to) throw new ConflictException();
    const days = await projectFor(
      tx,
      user,
      body.start ?? '',
      body.today ?? '',
      String(body.months ?? ''),
      body.combined === true ? (body.portfolios ?? []) : portfolioId,
      body.metric || 'free',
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
      throw new PortfolioRollback({
        days,
        token,
        draws,
        late: !!deadline && to > deadline,
        count: wide ? rows.length : 1,
      });
    if (body.confirm !== token) throw new ConflictException();
    await clearOperationDeliveries(
      tx,
      rows.map((r) => r.id),
    );
    const undo = randomUUID();
    const lastMove: Undo = {
      id,
      userId: user.id,
      undo,
      states: rows.map(snapshot),
      expected: digest([after, series ? series.revision + 1 : undefined]),
      schedule: series ? SeriesPlan.schedule(series.schedule) : null,
    };
    await tx.portfolio.update({
      where: { id: portfolioId },
      data: { lastMove: PortfolioStorage.encodeLastMove(lastMove) },
    });
    ctx.declareAudit({
      category: 'calendar',
      action: 'calendar.move',
      entityId: id,
      metadata: { scope: body.scope || 'ONE' },
    });
    return { undo };
  }
}
