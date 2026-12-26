import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
  analyzeScenarioGap,
  applyScenario,
  assertNever,
  buildScenarioTemplate,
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
  type ScenarioGapAnalysis,
  type ScenarioOverlay,
  type ScenarioTemplateAffected as CoreTemplateAffected,
  type ScenarioTemplateChange as CoreTemplateChange,
  type ScenarioTemplateInput as CoreTemplateInput,
} from '@mintyflow/core';
import type {
  PlanScenario,
  ScenarioAnalysis,
  ScenarioChange,
  ScenarioCompare,
  ScenarioComparison,
  ScenarioImpact,
  ScenarioPoint,
  ScenarioSaveInput,
  ScenarioTemplateAffected,
  ScenarioTemplatePreview,
  ScenarioTemplatePreviewInput,
} from '@mintyflow/contracts';
import { AuthGuard, nameOf } from './access.js';
import { dateOnly, operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation } from './core-adapters.js';
import { coreEnvelopes } from './envelopes.js';
import { Database } from './database.js';
import {
  Portfolio,
  PortfolioPreview,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import { ReadsPlan } from './plan-read.js';
import { ScenarioStore } from './storage/collections.js';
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

function present(row: ScenarioRow): PlanScenario {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    name: row.name,
    changes: ScenarioStore.decodeChanges(row.changes),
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

async function validateScenario(tx: Prisma.TransactionClient, portfolioId: string, body: ScenarioSaveInput) {
  const name = nameOf(body);
  const changes = body.changes;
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

type ScenarioBaseOperation = Operation & { name?: string | null };

async function loadScenarioData(tx: Prisma.TransactionClient, portfolioId: string) {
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
  const baseOperations: ScenarioBaseOperation[] = item.operations.map(coreOperation);
  return { accounts, baseOperations, envelopes: coreEnvelopes(item.envelopes) };
}

function scenarioNames(
  operations: readonly ScenarioBaseOperation[],
  changes: readonly ScenarioChange[],
): Record<string, string> {
  const names: Record<string, string> = {};
  for (const operation of operations) if (operation.name) names[operation.id] = operation.name;
  for (const change of changes) {
    if (change.type === 'ADD') names[change.id] = change.name;
    else if (change.type === 'EDIT' && change.name) names[change.operationId] = change.name;
  }
  return names;
}

function templateInput(input: ScenarioTemplatePreviewInput['template']): CoreTemplateInput {
  switch (input.type) {
    case 'DELAY_INCOME':
      return { type: 'DELAY_INCOME', operationId: operationId(input.operationId), days: input.days };
    case 'REDUCE_INCOME':
      return {
        type: 'REDUCE_INCOME',
        operationIds: input.operationIds.map((id) => operationId(id)),
        percent: input.percent,
      };
    case 'EXTRA_EXPENSE':
      return {
        type: 'EXTRA_EXPENSE',
        id: operationId(randomUUID()),
        name: input.name,
        amount: kopeks(BigInt(input.amount)),
        date: toDateOnly(input.date),
        accountId: input.accountId ? accountId(input.accountId) : null,
      };
    default:
      return assertNever(input);
  }
}

function templateChanges(changes: readonly CoreTemplateChange[]): ScenarioChange[] {
  return changes.map((change) => {
    if (change.type === 'ADD') {
      return {
        type: 'ADD',
        id: change.id,
        kind: change.kind,
        name: change.name,
        amount: change.amount.toString(),
        date: change.date,
        accountId: change.accountId,
      };
    }
    if (change.type === 'EDIT') {
      const result: Extract<ScenarioChange, { type: 'EDIT' }> = {
        type: 'EDIT',
        operationId: change.operationId,
      };
      if (change.amount !== undefined) result.amount = change.amount.toString();
      if (change.date !== undefined) result.date = change.date;
      return result;
    }
    return { type: 'CANCEL', operationId: change.operationId };
  });
}

function templateAffected(items: readonly CoreTemplateAffected[]): ScenarioTemplateAffected[] {
  return items.map((item) => ({
    ...item,
    amountBefore: item.amountBefore.toString(),
    amountAfter: item.amountAfter.toString(),
  }));
}

function presentAnalysis(analysis: ScenarioGapAnalysis): ScenarioAnalysis {
  return {
    gap: analysis.gap
      ? {
          ...analysis.gap,
          shortfall: analysis.gap.shortfall.toString(),
          baseShortfall: analysis.gap.baseShortfall.toString(),
        }
      : null,
    minBalance: analysis.minBalance.toString(),
    minDate: analysis.minDate,
    recovery:
      analysis.recovery === null
        ? null
        : analysis.recovery.status === 'RECOVERED'
          ? {
              status: 'RECOVERED',
              date: analysis.recovery.date,
              balance: analysis.recovery.balance.toString(),
            }
          : { status: 'BEYOND_HORIZON' },
  };
}

function buildScenarioComparison(input: {
  accounts: LedgerAccount[];
  baseOperations: ScenarioBaseOperation[];
  envelopes: readonly Envelope[];
  stored: readonly ScenarioChange[];
  today: DateOnly;
  horizon: number;
  names: Readonly<Record<string, string>>;
}): ScenarioComparison {
  const { accounts, baseOperations, envelopes, stored, today, horizon, names } = input;
  const overlays = overlaysFrom(stored);
  const scenarioOperations = applyScenario(baseOperations, overlays, today);

  const baseDays = project(accounts, baseOperations, today, HORIZON_MONTHS, today, 'free', envelopes);
  const scenarioDays = project(accounts, scenarioOperations, today, HORIZON_MONTHS, today, 'free', envelopes);
  const baseByDate = new Map(baseDays.map((day) => [day.date, day]));
  const scenarioByDate = new Map(scenarioDays.map((day) => [day.date, day]));
  const monthEnds: DateOnly[] = baseDays.filter((day) => isMonthEnd(day.date)).map((day) => toDateOnly(day.date));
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
  const baseOpsById = new Map(baseOperations.map((operation) => [String(operation.id), operation]));
  const info = new Map<string, { type: 'ADD' | 'EDIT' | 'CANCEL'; name: string }>();
  for (const change of stored) {
    if (change.type === 'ADD') {
      info.set(change.id, { type: 'ADD', name: change.name });
    } else {
      const operation = baseOpsById.get(change.operationId);
      if (!operation) continue;
      info.set(operation.group ?? operation.id, {
        type: change.type,
        name: change.type === 'EDIT' ? (change.name ?? operation.name ?? '') : (operation.name ?? ''),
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

  const analysis = analyzeScenarioGap(baseDays, scenarioDays, today, through, names);
  return {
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
    analysis: presentAnalysis(analysis),
  };
}

@Controller('api/portfolios/:portfolioId/scenarios')
@UseGuards(AuthGuard)
export class ScenariosController {
  constructor(private readonly db: Database) {}

  @Get()
  @PortfolioRead()
  async list(@Portfolio() ctx: ReadPortfolioRequest): Promise<PlanScenario[]> {
    const rows = await this.db.planScenario.findMany({
      where: { portfolioId: ctx.portfolioId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: scenarioSelect,
    });
    return rows.map(present);
  }

  @Post()
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: ScenarioSaveInput): Promise<PlanScenario> {
    const { tx, portfolioId, userId } = ctx;
    const data = await validateScenario(tx, portfolioId, body);
    const row = await tx.planScenario.create({
      data: {
        portfolioId,
        authorId: userId,
        name: data.name,
        changes: ScenarioStore.encodeChanges(data.changes),
      },
      select: scenarioSelect,
    });
    ctx.declareAudit({ category: 'portfolio', action: 'scenario.create', entityId: row.id });
    return present(row);
  }

  @Post(':id')
  @PortfolioWrite()
  async save(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ScenarioSaveInput,
  ): Promise<PlanScenario> {
    const { tx, portfolioId } = ctx;
    const existing = await tx.planScenario.findFirst({ where: { id, portfolioId }, select: { id: true } });
    if (!existing) throw new NotFoundException();
    const data = await validateScenario(tx, portfolioId, body);
    const row = await tx.planScenario.update({
      where: { id },
      data: { name: data.name, changes: ScenarioStore.encodeChanges(data.changes) },
      select: scenarioSelect,
    });
    ctx.declareAudit({ category: 'portfolio', action: 'scenario.update', entityId: id });
    return present(row);
  }

  @Post(':id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const result = await ctx.tx.planScenario.deleteMany({ where: { id, portfolioId: ctx.portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'portfolio', action: 'scenario.remove', entityId: id });
  }

  @Post('template/preview')
  @HttpCode(200)
  @ReadsPlan()
  @PortfolioPreview()
  async previewTemplate(
    @Portfolio() ctx: WritePortfolioRequest,
    @Body() body: ScenarioTemplatePreviewInput,
  ): Promise<ScenarioTemplatePreview> {
    const today = dateOnly(body.today);
    const horizon = body.horizon === undefined ? 12 : Number(body.horizon);
    if (![12, 24, 36].includes(horizon)) throw new BadRequestException();
    const { accounts, baseOperations, envelopes } = await loadScenarioData(ctx.tx, ctx.portfolioId);
    const result = buildScenarioTemplate(baseOperations, templateInput(body.template), today);
    if (!result.ok) return { status: result.problem };
    const stored = templateChanges(result.changes);
    const comparison = buildScenarioComparison({
      accounts,
      baseOperations,
      envelopes,
      stored,
      today,
      horizon,
      names: scenarioNames(baseOperations, stored),
    });
    return {
      status: 'READY',
      changes: stored,
      affected: templateAffected(result.affected),
      comparison,
    };
  }

  @Get(':id/compare')
  @ReadsPlan()
  @PortfolioRead()
  async compare(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('today') rawToday: string,
    @Query('horizon') rawHorizon?: string,
  ): Promise<ScenarioCompare> {
    const { portfolioId } = ctx;
    const today = dateOnly(rawToday);
    const horizon = rawHorizon === undefined ? 12 : Number(rawHorizon);
    if (![12, 24, 36].includes(horizon)) throw new BadRequestException();
    return this.db.$transaction(
      async (tx) => {
        const scenario = await tx.planScenario.findFirst({
          where: { id, portfolioId },
          select: scenarioSelect,
        });
        if (!scenario) throw new NotFoundException();
        const { accounts, baseOperations, envelopes } = await loadScenarioData(tx, portfolioId);
        const stored = ScenarioStore.decodeChanges(scenario.changes);
        const comparison = buildScenarioComparison({
          accounts,
          baseOperations,
          envelopes,
          stored,
          today,
          horizon,
          names: scenarioNames(baseOperations, stored),
        });
        return { scenario: present(scenario), ...comparison };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
