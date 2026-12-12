import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { occurrences, type Schedule, type Pause } from '@mintyflow/core';
import { Access, AuthGuard, field, nameOf } from './access.js';
import { Database } from './database.js';
import { writable, accessible, lock } from './portfolio-access.js';
import { accountFor, amount, reference, tagsOf } from './operations.js';
import { horizon, scheduleOf, today } from './schedule.js';
import type { Prisma, RecurringSeries } from './generated/prisma/client.js';
type Tx = Prisma.TransactionClient;
type Plan = {
  name: string;
  kind: 'INCOME' | 'EXPENSE';
  amount: string;
  categoryId: string | null;
  accountId: string | null;
  comment: string;
  tags: string[];
};
type Version = { from: string; plan: Plan; stopped?: boolean };

async function planOf(tx: Tx, portfolioId: string, body: Record<string, unknown>, date: string): Promise<Plan> {
  const kind = field(body, 'kind');
  const comment = field(body, 'comment').trim();
  if ((kind !== 'INCOME' && kind !== 'EXPENSE') || comment.length > 2000 || comment.includes('\0'))
    throw new BadRequestException();
  const categoryId = reference(body, 'categoryId');
  if (categoryId && !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
    throw new NotFoundException();
  const accountId = await accountFor(tx, portfolioId, { ...body, date }, kind, false);
  return {
    name: nameOf(body),
    kind,
    comment,
    categoryId,
    accountId,
    amount: String(amount(body)),
    tags: tagsOf(body.tags),
  };
}

function versionAt(series: RecurringSeries, slot: string) {
  return (series.versions as Version[]).filter((v) => v.from <= slot).at(-1)!;
}
async function extend(tx: Tx, series: RecurringSeries, through: string) {
  const { portfolioId, authorId, id: seriesId } = series;
  const issued = new Set(series.issued);
  const dates = occurrences(series.schedule as Schedule, through, {}, series.pauses as Pause[]);
  const archived = new Set(
    (
      await tx.account.findMany({
        where: { type: { portfolioId }, archivedOn: { not: null } },
        select: { id: true },
      })
    ).map((a) => a.id),
  );
  const data: Prisma.OperationCreateManyInput[] = [];
  for (const { date, ...entry } of dates) {
    if (issued.has(entry.slot)) continue;
    const { plan, stopped } = versionAt(series, entry.slot);
    if (stopped) continue;
    issued.add(entry.slot);
    data.push({
      ...plan,
      ...entry,
      portfolioId,
      authorId,
      seriesId,
      planned: date,
      due: date,
      amount: BigInt(plan.amount),
      accountId: plan.accountId && archived.has(plan.accountId) ? null : plan.accountId,
    });
  }
  if (data.length) await tx.operation.createMany({ data });
  await tx.recurringSeries.update({ where: { id: seriesId }, data: { through, issued: [...issued] } });
}
export async function ensureSeries(db: Database, userId: string) {
  const through = horizon();
  const where = { through: { lt: through }, portfolio: { ...accessible(userId), archived: false } };
  const stale = await db.recurringSeries.findMany({ where, select: { portfolioId: true, id: true } });
  for (const { portfolioId, id } of stale)
    await db.$transaction(async (tx) => {
      await lock(tx, portfolioId);
      const series = await tx.recurringSeries.findFirst({ where: { ...where, id } });
      if (series) await extend(tx, series, through);
    });
}

@Controller('api/portfolios/:portfolioId/series')
@UseGuards(AuthGuard)
export class SeriesController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post('preview')
  async preview(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId } = await this.access.require(cookie);
    await this.db.$transaction((tx) => writable(tx, portfolioId, userId));
    const rule = scheduleOf(body.schedule);
    const through = horizon(rule.start > today() ? rule.start : today());
    const dates = occurrences(rule, through);
    if (dates.length >= 5) return dates;
    return occurrences({ ...rule, count: Math.min(5, rule.count ?? 5) }, '9998-12-31');
  }
  @Post()
  async create(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { userId: authorId } = await this.access.require(cookie);
    const schedule = scheduleOf(body.schedule);
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, authorId);
      const first = occurrences({ ...schedule, count: 1 }, '9998-12-31')[0];
      if (!first) throw new BadRequestException();
      const plan = await planOf(tx, portfolioId, body, first.date);
      const through = horizon();
      const series = await tx.recurringSeries.create({
        data: { portfolioId, authorId, schedule, through, versions: [{ from: '', plan }] },
      });
      await extend(tx, series, through);
      return { id: series.id };
    });
  }
}
