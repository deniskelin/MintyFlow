import { extendLoanPlans } from '../loan-projection.js';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { scheduledDate, occurrences, toDateOnly, type DateOnly } from '@mintyflow/core';
import type {
  SeriesChangeInput,
  SeriesCreateInput,
  SeriesPlanInput,
  SeriesPreviewInput,
} from '@mintyflow/contracts';
import type { Database } from '../database.js';
import { accessible, lock } from '../portfolio-access.js';
import { accountFor, tagsOf } from '../operations.js';
import { clearOperationDeliveries, validatePayer } from '../payment-assignments.js';
import { horizon, scheduleOf, today } from '../schedule.js';
import { calendarFor } from '../calendar.js';
import { Prisma, type RecurringSeries } from '../generated/prisma/client.js';
import { SeriesPlanStore, type SeriesPlan as StoredPlan, type SeriesVersion } from '../storage/series.js';

type Tx = Prisma.TransactionClient;
type Plan = StoredPlan;
type Version = SeriesVersion;
type PauseChangeInput = Extract<SeriesChangeInput, { action: 'PAUSE' | 'RESUME' }>;
function isPauseChange(body: SeriesChangeInput): body is PauseChangeInput {
  return body.action === 'PAUSE' || body.action === 'RESUME';
}
// Сброс через помечает серию устаревшей, чтобы шов записи пересчитал её повторения.
const STALE_THROUGH = '0001-01-01';

async function planOf(
  tx: Tx,
  portfolioId: string,
  body: SeriesPlanInput,
  date: DateOnly,
): Promise<Plan & { payerId: string | null }> {
  const kind = body.kind;
  const comment = (body.comment ?? '').trim();
  const categoryId = body.categoryId || null;
  if (categoryId && !(await tx.category.findFirst({ where: { id: categoryId, portfolioId, archived: false } })))
    throw new NotFoundException();
  const accountId = await accountFor(tx, portfolioId, { ...body, date }, kind, false);
  const payerId = (await validatePayer(tx, portfolioId, body.payerId, kind, false)) ?? null;
  return {
    name: body.name.normalize().trim().replace(/\s+/gu, ' '),
    kind,
    comment,
    categoryId,
    accountId,
    payerId,
    amount: body.amount,
    tags: tagsOf(body.tags),
  };
}

function versionAt(versions: readonly Version[], slot: string) {
  return versions.filter((v) => v.from <= slot).at(-1)!;
}
async function extend(tx: Tx, series: RecurringSeries, through: DateOnly) {
  const { portfolioId, authorId, id: seriesId } = series;
  const issued = new Set(series.issued);
  const schedule = SeriesPlanStore.decodeSchedule(series.schedule);
  const versions = SeriesPlanStore.decodeVersions(series.versions);
  const pauses = SeriesPlanStore.decodePauses(series.pauses);
  const existing = await tx.operation.findMany({
    where: { seriesId },
    select: {
      id: true,
      slot: true,
      exception: true,
      closed: true,
      purgeAt: true,
      suspended: true,
      _count: { select: { payments: true } },
    },
  });
  const protectedSlots = new Set(
    existing.filter((o) => o.exception || o.closed || o._count.payments || o.purgeAt).map((o) => o.slot!),
  );
  const dates = occurrences(schedule, through, await calendarFor(tx, portfolioId), pauses, protectedSlots);
  const desired = new Set(dates.map((d) => d.slot));
  for (const suspended of [true, false]) {
    const ids = existing
      .filter(
        (o) => o.suspended !== suspended && !protectedSlots.has(o.slot!) && desired.has(o.slot!) !== suspended,
      )
      .map((o) => o.id);
    if (ids.length) await tx.operation.updateMany({ where: { id: { in: ids } }, data: { suspended } });
  }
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
    const { plan, stopped } = versionAt(versions, entry.slot);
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
      payerId: plan.payerId ?? null,
      accountId: plan.accountId && archived.has(plan.accountId) ? null : plan.accountId,
    });
  }
  if (data.length) await tx.operation.createMany({ data });
  await tx.recurringSeries.update({ where: { id: seriesId }, data: { through, issued: [...issued] } });
}
async function actualizeSeries(tx: Tx, portfolioId: string) {
  const through = horizon();
  const stale = await tx.recurringSeries.findMany({
    where: { portfolioId, through: { lt: through } },
    orderBy: { id: 'asc' },
  });
  for (const series of stale) await extend(tx, series, through);
}

