import {
  analyticsReport,
  forecastReport,
  portfolioScope,
  spendingRoomView,
  validateAnalytics,
  validateForecast,
  type ReadEnvelope,
  type ReadOperation,
  type ReadType,
} from '@mintyflow/core';
import type {
  AnalyticsReport,
  Portfolio,
  ProjectionDay,
  SpendingResult,
  WorkspaceData,
} from '@mintyflow/contracts';
import { ru } from './ru';

export interface ReportEnvelope {
  readonly id: string;
  readonly categoryId: string;
  readonly month: string;
  readonly amount: string;
}

export interface ReportPortfolioSource {
  readonly id: string;
  readonly archived: boolean;
  readonly minimum: string | bigint;
  readonly types: readonly ReadType[];
  readonly operations: readonly ReadOperation[];
  readonly envelopes: readonly ReportEnvelope[];
}

export interface ForecastSelectionInput {
  readonly metric: string;
  readonly months?: number | undefined;
  readonly start: string;
  readonly today: string;
}

export interface AnalyticsSelectionInput {
  readonly from: string;
  readonly to: string;
  readonly today: string;
}

export interface SpendingSelectionInput {
  readonly today: string;
  readonly through: string;
}

function monthRange(month: string) {
  const [year = 0, value = 0] = month.split('-').map(Number);
  return {
    from: `${year.toString().padStart(4, '0')}-${value.toString().padStart(2, '0')}-01`,
    to: new Date(Date.UTC(year, value, 0)).toISOString().slice(0, 10),
  };
}

export function reportEnvelopes(envelopes: readonly ReportEnvelope[]): ReadEnvelope[] {
  return envelopes.map((envelope) => ({
    id: envelope.id,
    categoryId: envelope.categoryId,
    ...monthRange(envelope.month),
    amount: envelope.amount,
  }));
}

function absolute(value: string | bigint): bigint {
  const amount = typeof value === 'bigint' ? value : BigInt(value);
  return amount < 0n ? -amount : amount;
}

function syntheticOperationId(id: string, index: number) {
  return `${id}:${index}`;
}

function presentedRowsToOperations(portfolio: Portfolio): ReadOperation[] {
  const operations: ReadOperation[] = [];
  const simple = new Map<string, Portfolio['rows'][number][]>();
  for (const row of portfolio.rows) {
    if (row.group) {
      const parts = row.parts.length
        ? row.parts
        : [
            {
              kind: row.kind,
              accountId: row.accountId,
              portfolioId: row.portfolioId,
              delta: row.delta,
            },
          ];
      let primary = parts.findIndex((part) => part.kind === row.kind && part.accountId === row.accountId);
      if (primary < 0) primary = parts.findIndex((part) => part.kind === row.kind);
      if (primary < 0) primary = 0;
      parts.forEach((part, index) => {
        const amount = absolute(part.delta);
        const main = index === primary;
        const operation: ReadOperation = {
          id: main ? row.id : syntheticOperationId(row.id, index),
          portfolioId: portfolio.id,
          kind: part.kind,
          name: main ? row.name : '',
          comment: main ? row.comment : '',
          categoryId: main ? row.categoryId : null,
          accountId: part.accountId,
          planned: row.planned,
          due: row.date,
          amount: String(amount),
          position: row.position,
          closed: false,
          cancelled: row.cancelled,
          group: row.group,
          transfer: row.transfer,
          detached: row.detached,
          sourceId: main ? row.sourceId : null,
          seriesId: main ? row.seriesId : null,
          slot: main ? row.slot : null,
          scheduled: main ? row.scheduled : null,
          provisional: row.provisional,
          exception: row.exception,
          tags: main ? row.tags : [],
          splits: main
            ? row.splits.map((split) => ({ categoryId: split.categoryId ?? '', amount: split.amount }))
            : [],
        };
        if (row.actual) {
          operation.payments = [
            {
              accountId: part.accountId,
              date: row.date,
              amount: String(amount),
              batch: row.batch,
            },
          ];
        }
        operations.push(operation);
      });
      continue;
    }
    const list = simple.get(row.id);
    if (list) list.push(row);
    else simple.set(row.id, [row]);
  }

  for (const [id, rows] of simple) {
    const actualRows = rows.filter((row) => row.actual);
    const plannedRows = rows.filter((row) => !row.actual);
    const representative = plannedRows[0] ?? actualRows[0] ?? rows[0];
    if (!representative) continue;
    const payments = actualRows.flatMap((row) => {
      const parts = row.parts.length
        ? row.parts
        : [
            {
              kind: row.kind,
              accountId: row.accountId,
              portfolioId: row.portfolioId,
              delta: row.delta,
            },
          ];
      return parts.map((part) => ({
        accountId: part.accountId,
        date: row.date,
        amount: String(absolute(part.delta)),
        batch: row.batch,
      }));
    });
    const paid = payments.reduce((sum, payment) => sum + BigInt(payment.amount), 0n);
    const outstanding = plannedRows.length ? BigInt(plannedRows[0]!.outstanding) : 0n;
    const due = plannedRows[0]?.date ?? representative.date;
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind: representative.kind,
      name: representative.name,
      comment: representative.comment,
      categoryId: representative.categoryId,
      accountId: plannedRows[0]?.accountId ?? representative.accountId,
      planned: representative.planned,
      due,
      amount: String(paid + outstanding),
      position: representative.position,
      closed: false,
      cancelled: representative.cancelled,
      group: null,
      transfer: representative.transfer,
      detached: representative.detached,
      sourceId: representative.sourceId,
      seriesId: representative.seriesId,
      slot: representative.slot,
      scheduled: representative.scheduled,
      provisional: representative.provisional,
      exception: representative.exception,
      tags: representative.tags,
      splits: representative.splits.map((split) => ({
        categoryId: split.categoryId ?? '',
        amount: split.amount,
      })),
      ...(payments.length ? { payments } : {}),
    });
  }
  return operations.sort((left, right) => {
    const byDue = left.due.localeCompare(right.due);
    if (byDue) return byDue;
    const leftPosition = BigInt(left.position);
    const rightPosition = BigInt(right.position);
    if (leftPosition !== rightPosition) return leftPosition < rightPosition ? -1 : 1;
    return left.id.localeCompare(right.id);
  });
}

