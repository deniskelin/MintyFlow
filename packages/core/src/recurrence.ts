import { toDateOnly, type DateOnly } from './domain.js';

export type Schedule = {
  shifts?: { from: string; days: number }[];
  start: DateOnly;
  unit: 'DAY' | 'WEEK' | 'MONTH' | 'NTH' | 'END' | 'YEAR' | 'DATES';
  interval: number;
  weekdays: number[];
  days: number[];
  ordinal: number;
  weekday: number;
  offset: number;
  months: number[];
  dates: DateOnly[];
  count?: number;
  until?: DateOnly;
  missing: 'SKIP' | 'LAST' | 'CARRY';
  weekend: 'KEEP' | 'NEXT' | 'PREVIOUS' | 'NEAREST';
  calendar: 'WEEK' | 'RU';
};
export type Calendar = Record<string, { off: DateOnly[]; working: DateOnly[] }>;
export type Pause = { from: DateOnly; until?: DateOnly };
export type Occurrence = { slot: string; scheduled: DateOnly; date: DateOnly; provisional: boolean };
const day = 86400000;
const iso = (time: number): DateOnly => toDateOnly(new Date(time).toISOString().slice(0, 10));
const weekday = (time: number) => new Date(time).getUTCDay() || 7;
const pad = (n: number) => String(n).padStart(2, '0');
export function scheduledDate(scheduled: DateOnly, slot: string, rule: Schedule, calendar: Calendar) {
  const result = workingDate(scheduled, rule, calendar);
  const offset = (rule.shifts ?? []).reduce((total, s) => (s.from <= slot ? total + s.days : total), 0);
  return { ...result, date: iso(Date.parse(result.date) + offset * day) };
}
export function workingDate(
  scheduled: DateOnly,
  rule: Pick<Schedule, 'calendar' | 'weekend'>,
  calendar: Calendar = {},
) {
  let provisional = false;
  function working(time: number) {
    const date = iso(time);
    if (rule.calendar === 'RU') {
      const year = calendar[date.slice(0, 4)];
      if (!year) provisional = true;
      else if (year.working.includes(date)) return true;
      else if (year.off.includes(date)) return false;
    }
    return weekday(time) <= 5;
  }
  const start = Date.parse(scheduled);
  if (rule.weekend === 'KEEP' || working(start)) return { date: scheduled, provisional };
  for (let gap = day; gap <= day * 31; gap += day) {
    if (rule.weekend !== 'NEXT' && working(start - gap)) return { date: iso(start - gap), provisional };
    if (rule.weekend !== 'PREVIOUS' && working(start + gap)) return { date: iso(start + gap), provisional };
  }
  throw new RangeError('calendar');
}

// Ключ определяется исходным правилом. Переносы не изменяют ни ключ, ни базу следующего интервала.
export function occurrences(
  rule: Schedule,
  through: DateOnly,
  calendar: Calendar = {},
  pauses: Pause[] = [],
  preserve: ReadonlySet<string> = new Set(),
) {
  const start = Date.parse(rule.start);
  const stop = Date.parse(rule.until && rule.until < through ? rule.until : through);
  const result: Occurrence[] = [];
  const full = () => rule.count !== undefined && result.length >= rule.count;
  function emit(time: number, slot = String(iso(time))) {
    const scheduled = iso(time);
    if (time < start || time > stop || full()) return;
    if (!preserve.has(slot) && pauses.some((p) => p.from <= scheduled && (!p.until || scheduled <= p.until)))
      return;
    result.push({ slot, scheduled, ...scheduledDate(scheduled, slot, rule, calendar) });
  }
  if (rule.unit === 'DATES') {
    for (const date of rule.dates) emit(Date.parse(date));
  } else if (rule.unit === 'DAY' || rule.unit === 'WEEK') {
    const weekly = rule.unit === 'WEEK';
    const first = weekly ? start - (weekday(start) - 1) * day : start;
    const offsets = weekly ? rule.weekdays.map((d) => d - 1) : [0];
    for (let base = first; base <= stop && !full(); base += day * rule.interval * (weekly ? 7 : 1)) {
      for (const n of offsets) emit(base + n * day);
    }
  } else {
    const first = new Date(rule.start + 'T00:00:00Z');

    first.setUTCDate(1);
    const yearly = rule.unit === 'YEAR';
    for (
      ;
      first.getTime() <= stop && !full();
      first.setUTCMonth(first.getUTCMonth() + rule.interval * (yearly ? 12 : 1))
    ) {
      const m = first.getUTCMonth();
      if (!yearly && rule.months?.length && !rule.months.includes(m + 1)) continue;
      const base = first.getTime();
      const next = new Date(base);
      next.setUTCMonth(m + 1);
      const last = (next.getTime() - base) / day;
      if (rule.unit === 'END') {
        emit(base + (last - rule.offset - 1) * day);
      } else if (rule.unit === 'NTH') {
        const nth = 1 + ((rule.weekday - weekday(base) + 7) % 7) + (rule.ordinal - 1) * 7;
        const final = last - ((weekday(next.getTime() - day) - rule.weekday + 7) % 7);
        if (rule.ordinal === -1 || nth <= last || rule.missing === 'LAST')
          emit(base + ((rule.ordinal === -1 || nth > last ? final : nth) - 1) * day);
      } else {
        for (const n of rule.days) {
          if (n > last && rule.missing === 'SKIP') continue;
          const actual = rule.missing === 'LAST' ? Math.min(n, last) : n;
          emit(base + (actual - 1) * day, iso(base).slice(0, 8) + pad(n));
        }
      }
    }
  }
  return result;
}
