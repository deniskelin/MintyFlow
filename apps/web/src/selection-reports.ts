import {
  analyticsReport,
  forecastReport,
  spendingRoomView,
  validateAnalytics,
  validateForecast,
  type ReadEnvelope,
  type ReadOperation,
  type ReadType,
} from '@mintyflow/core';
import type { AnalyticsReport, ProjectionDay, SpendingResult } from '@mintyflow/contracts';
import { ru } from './ru';

export interface ReportEnvelope {
  readonly deadline?: string | null | undefined;
  readonly rollover?: 'RETURN' | 'CARRY' | 'CAP' | undefined;
  readonly cap?: string | null | undefined;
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
    deadline: envelope.deadline,
    rollover: envelope.rollover,
    cap: envelope.cap,
    categoryId: envelope.categoryId,
    ...monthRange(envelope.month),
    amount: envelope.amount,
  }));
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
