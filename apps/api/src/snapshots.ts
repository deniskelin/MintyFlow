import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  accountId,
  kopeks,
  operationId,
  plusDays,
  project,
  toDateOnly,
  type Base,
  type CreditMode,
  type DateOnly,
  type Envelope,
  type Kopeks,
  type LedgerAccount,
  type Operation,
  type OperationKind,
} from '@mintyflow/core';
import type { PlanSnapshot, SnapshotChange, SnapshotCompare, SnapshotPoint } from '@mintyflow/contracts';
import { Access, AuthGuard, field } from './access.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { coreEnvelopes, monthRange } from './envelopes.js';
import { Database } from './database.js';
import { actualizePlan, writePortfolios } from './plan.js';
import { accessible, writable } from './portfolio-access.js';
import type { Prisma } from './generated/prisma/client.js';

type StoredRule = {
  since: string;
  free: boolean | null;
  savings: boolean | null;
  net: boolean | null;
  creditMode?: CreditMode;
};
type StoredAccount = {
  id: string;
  base: Base;
  opening: string;
  balance: string;
  limit: string;
  archivedOn: string | null;
  rules: StoredRule[];
  typeRules: StoredRule[];
  overdueIncome: boolean;
  overdueExpense: boolean;
};
type StoredPayment = { accountId: string | null; date: string; amount: string; batch?: string | null };
type StoredOperation = {
  id: string;
  position: string;
  kind: OperationKind;
  group?: string | null;
  cancelled?: boolean;
  due: string;
  amount: string;
  accountId: string | null;
  closed: boolean;
  payments: StoredPayment[];
  name?: string;
  categoryId?: string | null;
  sourceId?: string | null;
  splits?: { categoryId: string; amount: string }[];
};
type StoredEnvelope = { id: string; categoryId: string; month: string; amount: string };
type StoredPlan = {
  accounts: StoredAccount[];
  operations: StoredOperation[];
  minimum: string;
  envelopes?: StoredEnvelope[];
};
type StoredDay = {
  date: string;
  free: string;
  low: string;
  net: string;
  savings: string;
  debt: string;
};
type StoredForecast = {
  asOf: string;
  through: string;
  days: StoredDay[];
};
type Flow = { total: bigint; dates: Map<string, bigint> };
type Meta = { id: string; name: string };

const HORIZON_MONTHS = 36;
const summarySelect = {
  id: true,
  portfolioId: true,
  name: true,
  asOf: true,
  through: true,
  createdAt: true,
} satisfies Prisma.PlanSnapshotSelect;

function present(row: {
  id: string;
  portfolioId: string;
  name: string;
  asOf: string;
  through: string;
  createdAt: Date;
}): PlanSnapshot {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    name: row.name,
    asOf: row.asOf,
    through: row.through,
    createdAt: row.createdAt.toISOString(),
  };
}

function snapshotName(body: unknown, today: DateOnly) {
  const raw = field(body, 'name').normalize().trim().replace(/\s+/gu, ' ');
  if (!raw) return 'Снимок на ' + today;
  if (raw.length > 80 || /\p{Cc}/u.test(raw)) throw new BadRequestException();
  return raw;
}

function stringify(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? item.toString() : item)),
  );
}

function buildPlan(
  accounts: LedgerAccount[],
  operations: Operation[],
  minimum: Kopeks,
  envelopeRows: readonly { id: string; categoryId: string; month: string; amount: bigint }[],
): StoredPlan {
  return stringify({
    accounts,
    operations,
    minimum: minimum.toString(),
    envelopes: envelopeRows.map((row) => ({
      id: row.id,
      categoryId: row.categoryId,
      month: row.month,
      amount: row.amount.toString(),
    })),
  }) as StoredPlan;
}

