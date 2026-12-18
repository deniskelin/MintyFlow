import { BadRequestException } from '@nestjs/common';
import type { Schedule } from '@mintyflow/core';
import { dateOnly } from './accounts.js';
import { toDateOnly, type DateOnly } from '@mintyflow/core';
import { field } from './access.js';

export function today(): DateOnly {
  return toDateOnly(process.env.TEST_PLANNING_DATE ?? new Date().toISOString().slice(0, 10));
}
export function horizon(start: DateOnly = today(), months = 36): DateOnly {
  const date = new Date(start);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  return toDateOnly(date.toISOString().slice(0, 10));
}
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new BadRequestException();
  return value as T;
}
function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new BadRequestException();
  return value;
}
function numbers(value: unknown, max: number) {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new BadRequestException();
  return [...new Set(value.map((v) => integer(v, 1, max)))].sort((a, b) => a - b);
}
export function scheduleOf(data: unknown): Schedule {
  if (!data || typeof data !== 'object') throw new BadRequestException();
  const v = data as Record<string, unknown>;
  const start = dateOnly(field(v, 'start'));
  if (start <= horizon(today(), -37) || start > '9900-12-31') throw new BadRequestException();
  const unit = choice(v.unit, ['DAY', 'WEEK', 'MONTH', 'YEAR', 'NTH', 'END', 'DATES'] as const);
  const dates: DateOnly[] = [];
  if (unit === 'DATES') {
    if (!Array.isArray(v.dates) || !v.dates.length || v.dates.length > 1000) throw new BadRequestException();
    for (const d of v.dates) {
      if (typeof d !== 'string') throw new BadRequestException();
      const date = dateOnly(d);
      if (date < start || date > '9900-12-31') throw new BadRequestException();
      if (!dates.includes(date)) dates.push(date);
    }
    dates.sort();
  }
  const until = v.until ? dateOnly(field(v, 'until')) : undefined;
  if (until && (until < start || v.count !== undefined)) throw new BadRequestException();
  return {
    unit,
    start,
    dates,
    interval: integer(v.interval ?? 1, 1, 365),
    days: numbers(v.days ?? [Number(start.slice(-2))], 31),
    weekdays: numbers(v.weekdays ?? [new Date(start).getUTCDay() || 7], 7),
    months: v.months === undefined ? [] : numbers(v.months, 12),
    ordinal: v.ordinal === -1 ? -1 : integer(v.ordinal ?? 1, 1, 5),
    weekday: integer(v.weekday ?? 1, 1, 7),
    offset: integer(v.offset ?? 0, 0, 27),
    ...(until ? { until } : {}),
    ...(v.count === undefined ? {} : { count: integer(v.count, 1, 100000) }),
    missing: choice(
      v.missing ?? (unit === 'NTH' ? 'SKIP' : 'LAST'),
      unit === 'NTH' ? (['LAST', 'SKIP'] as const) : (['LAST', 'SKIP', 'CARRY'] as const),
    ),
    weekend: choice(v.weekend ?? 'KEEP', ['KEEP', 'PREVIOUS', 'NEXT', 'NEAREST'] as const),
    calendar: choice(v.calendar ?? 'WEEK', ['WEEK', 'RU'] as const),
  };
}