async function extendHorizon(db: Database, userId: string) {
  const through = horizon();
  const stale = await db.recurringSeries.findMany({
    where: { through: { lt: through }, portfolio: { ...accessible(userId), archived: false } },
    select: { portfolioId: true },
  });
  const loanPlans = await db.loanPlan.findMany({
    where: {
      through: { lt: through },
      account: { archivedOn: null, type: { portfolio: { ...accessible(userId), archived: false } } },
    },
    select: { account: { select: { type: { select: { portfolioId: true } } } } },
  });
  const ids = [...stale.map((s) => s.portfolioId), ...loanPlans.map((p) => p.account.type.portfolioId)];
  for (const portfolioId of [...new Set(ids)].sort())
    await db.$transaction(async (tx) => {
      await lock(tx, portfolioId);
      const portfolio = await tx.portfolio.findFirst({
        where: { id: portfolioId, ...accessible(userId), archived: false },
        select: { id: true },
      });
      if (portfolio) {
        await actualizeSeries(tx, portfolioId);
        await extendLoanPlans(tx, portfolioId);
      }
    });
}

async function changeSeries(
  tx: Tx,
  portfolioId: string,
  id: string,
  body: SeriesChangeInput,
  options?: { allowSuspended?: boolean },
) {
  const series = await tx.recurringSeries.findFirst({ where: { id, portfolioId } });
  if (!series) throw new NotFoundException();
  if (body.revision !== series.revision) throw new ConflictException();
  const pauses = SeriesPlanStore.decodePauses(series.pauses);
  let versions = SeriesPlanStore.decodeVersions(series.versions);
  const schedule = SeriesPlanStore.decodeSchedule(series.schedule);
  if (isPauseChange(body)) {
    const action = body.action;
    const from = toDateOnly(body.from);
    if (action === 'PAUSE') {
      const until = body.until ? toDateOnly(body.until) : undefined;
      if (pauses.some((p) => (!p.until || p.until >= from) && (!until || until >= p.from)))
        throw new BadRequestException();
      pauses.push(until ? { from, until } : { from });
    } else {
      const i = pauses.findIndex((p) => p.from <= from && (!p.until || from <= p.until));
      if (i < 0) throw new BadRequestException();
      const pause = pauses[i]!;
      if (pause.from === from) pauses.splice(i, 1);
      else pause.until = toDateOnly(new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10));
    }
  } else {
    const action = body.action;
    const scope = body.scope;
    const slot = body.slot ?? '';
    const single = scope === 'ONE';
    const from = scope === 'ALL' ? '' : slot;
    const targets = await tx.operation.findMany({
      where: {
        seriesId: id,
        purgeAt: null,
        closed: false,
        payments: { none: {} },
        slot: single ? slot : { gte: from },
      },
      orderBy: { slot: 'asc' },
    });
    if (scope !== 'ALL' && !targets.some((o) => o.slot === slot && (!o.suspended || options?.allowSuspended)))
      throw new ConflictException();
    const selected = targets.filter((o) => single || !o.exception || body.replace === true);
    const where = { id: { in: selected.map((o) => o.id) } };
    const base = versionAt(versions, from).plan;
    let plan = base;
    if (action === 'TRASH') {
      const purgeAt = new Date(Date.now() + 30 * 86400000);
      // У каждого платежа собственная корзина, восстановление не затронет соседние даты.
      if (selected.length)
        await tx.$executeRaw`UPDATE "Operation" SET "trashId"=id,"purgeAt"=${purgeAt} WHERE id IN (${Prisma.join(selected.map((o) => Prisma.sql`${o.id}::uuid`))})`;
    } else if (action === 'SKIP') {
      await tx.operation.updateMany({ where, data: { cancelled: true, exception: single } });
    } else {
      const manual = single && action === 'EDIT';
      const first = selected[0]!;
      const date = manual
        ? body.date
          ? toDateOnly(body.date)
          : toDateOnly(first.due)
        : toDateOnly(first?.scheduled ?? schedule.start);
      const source = manual
        ? {
            ...base,
            accountId: first.accountId,
            categoryId: first.categoryId,
            comment: first.comment,
            amount: String(first.amount),
            tags: first.tags,
            payerId: first.payerId,
          }
        : base;
      const input: SeriesPlanInput =
        action === 'RESET'
          ? base
          : {
              name: base.name,
              kind: base.kind,
              amount: body.amount ?? source.amount,
              categoryId: body.categoryId === undefined ? source.categoryId : body.categoryId || null,
              accountId: body.accountId === undefined ? source.accountId : body.accountId || null,
              comment: body.comment === undefined ? source.comment : body.comment,
              tags: source.tags,
              payerId: body.payerId === undefined ? (source.payerId ?? null) : body.payerId || null,
            };
      plan = await planOf(tx, portfolioId, input, date);
      const values = {
        ...plan,
        payerId: plan.payerId ?? null,
        amount: BigInt(plan.amount),
        cancelled: false,
        exception: manual,
      };
      if (manual) {
        await tx.operation.updateMany({
          where,
          data: {
            ...values,
            due: date,
            planned: date,
            ...(date !== first.due ? { provisional: false, manualDate: true } : {}),
          },
        });
      } else {
        await tx.operation.updateMany({ where, data: values });
        const calendar = await calendarFor(tx, portfolioId);
        for (const o of selected.filter((o) => o.exception)) {
          const { date, provisional } = scheduledDate(toDateOnly(o.scheduled!), o.slot!, schedule, calendar);
          await tx.operation.update({
            where: { id: o.id },
            data: { planned: date, due: date, provisional, manualDate: false },
          });
        }
      }
      await clearOperationDeliveries(
        tx,
        selected.map((o) => o.id),
      );
    }
    if (!single) versions = [...versions.filter((v) => v.from < from), { from, plan, stopped: action !== 'EDIT' }];
  }
  const updated = await tx.recurringSeries.update({
    where: { id },
    data: {
      versions: SeriesPlanStore.encodeVersions(versions),
      pauses: SeriesPlanStore.encodePauses(pauses),
      revision: { increment: 1 },
      through: STALE_THROUGH,
    },
  });
  return { revision: updated.revision };
}

