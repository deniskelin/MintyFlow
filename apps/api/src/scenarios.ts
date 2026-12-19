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
  applyScenario,
  kopeks,
  operationId,
  plusDays,
  project,
  toDateOnly,
  type DateOnly,
  type Envelope,
  type LedgerAccount,
  type Operation,
  type OperationId,
  type ScenarioOverlay,
} from '@mintyflow/core';
import {
  scenarioChangesSchema,
  scenarioSaveInputSchema,
  type PlanScenario,
  type ScenarioChange,
  type ScenarioCompare,
  type ScenarioImpact,
  type ScenarioPoint,
} from '@mintyflow/contracts';
import { Access, AuthGuard, nameOf } from './access.js';
import { audit } from './audit.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { coreEnvelopes } from './envelopes.js';
import { Database } from './database.js';
import { accessible, writable } from './portfolio-access.js';
import { ReadsPlan } from './plan-read.js';
import type { Prisma } from './generated/prisma/client.js';

const HORIZON_MONTHS = 36;
const scenarioSelect = {
  id: true,
  portfolioId: true,
  name: true,
  changes: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PlanScenarioSelect;
type ScenarioRow = Prisma.PlanScenarioGetPayload<{ select: typeof scenarioSelect }>;

function storedChanges(raw: unknown): ScenarioChange[] {
  const parsed = scenarioChangesSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

function present(row: ScenarioRow): PlanScenario {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    name: row.name,
    changes: storedChanges(row.changes),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isMonthEnd(date: string) {
  const next = new Date(date + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10).endsWith('-01');
}

type Flow = { total: bigint; dates: Map<string, bigint> };

function futureFlows(
  accounts: LedgerAccount[],
  operations: Operation[],
  today: DateOnly,
  through: DateOnly,
  envelopes: readonly Envelope[],
) {
  const days = project(accounts, operations, plusDays(today, 1), HORIZON_MONTHS, today, 'free', envelopes);
  const flows = new Map<string, Flow>();
  for (const day of days) {
    if (day.date > through) break;
    for (const step of day.steps) {
      const key = step.id;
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

function changeDate(before: Map<string, bigint>, after: Map<string, bigint>) {
  const dates = new Set([...before.keys(), ...after.keys()]);
  for (const date of [...dates].sort()) {
    if ((before.get(date) ?? 0n) !== (after.get(date) ?? 0n)) return date;
  }
  return null;
}

type LowDay = { date: string; low: bigint };
function lowest(days: readonly LowDay[]) {
  let value: bigint | null = null;
  let date = '';
  for (const day of days) {
    if (value === null || day.low < value) {
      value = day.low;
      date = day.date;
    }
  }
  if (value === null || !date) throw new BadRequestException();
  return { value, date };
}

async function validateScenario(tx: Prisma.TransactionClient, portfolioId: string, body: unknown) {
  const parsed = scenarioSaveInputSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException();
  const name = nameOf(parsed.data);
  const changes = parsed.data.changes;
  if (changes.length > 200) throw new BadRequestException();
  const addIds: string[] = [];
  const referenced = new Set<string>();
  const cleaned: ScenarioChange[] = [];
  for (const change of changes) {
    if (change.type === 'ADD') {
      if (addIds.includes(change.id) || referenced.has(change.id)) throw new BadRequestException();
      const title = change.name.normalize().trim().replace(/\s+/gu, ' ');
      if (!title || title.length > 120) throw new BadRequestException();
      addIds.push(change.id);
      if (change.accountId) {
        const account = await tx.account.findFirst({
          where: { id: change.accountId, type: { portfolioId } },
          select: { id: true },
        });
        if (!account) throw new BadRequestException();
      }
      cleaned.push({ ...change, name: title });
    } else {
      if (referenced.has(change.operationId)) throw new BadRequestException();
      referenced.add(change.operationId);
      if (change.type === 'EDIT') {
        if (change.name !== undefined) {
          const title = change.name.normalize().trim().replace(/\s+/gu, ' ');
          if (!title || title.length > 120) throw new BadRequestException();
          if (change.amount === undefined && change.date === undefined && !title) throw new BadRequestException();
          cleaned.push({ ...change, name: title });
        } else {
          if (change.amount === undefined && change.date === undefined) throw new BadRequestException();
          cleaned.push(change);
        }
      } else {
        cleaned.push(change);
      }
    }
  }
  if (addIds.length) {
    const collision = await tx.operation.count({ where: { portfolioId, id: { in: addIds } } });
    if (collision > 0) throw new BadRequestException();
  }
  if (referenced.size) {
    const operations = await tx.operation.findMany({
      where: { portfolioId, purgeAt: null, suspended: false, id: { in: [...referenced] } },
      select: { id: true, kind: true, group: true },
    });
    if (operations.length !== referenced.size) throw new BadRequestException();
    for (const operation of operations) {
      if (operation.group || (operation.kind !== 'INCOME' && operation.kind !== 'EXPENSE'))
        throw new BadRequestException();
    }
  }
  return { name, changes: cleaned };
}

function overlaysFrom(changes: readonly ScenarioChange[]): ScenarioOverlay[] {
  const overlays: ScenarioOverlay[] = [];
  for (const change of changes) {
    if (change.type === 'ADD') {
      overlays.push({
        type: 'ADD',
        id: operationId(change.id),
        kind: change.kind,
        amount: kopeks(BigInt(change.amount)),
        date: toDateOnly(change.date),
        accountId: change.accountId ? accountId(change.accountId) : null,
      });
    } else if (change.type === 'EDIT') {
      const overlay: {
        type: 'EDIT';
        operationId: OperationId;
        amount?: ReturnType<typeof kopeks>;
        date?: DateOnly;
      } = {
        type: 'EDIT',
        operationId: operationId(change.operationId),
      };
      if (change.amount !== undefined) overlay.amount = kopeks(BigInt(change.amount));
      if (change.date !== undefined) overlay.date = toDateOnly(change.date);
      overlays.push(overlay);
    } else {
      overlays.push({ type: 'CANCEL', operationId: operationId(change.operationId) });
    }
  }
  return overlays;
}

@Controller('api/portfolios/:portfolioId/scenarios')
@UseGuards(AuthGuard)
export class ScenariosController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async list(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
  ): Promise<PlanScenario[]> {
    const { userId } = await this.access.require(cookie);
    const portfolio = await this.db.portfolio.findFirst({
      where: { id: portfolioId, ...accessible(userId) },
      select: { id: true },
    });
    if (!portfolio) throw new NotFoundException();
    const rows = await this.db.planScenario.findMany({
      where: { portfolioId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: scenarioSelect,
    });
    return rows.map(present);
  }

  @Post()
  async create(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: unknown,
  ): Promise<PlanScenario> {
    const { userId } = await this.access.require(cookie);
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const data = await validateScenario(tx, portfolioId, body);
      const row = await tx.planScenario.create({
        data: { portfolioId, authorId: userId, name: data.name, changes: data.changes },
        select: scenarioSelect,
      });
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'scenario.create',
        portfolioIds: [portfolioId],
        entityId: row.id,
      });
      return present(row);
    });
  }

  @Post(':id')
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<PlanScenario> {
    const { userId } = await this.access.require(cookie);
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const existing = await tx.planScenario.findFirst({ where: { id, portfolioId }, select: { id: true } });
      if (!existing) throw new NotFoundException();
      const data = await validateScenario(tx, portfolioId, body);
      const row = await tx.planScenario.update({
        where: { id },
        data: { name: data.name, changes: data.changes },
        select: scenarioSelect,
      });
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'scenario.update',
        portfolioIds: [portfolioId],
        entityId: id,
      });
      return present(row);
    });
  }

  @Post(':id/remove')
  @HttpCode(204)
  async remove(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const { userId } = await this.access.require(cookie);
    await this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const result = await tx.planScenario.deleteMany({ where: { id, portfolioId } });
      if (!result.count) throw new NotFoundException();
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'scenario.remove',
        portfolioIds: [portfolioId],
        entityId: id,
      });
    });
  }

  @Get(':id/compare')
  @ReadsPlan()
  async compare(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('today') rawToday: string,
    @Query('horizon') rawHorizon?: string,
  ): Promise<ScenarioCompare> {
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
        const scenario = await tx.planScenario.findFirst({
          where: { id, portfolioId },
          select: scenarioSelect,
        });
        if (!scenario) throw new NotFoundException();
        const item = await tx.portfolio.findUnique({
          where: { id: portfolioId },
          select: {
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        });
        if (!item) throw new NotFoundException();
        const accounts = item.types.flatMap((type) =>
          type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
        );
        const envelopes = coreEnvelopes(item.envelopes);
        const baseOperations = item.operations.map(coreOperation);
        const stored = storedChanges(scenario.changes);
        const overlays = overlaysFrom(stored);
        const scenarioOperations = applyScenario(baseOperations, overlays, today);

        const baseDays = project(accounts, baseOperations, today, HORIZON_MONTHS, today, 'free', envelopes);
        const scenarioDays = project(accounts, scenarioOperations, today, HORIZON_MONTHS, today, 'free', envelopes);
        const baseByDate = new Map(baseDays.map((day) => [day.date, day]));
        const scenarioByDate = new Map(scenarioDays.map((day) => [day.date, day]));
        const monthEnds: DateOnly[] = baseDays
          .filter((day) => isMonthEnd(day.date))
          .map((day) => toDateOnly(day.date));
        const dates = monthEnds.slice(0, horizon);
        if (!dates.length) throw new BadRequestException();
        const points: ScenarioPoint[] = dates.map((date) => {
          const baseDay = baseByDate.get(date);
          const scenarioDay = scenarioByDate.get(date);
          if (!baseDay || !scenarioDay) throw new BadRequestException();
          return {
            date,
            baseFree: baseDay.close.toString(),
            scenarioFree: scenarioDay.close.toString(),
            delta: (scenarioDay.close - baseDay.close).toString(),
          };
        });
        const through = dates.at(-1)!;
        const baseToday = baseDays[0]!.close;
        const scenarioToday = scenarioDays[0]!.close;
        const baseline = scenarioToday - baseToday;
        const totalDelta = BigInt(points.at(-1)!.delta);
        const inRange = (day: { date: string }) => day.date >= today && day.date <= through;
        const baseLow = lowest(baseDays.filter(inRange).map((day) => ({ date: day.date, low: day.low })));
        const scenarioLow = lowest(scenarioDays.filter(inRange).map((day) => ({ date: day.date, low: day.low })));

        const baseFlows = futureFlows(accounts, baseOperations, today, through, envelopes);
        const scenarioFlows = futureFlows(accounts, scenarioOperations, today, through, envelopes);
        const baseOpsById = new Map(item.operations.map((operation) => [operation.id, operation]));
        const info = new Map<string, { type: 'ADD' | 'EDIT' | 'CANCEL'; name: string }>();
        for (const change of stored) {
          if (change.type === 'ADD') {
            info.set(change.id, { type: 'ADD', name: change.name });
          } else {
            const operation = baseOpsById.get(change.operationId);
            if (!operation) continue;
            info.set(operation.group ?? operation.id, {
              type: change.type,
              name: change.type === 'EDIT' ? (change.name ?? operation.name) : operation.name,
            });
          }
        }
        const keys = new Set([...baseFlows.keys(), ...scenarioFlows.keys()]);
        const changes: ScenarioImpact[] = [];
        for (const key of keys) {
          const before = baseFlows.get(key);
          const after = scenarioFlows.get(key);
          const empty: Map<string, bigint> = new Map();
          const date = changeDate(before?.dates ?? empty, after?.dates ?? empty);
          if (date === null) continue;
          const beforeTotal = before?.total ?? 0n;
          const afterTotal = after?.total ?? 0n;
          const detail = info.get(key) ?? { type: 'EDIT' as const, name: '' };
          changes.push({
            changeId: key,
            type: detail.type,
            name: detail.name,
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
          scenario: present(scenario),
          today,
          through,
          summary: {
            baseFreeToday: baseToday.toString(),
            scenarioFreeToday: scenarioToday.toString(),
            baseline: baseline.toString(),
            baseLow: baseLow.value.toString(),
            baseLowDate: baseLow.date,
            scenarioLow: scenarioLow.value.toString(),
            scenarioLowDate: scenarioLow.date,
            totalDelta: totalDelta.toString(),
          },
          points,
          changes,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