function revivePlan(input: unknown) {
  const plan = input as StoredPlan;
  const accounts = plan.accounts.map((account) => ({
    ...account,
    id: accountId(account.id),
    opening: toDateOnly(account.opening),
    archivedOn: account.archivedOn ? toDateOnly(account.archivedOn) : null,
    balance: kopeks(BigInt(account.balance)),
    limit: kopeks(BigInt(account.limit)),
    rules: account.rules.map((rule) => ({ ...rule, since: toDateOnly(rule.since) })),
    typeRules: account.typeRules.map((rule) => ({ ...rule, since: toDateOnly(rule.since) })),
  })) as LedgerAccount[];
  const operations = plan.operations.map((operation) => ({
    id: operationId(operation.id),
    kind: operation.kind,
    position: BigInt(operation.position),
    group: operation.group ?? null,
    cancelled: operation.cancelled ?? false,
    due: toDateOnly(operation.due),
    amount: kopeks(BigInt(operation.amount)),
    accountId: operation.accountId ? accountId(operation.accountId) : null,
    closed: operation.closed,
    payments: operation.payments.map((payment) => ({
      accountId: payment.accountId ? accountId(payment.accountId) : null,
      date: toDateOnly(payment.date),
      amount: kopeks(BigInt(payment.amount)),
      batch: payment.batch ?? null,
    })),
    categoryId: operation.categoryId ?? null,
    sourceId: operation.sourceId ?? null,
    splits: (operation.splits ?? []).map((split) => ({
      categoryId: split.categoryId,
      amount: kopeks(BigInt(split.amount)),
    })),
  })) as Operation[];
  const envelopes: Envelope[] = (plan.envelopes ?? []).map((envelope) => ({
    id: envelope.id,
    categoryId: envelope.categoryId,
    ...monthRange(envelope.month),
    amount: kopeks(BigInt(envelope.amount)),
  }));
  return { accounts, operations, minimum: kopeks(BigInt(plan.minimum)), envelopes, plan };
}

function buildForecast(
  accounts: LedgerAccount[],
  operations: Operation[],
  asOf: DateOnly,
  envelopes: readonly Envelope[],
): StoredForecast {
  const free = project(accounts, operations, asOf, HORIZON_MONTHS, asOf, 'free', envelopes);
  const net = project(accounts, operations, asOf, HORIZON_MONTHS, asOf, 'net', envelopes);
  const savings = project(accounts, operations, asOf, HORIZON_MONTHS, asOf, 'savings', envelopes);
  const debt = project(accounts, operations, asOf, HORIZON_MONTHS, asOf, 'debt', envelopes);
  return {
    asOf,
    through: free.at(-1)!.date,
    days: free.map((day, index) => ({
      date: day.date,
      free: day.close.toString(),
      low: day.low.toString(),
      net: net[index]!.close.toString(),
      savings: savings[index]!.close.toString(),
      debt: debt[index]!.close.toString(),
    })),
  };
}

function isMonthEnd(date: string) {
  const next = new Date(date + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10).endsWith('-01');
}

function tomorrow(date: DateOnly) {
  return plusDays(date, 1);
}

function futureFlows(
  accounts: LedgerAccount[],
  operations: Operation[],
  today: DateOnly,
  planToday: DateOnly,
  through: DateOnly,
  envelopes: readonly Envelope[] = [],
) {
  const days = project(accounts, operations, tomorrow(today), HORIZON_MONTHS, planToday, 'free', envelopes);
  const flows = new Map<string, Flow>();
  for (const day of days) {
    if (day.date > through) break;
    for (const step of day.steps) {
      const key = step.group ?? step.id;
      if (!key) continue;
      let flow = flows.get(key);
      if (!flow) {
        flow = { total: 0n, dates: new Map() };
        flows.set(key, flow);
      }
      flow.total += step.change;
      flow.dates.set(day.date, (flow.dates.get(day.date) ?? 0n) + step.change);
    }
  }
  return flows;
}

function metadata(operations: readonly { id: string; name?: string; group?: string | null; kind?: string }[]) {
  const result = new Map<string, Meta>();
  for (const operation of operations) {
    const key = operation.group ?? operation.id;
    if (result.has(key)) continue;
    result.set(key, { id: operation.id, name: operation.name ?? '' });
  }
  return result;
}

function changeDate(before: Map<string, bigint>, after: Map<string, bigint>) {
  const dates = new Set([...before.keys(), ...after.keys()]);
  for (const date of [...dates].sort()) {
    if ((before.get(date) ?? 0n) !== (after.get(date) ?? 0n)) return date;
  }
  return null;
}