function openingBalances(portfolio: Portfolio, asOf: string): Map<string, bigint> {
  const balances = new Map(portfolio.accounts.map((account) => [account.id, BigInt(account.balance)]));
  for (const row of portfolio.rows) {
    if (!row.actual || row.date > asOf) continue;
    for (const part of row.parts) {
      if (!part.accountId) continue;
      const current = balances.get(part.accountId);
      if (current === undefined) continue;
      balances.set(part.accountId, current - BigInt(part.delta));
    }
  }
  return balances;
}

export function presentedReportSource(portfolio: Portfolio, asOf: string): ReportPortfolioSource {
  const balances = openingBalances(portfolio, asOf);
  const types: ReadType[] = portfolio.types.map((type) => ({
    id: type.id,
    name: type.name,
    base: type.base,
    color: type.color,
    icon: type.icon,
    rules: [
      {
        since: '0001-01-01',
        free: type.flags.free,
        savings: type.flags.savings,
        net: type.flags.net,
      },
    ],
    accounts: portfolio.accounts
      .filter((account) => account.typeId === type.id)
      .map((account) => ({
        id: account.id,
        typeId: account.typeId,
        name: account.name,
        currency: account.currency,
        opening: account.opening,
        balance: String(balances.get(account.id) ?? 0n),
        limit: account.limit,
        overdueIncome: account.overdueIncome,
        overdueExpense: account.overdueExpense,
        forbidNegative: account.forbidNegative,
        archivedOn: account.archivedOn,
        rules: account.rule
          ? [
              {
                since: account.rule.since,
                free: account.rule.free,
                savings: account.rule.savings,
                net: account.rule.net,
                creditMode: account.rule.creditMode,
              },
            ]
          : [],
        credit: account.credit,
        statements: account.statements,
        creditRevision: account.creditRevision,
        createdAt: account.createdAt,
      })),
  }));
  return {
    id: portfolio.id,
    archived: portfolio.archived,
    minimum: portfolio.minimum,
    types,
    operations: presentedRowsToOperations(portfolio),
    envelopes: portfolio.envelopes,
  };
}

export function presentedReportSources(portfolios: readonly Portfolio[], asOf: string): ReportPortfolioSource[] {
  return portfolios.map((portfolio) => presentedReportSource(portfolio, asOf));
}

export interface OfflineReportPortfolio {
  readonly id: string;
  readonly archived: boolean;
  readonly minimum: string;
  readonly types: readonly ReadType[];
  readonly operations: readonly ReadOperation[];
  readonly envelopes: readonly ReportEnvelope[];
}

export function offlineReportSource(portfolio: OfflineReportPortfolio): ReportPortfolioSource {
  return {
    id: portfolio.id,
    archived: portfolio.archived,
    minimum: portfolio.minimum,
    types: portfolio.types,
    operations: portfolio.operations,
    envelopes: portfolio.envelopes,
  };
}

