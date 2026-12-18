export type PeriodMode = 'months' | 'dates';
export type PeriodRange = { mode: PeriodMode; from: string; to: string };
export type PeriodDraft = { mode: PeriodMode; from: string; to: string };

export const MAX_MONTHS = 36;

const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });
const monthShort = new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' });

export const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const isMonth = (value: string) => /^\d{4}-\d{2}$/.test(value);

export function monthStart(date: string) {
  return date.slice(0, 7) + '-01';
}

export function monthEnd(date: string) {
  const [year = 0, month = 0] = date.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export function addMonths(date: string, count: number) {
  const [year = 0, month = 0] = date.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + count, 1)).toISOString().slice(0, 10);
}

export function addDays(date: string, count: number) {
  return new Date(Date.parse(date + 'T12:00:00Z') + count * 86400000).toISOString().slice(0, 10);
}

export function monthIndex(date: string) {
  const [year = 0, month = 0] = date.slice(0, 7).split('-').map(Number);
  return year * 12 + month - 1;
}

export function monthSpan(from: string, to: string) {
  const a = monthIndex(from);
  const b = monthIndex(to);
  return Math.abs(b - a) + 1;
}

export function singleMonth(date: string): PeriodRange {
  return { mode: 'months', from: monthStart(date), to: monthEnd(date) };
}

export function monthsRange(date: string, months: number): PeriodRange {
  return { mode: 'months', from: monthStart(date), to: monthEnd(addMonths(date, months - 1)) };
}

export function canonicalRange(mode: PeriodMode, from: string, to: string): PeriodRange {
  const [a, b] = from <= to ? [from, to] : [to, from];
  return mode === 'months' ? { mode, from: monthStart(a), to: monthEnd(b) } : { mode, from: a, to: b };
}

export function isFullMonths(from: string, to: string) {
  return isIsoDate(from) && isIsoDate(to) && from === monthStart(from) && to === monthEnd(to);
}

export function withinLimit(from: string, to: string, maxMonths = MAX_MONTHS) {
  return isIsoDate(from) && isIsoDate(to) && from <= to && monthSpan(from, to) <= maxMonths;
}

export function clampHorizon(months: number) {
  const n = Math.trunc(Number(months));
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_MONTHS, Math.max(1, n));
}

export function readPeriod(raw: unknown): PeriodRange | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<PeriodRange>;
  if (value.mode !== 'months' && value.mode !== 'dates') return null;
  if (typeof value.from !== 'string' || typeof value.to !== 'string') return null;
  if (!isIsoDate(value.from) || !isIsoDate(value.to)) return null;
  if (!withinLimit(value.from, value.to)) return null;
  if (value.mode === 'months' && !isFullMonths(value.from, value.to)) return null;
  return { mode: value.mode, from: value.from, to: value.to };
}

export function formatMonth(date: string, short = false) {
  const name = (short ? monthShort : monthName)
    .format(new Date(date.slice(0, 7) + '-01T12:00:00Z'))
    .replace('.', '');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function formatMonthTitle(date: string) {
  return formatMonth(date) + ' ' + date.slice(0, 4);
}

export function formatDmy(date: string) {
  return date.split('-').reverse().join('.');
}

export function formatMonthSentence(date: string) {
  return formatMonth(date).toLowerCase() + ' ' + date.slice(0, 4);
}

export function formatPeriod(value: PeriodRange) {
  if (value.mode === 'months') {
    const from = value.from;
    const to = value.to;
    const fromMonth = from.slice(0, 7);
    const toMonth = to.slice(0, 7);
    if (fromMonth === toMonth) return formatMonthTitle(from);
    if (from.slice(0, 4) === to.slice(0, 4)) return `${formatMonth(from)} — ${formatMonthSentence(to)}`;
    return `${formatMonthTitle(from)} — ${formatMonthTitle(to)}`;
  }
  if (value.from === value.to) return formatDmy(value.from);
  return `${formatDmy(value.from)} — ${formatDmy(value.to)}`;
}

export function formatDayLong(date: string) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export type PresetKey = 'currentMonth' | 'previousMonth' | 'last30' | 'currentYear' | 'previousYear';

export function presetRange(key: PresetKey, todayDate: string): PeriodRange {
  if (key === 'currentMonth') return singleMonth(todayDate);
  if (key === 'previousMonth') {
    const prev = addMonths(todayDate, -1);
    return singleMonth(prev);
  }
  if (key === 'last30') {
    return { mode: 'dates', from: addDays(todayDate, -29), to: todayDate };
  }
  const year = key === 'currentYear' ? todayDate.slice(0, 4) : String(Number(todayDate.slice(0, 4)) - 1);
  return { mode: 'months', from: `${year}-01-01`, to: `${year}-12-31` };
}

export function yearRange(year: number): PeriodRange {
  return { mode: 'months', from: `${year}-01-01`, to: `${year}-12-31` };
}

export function daysInMonth(month: string) {
  const [year = 0, m = 0] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

export function firstWeekday(month: string) {
  const [year = 0, m = 0] = month.split('-').map(Number);
  return (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7;
}