type SnapshotDayInput = { date: string; low: bigint | string };
function minimum(days: readonly SnapshotDayInput[]) {
  let value: bigint | null = null;
  let date = '';
  for (const day of days) {
    const low = typeof day.low === 'bigint' ? day.low : BigInt(day.low);
    if (value === null || low < value) {
      value = low;
      date = day.date;
    }
  }
  if (value === null || !date) throw new BadRequestException();
  return { value, date };
}

@Controller('api/portfolios/:portfolioId/snapshots')
@UseGuards(AuthGuard)
export class SnapshotsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async list(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
  ): Promise<PlanSnapshot[]> {
    const { userId } = await this.access.require(cookie);
    const portfolio = await this.db.portfolio.findFirst({
      where: { id: portfolioId, ...accessible(userId) },
      select: { id: true },
    });
    if (!portfolio) throw new NotFoundException();
    const rows = await this.db.planSnapshot.findMany({
      where: { portfolioId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: summarySelect,
    });
    return rows.map(present);
  }

  @Post()
  async create(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<PlanSnapshot> {
    const { userId } = await this.access.require(cookie);
    const today = dateOnly(field(body, 'today'));
    const name = snapshotName(body, today);
    return writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
        await actualizePlan(tx, portfolioId);
        const item = await tx.portfolio.findUnique({
          where: { id: portfolioId },
          select: {
            minimum: true,
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        });
        if (!item) throw new NotFoundException();
        const accounts = item.types.flatMap((type) =>
          type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
        );
        const operations = item.operations.map(coreOperation);
        const minimum = kopeks(item.minimum);
        const plan = buildPlan(accounts, operations, minimum, item.envelopes);
        const forecast = buildForecast(accounts, operations, today, coreEnvelopes(item.envelopes));
        const row = await tx.planSnapshot.create({
          data: {
            portfolioId,
            authorId: userId,
            name,
            asOf: today,
            through: forecast.through,
            plan,
            forecast,
          },
          select: summarySelect,
        });
        return present(row);
      },
      {
        actorId: userId,
        category: 'portfolio',
        action: 'snapshot.create',
        entityId: (result) => result.id,
      },
    );
  }

  @Get(':id/compare')
  async compare(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('today') rawToday: string,
    @Query('horizon') rawHorizon?: string,
  ): Promise<SnapshotCompare> {
    const { userId } = await this.access.require(cookie);
    const today = dateOnly(rawToday);
    const horizon = rawHorizon === undefined ? 12 : Number(rawHorizon);
    if (![12, 24, 36].includes(horizon)) throw new BadRequestException();
    return this.db.$transaction(
      async (tx) => {
        const portfolio = await tx.portfolio.findFirst({
          where: { id: portfolioId, ...accessible(userId) },
          select: { id: true },
        });
        if (!portfolio) throw new NotFoundException();
        const snapshot = await tx.planSnapshot.findFirst({
          where: { id, portfolioId },
          select: { ...summarySelect, plan: true, forecast: true },
        });
        if (!snapshot) throw new NotFoundException();
        if (today < snapshot.asOf || today > snapshot.through) throw new BadRequestException();
        const item = await tx.portfolio.findUnique({
          where: { id: portfolioId },
          select: {
            minimum: true,
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        });
        if (!item) throw new NotFoundException();
        const currentAccounts = item.types.flatMap((type) =>
          type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
        );
        const currentOperations = item.operations.map(coreOperation);
        const currentEnvelopes = coreEnvelopes(item.envelopes);
        const currentRaw = item.operations;
        const saved = revivePlan(snapshot.plan);
        const forecast = snapshot.forecast as StoredForecast;
        const snapshotDays = new Map(forecast.days.map((day) => [day.date, day]));
        if (!snapshotDays.has(today)) throw new BadRequestException();

        const currentDays = project(
          currentAccounts,
          currentOperations,
          today,
          HORIZON_MONTHS,
          today,
          'free',
          currentEnvelopes,
        );
        const currentByDate = new Map(currentDays.map((day) => [day.date, day]));
        const monthEnds: DateOnly[] = forecast.days
          .filter((day) => day.date >= today && day.date <= snapshot.through && isMonthEnd(day.date))
          .map((day) => toDateOnly(day.date));
        const dates = monthEnds.slice(0, horizon);
        if (!dates.length) dates.push(toDateOnly(snapshot.through));
        const points: SnapshotPoint[] = dates.map((date) => {
          const savedDay = snapshotDays.get(date);
          const currentDay = currentByDate.get(date);
          if (!savedDay || !currentDay) throw new BadRequestException();
          const snapshotFree = BigInt(savedDay.free);
          const currentFree = currentDay.close;
          return {
            date,
            snapshotFree: snapshotFree.toString(),
            currentFree: currentFree.toString(),
            delta: (currentFree - snapshotFree).toString(),
          };
        });
        const through = dates.at(-1)!;
        const snapshotToday = BigInt(snapshotDays.get(today)!.free);
        const currentToday = currentByDate.get(today)!.close;
        const baseline = currentToday - snapshotToday;
        const totalDelta = BigInt(points.at(-1)!.delta);
        const savedLow = minimum(
          forecast.days
            .filter((day) => day.date >= today && day.date <= through)
            .map((day) => ({ date: toDateOnly(day.date), low: day.low })),
        );
        const currentLow = minimum(
          currentDays
            .filter((day) => day.date >= today && day.date <= through)
            .map((day) => ({ date: day.date, low: day.low })),
        );

        const savedFlows = futureFlows(
          saved.accounts,
          saved.operations,
          today,
          toDateOnly(snapshot.asOf),
          through,
          saved.envelopes,
        );
        const currentFlows = futureFlows(
          currentAccounts,
          currentOperations,
          today,
          today,
          through,
          currentEnvelopes,
        );
        const savedMeta = metadata(saved.plan.operations);
        const currentMeta = metadata(currentRaw);
        const keys = new Set([...savedFlows.keys(), ...currentFlows.keys()]);
        const changes: SnapshotChange[] = [];
        for (const key of keys) {
          const before = savedFlows.get(key);
          const after = currentFlows.get(key);
          const beforeDates = before?.dates ?? new Map<string, bigint>();
          const afterDates = after?.dates ?? new Map<string, bigint>();
          const date = changeDate(beforeDates, afterDates);
          if (date === null) continue;
          const beforeTotal = before?.total ?? 0n;
          const afterTotal = after?.total ?? 0n;
          const meta = currentMeta.get(key) ?? savedMeta.get(key);
          const kind: SnapshotChange['kind'] = !before ? 'ADDED' : !after ? 'REMOVED' : 'CHANGED';
          changes.push({
            kind,
            operationId: meta?.id ?? null,
            name: meta?.name ?? '',
            date,
            impact: (afterTotal - beforeTotal).toString(),
            beforeFlow: before ? beforeTotal.toString() : null,
            afterFlow: after ? afterTotal.toString() : null,
          });
        }
        changes.sort((a, b) => {
          const left = BigInt(a.impact);
          const right = BigInt(b.impact);
          const size = (value: bigint) => (value < 0n ? -value : value);
          const diff = size(right) - size(left);
          if (diff !== 0n) return diff > 0n ? 1 : -1;
          return (a.date ?? '').localeCompare(b.date ?? '') || a.name.localeCompare(b.name);
        });
        return {
          snapshot: present(snapshot),
          today,
          through,
          summary: {
            snapshotFreeToday: snapshotToday.toString(),
            currentFreeToday: currentToday.toString(),
            baseline: baseline.toString(),
            snapshotLow: savedLow.value.toString(),
            snapshotLowDate: savedLow.date,
            currentLow: currentLow.value.toString(),
            currentLowDate: currentLow.date,
            totalDelta: totalDelta.toString(),
          },
          points,
          changes,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  @Post(':id/remove')
  @HttpCode(204)
  async remove(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const { userId } = await this.access.require(cookie);
    await writePortfolios(
      this.db,
      async (tx) => {
        await writable(tx, portfolioId, userId);
        const result = await tx.planSnapshot.deleteMany({ where: { id, portfolioId } });
        if (!result.count) throw new NotFoundException();
      },
      {
        actorId: userId,
        category: 'portfolio',
        action: 'snapshot.remove',
        entityId: id,
      },
    );
  }
}
