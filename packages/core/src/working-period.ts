import { parseDateOnly, toDateOnly, type DateOnly } from './domain.js';

export type WorkingPeriodDraft = { mode: 'dates' | 'months'; from: string; to: string };

const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

export const MAX_WORKING_MONTHS = 36;

export function monthSpan(from: string, to: string) {
  return Math.abs(monthIndex(to) - monthIndex(from)) + 1;
}

function dateOnly(text: string) {
  try {
    return parseDateOnly(text);
  } catch {
    return null;
  }
}

function monthEnd(date: DateOnly) {
  const end = new Date(date);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return toDateOnly(end.toISOString().slice(0, 10));
}

export function normalizeDraft({ mode, from, to }: WorkingPeriodDraft) {
  const a = dateOnly(from);
  const b = dateOnly(to);
  if (!a || !b) return { ok: false, error: 'invalidDate' } as const;
  const [first, last] = a <= b ? [a, b] : [b, a];
  const months = monthSpan(first, last);
  if (months > MAX_WORKING_MONTHS) return { ok: false, error: 'tooLong' } as const;
  const forecast = { start: toDateOnly(first.slice(0, 7) + '-01'), months };
  const range = mode === 'months' ? { from: forecast.start, to: monthEnd(last) } : { from: first, to: last };
  return { ok: true, value: { mode, ...range, forecast } } as const;
}

export function validateAnalytics(input: { from: string; to: string; today: string }) {
  const from = dateOnly(input.from);
  const to = dateOnly(input.to);
  const today = dateOnly(input.today);
  if (!from || !to || !today) return { ok: false, error: 'invalidDate' } as const;
  if (from > to) return { ok: false, error: 'reversed' } as const;
  if (monthSpan(from, to) > MAX_WORKING_MONTHS) return { ok: false, error: 'tooLong' } as const;
  if (to > '9998-12-31' || today > '9996-12-31') return { ok: false, error: 'outOfBounds' } as const;
  return { ok: true, value: { from, to, today } } as const;
}

export function validateForecast(input: { start: string; months: number; today: string }) {
  const start = dateOnly(input.start);
  const today = dateOnly(input.today);
  const { months } = input;
  if (!start || !today) return { ok: false, error: 'invalidDate' } as const;
  if (!start.endsWith('-01')) return { ok: false, error: 'notMonthStart' } as const;
  if (start > '9996-12-01') return { ok: false, error: 'outOfBounds' } as const;
  if (!Number.isInteger(months) || months < 1 || months > MAX_WORKING_MONTHS)
    return { ok: false, error: 'invalidMonths' } as const;
  return { ok: true, value: { start, months, today } } as const;
}
