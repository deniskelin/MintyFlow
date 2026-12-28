import { MAX_WORKING_MONTHS, monthSpan, normalizeDraft, type WorkingPeriodDraft } from '@mintyflow/core';

export type PeriodMode = WorkingPeriodDraft['mode'];
export type PeriodRange = WorkingPeriodDraft;
export type PeriodDraft = WorkingPeriodDraft;

export { MAX_WORKING_MONTHS as MAX_MONTHS, monthSpan };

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

export function resolvePeriod(draft: PeriodDraft, maxMonths?: number): PeriodRange | null {
  if (maxMonths === MAX_WORKING_MONTHS) {
    const result = normalizeDraft(draft);
    if (!result.ok) return null;
    const { mode, from, to } = result.value;
    return { mode, from, to };
  }
  const { mode, from, to } = draft;
  if (!isIsoDate(from) || !isIsoDate(to)) return null;
  if (maxMonths !== undefined && monthSpan(from, to) > maxMonths) return null;
  return canonicalRange(mode, from, to);
}

export function clampHorizon(months: number) {
  const n = Math.trunc(Number(months));
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_WORKING_MONTHS, Math.max(1, n));
}

export function readPeriod(raw: unknown): PeriodRange | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<PeriodRange>;
  if (value.mode !== 'months' && value.mode !== 'dates') return null;
  if (typeof value.from !== 'string' || typeof value.to !== 'string') return null;
  const range = resolvePeriod({ mode: value.mode, from: value.from, to: value.to }, MAX_WORKING_MONTHS);
  return range && range.from === value.from && range.to === value.to ? range : null;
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

function validIso(year: number, month: number, day: number) {
  if (year < 1900 || year > 2999 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateToken(token: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    const [year, month, day] = token.split('-').map(Number);
    return validIso(year!, month!, day!);
  }
  const match = /^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/.exec(token);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  return validIso(year, month, day);
}

// Пользователь может вставить одну дату или диапазон в формате ДД.ММ.ГГГГ / ГГГГ-ММ-ДД.
export function parsePeriodText(raw: string): PeriodRange | null {
  const input = raw.trim();
  if (!input) return null;
  const tokens = input.match(/\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}/g);
  if (!tokens || tokens.length < 1 || tokens.length > 2) return null;
  const rest = input
    .replace(/\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}/g, ' ')
    .replace(/[\s—–\-.,;]+/g, '')
    .replace(/по/gi, '');
  if (rest) return null;
  const dates = tokens.map(parseDateToken);
  if (dates.some((date) => !date)) return null;
  return canonicalRange('dates', dates[0]!, dates[dates.length - 1]!);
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