async function previewSeries(tx: Tx, portfolioId: string, body: SeriesPreviewInput) {
  const calendar = await calendarFor(tx, portfolioId);
  const rule = scheduleOf(body.schedule);
  const through = horizon(rule.start > today() ? rule.start : today());
  const dates = occurrences(rule, through, calendar);
  if (dates.length >= 5) return dates;
  return occurrences({ ...rule, count: Math.min(5, rule.count ?? 5) }, toDateOnly('9998-12-31'), calendar);
}

async function createSeries(tx: Tx, portfolioId: string, body: SeriesCreateInput, authorId: string) {
  const schedule = scheduleOf(body.schedule);
  const first = occurrences(
    { ...schedule, count: 1 },
    toDateOnly('9998-12-31'),
    await calendarFor(tx, portfolioId),
  )[0];
  if (!first) throw new BadRequestException();
  const plan = await planOf(tx, portfolioId, body, first.date);
  const series = await tx.recurringSeries.create({
    data: {
      portfolioId,
      authorId,
      schedule: SeriesPlanStore.encodeSchedule(schedule),
      through: STALE_THROUGH,
      versions: SeriesPlanStore.encodeVersions([{ from: '', plan }]),
    },
  });
  return { id: series.id };
}

// Публичный интерфейс модуля регулярных операций и их плана.
export const SeriesPlan = {
  actualize: actualizeSeries,
  extendHorizon,
  change: changeSeries,
  preview: previewSeries,
  create: createSeries,
  schedule: (raw: unknown) => SeriesPlanStore.decodeSchedule(raw),
  versions: (raw: unknown) => SeriesPlanStore.decodeVersions(raw),
  pauses: (raw: unknown) => SeriesPlanStore.decodePauses(raw),
  async saveSchedule(tx: Tx, seriesId: string, schedule: ReturnType<typeof SeriesPlanStore.decodeSchedule>) {
    await tx.recurringSeries.update({
      where: { id: seriesId },
      data: { schedule: SeriesPlanStore.encodeSchedule(schedule), revision: { increment: 1 } },
    });
  },
};