export function selectedActivePortfolios<T extends { readonly id: string; readonly archived: boolean }>(
  portfolios: readonly T[],
  explicitIds: readonly string[] | undefined,
): T[] {
  if (explicitIds === undefined) {
    return portfolioScope(portfolios, { source: 'saved', ids: [] }).selected;
  }
  const ids = [...new Set(explicitIds.map((id) => id.toLowerCase()))].sort();
  return portfolioScope(portfolios, { source: 'resolved', ids, allSelected: false }).selected;
}

function selectEnvelopeSources(sources: readonly ReportPortfolioSource[]): ReportEnvelope[] {
  return sources.flatMap((source) => [...source.envelopes]);
}

export function forecastSelection(
  sources: readonly ReportPortfolioSource[],
  input: ForecastSelectionInput,
): ProjectionDay[] {
  const period = validateForecast({ ...input, months: input.months ?? 12 });
  if (!period.ok) throw new Error(ru.badData);
  const accounts = sources.flatMap((source) =>
    source.types.flatMap((type) => type.accounts.map((account) => account.id)),
  );
  const metric = input.metric ?? '';
  if (metric && !['free', 'available', 'savings', 'net', 'debt'].includes(metric) && !accounts.includes(metric)) {
    throw new Error(ru.denied);
  }
  const result = forecastReport(
    sources.flatMap((source) => [...source.types]),
    sources.flatMap((source) => [...source.operations]),
    period.value.start,
    period.value.months,
    period.value.today,
    metric,
    reportEnvelopes(selectEnvelopeSources(sources)),
  );
  return result as ProjectionDay[];
}

export function analyticsSelection(
  sources: readonly ReportPortfolioSource[],
  input: AnalyticsSelectionInput,
): AnalyticsReport {
  const period = validateAnalytics(input);
  if (!period.ok) throw new Error(ru.badData);
  const result = analyticsReport(
    sources.map((source) => ({ types: source.types, operations: source.operations })),
    period.value.from,
    period.value.to,
    period.value.today,
    reportEnvelopes(selectEnvelopeSources(sources)),
  );
  return result as AnalyticsReport;
}

export function spendingSelection(
  sources: readonly ReportPortfolioSource[],
  input: SpendingSelectionInput,
): SpendingResult {
  const today = input.today;
  const end = new Date(today);
  end.setUTCMonth(end.getUTCMonth() + 36, 1);
  if (input.through < today || Date.parse(input.through) >= end.getTime()) {
    throw new Error(ru.badData);
  }
  const minimum = sources.reduce((sum, source) => sum + BigInt(source.minimum), 0n);
  const result = spendingRoomView(
    sources.flatMap((source) => [...source.types]),
    sources.flatMap((source) => [...source.operations]),
    today,
    input.through,
    minimum,
    undefined,
    reportEnvelopes(selectEnvelopeSources(sources)),
  );
  return {
    own: result.own,
    low: result.low,
    lowDate: result.lowDate,
    minimum: result.minimum,
  };
}

export function portfoliosForecast(
  portfolios: readonly Portfolio[],
  asOf: string,
  input: ForecastSelectionInput,
): ProjectionDay[] {
  return forecastSelection(presentedReportSources(portfolios, asOf), input);
}

export function portfoliosAnalytics(
  portfolios: readonly Portfolio[],
  asOf: string,
  input: AnalyticsSelectionInput,
): AnalyticsReport {
  return analyticsSelection(presentedReportSources(portfolios, asOf), input);
}

export function portfoliosSpending(
  portfolios: readonly Portfolio[],
  asOf: string,
  input: SpendingSelectionInput,
): SpendingResult {
  return spendingSelection(presentedReportSources(portfolios, asOf), input);
}

export function selectionForecast(
  data: WorkspaceData,
  explicitIds: readonly string[] | undefined,
  asOf: string,
  input: ForecastSelectionInput,
): ProjectionDay[] {
  const portfolios = selectedActivePortfolios(data.portfolios, explicitIds);
  return portfoliosForecast(portfolios, asOf, input);
}

export function selectionAnalytics(
  data: WorkspaceData,
  explicitIds: readonly string[] | undefined,
  asOf: string,
  input: AnalyticsSelectionInput,
): AnalyticsReport {
  const portfolios = selectedActivePortfolios(data.portfolios, explicitIds);
  return portfoliosAnalytics(portfolios, asOf, input);
}

export function selectionSpending(
  data: WorkspaceData,
  explicitIds: readonly string[] | undefined,
  asOf: string,
  input: SpendingSelectionInput,
): SpendingResult {
  const portfolios = selectedActivePortfolios(data.portfolios, explicitIds);
  return portfoliosSpending(portfolios, asOf, input);
}
