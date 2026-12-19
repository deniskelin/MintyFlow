import { BadRequestException } from '@nestjs/common';
import type { ScheduleInput } from '@mintyflow/contracts';
import { toDateOnly, type DateOnly, type Schedule } from '@mintyflow/core';

export function today(): DateOnly {
  return toDateOnly(process.env.TEST_PLANNING_DATE ?? new Date().toISOString().slice(0, 10));
}
export function horizon(start: DateOnly = today(), months = 36): DateOnly {
  const date = new Date(start);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  return toDateOnly(date.toISOString().slice(0, 10));
}
function unique(values: number[]) {
  return [...new Set(values)].sort((a, b) => a - b);
}
export function scheduleOf(v: ScheduleInput): Schedule {
  const start = toDateOnly(v.start);
  if (start <= horizon(today(), -37)) throw new BadRequestException();
  const unit = v.unit;
  const dates: DateOnly[] = [];
  if (unit === 'DATES') {
    for (const d of v.dates ?? []) {
      const date = toDateOnly(d);
      if (!dates.includes(date)) dates.push(date);
    }
    dates.sort();
  }
  const until = v.until ? toDateOnly(v.until) : undefined;
  return {
    unit,
    start,
    dates,
    interval: v.interval ?? 1,
    days: unique(v.days ?? [Number(start.slice(-2))]),
    weekdays: unique(v.weekdays ?? [new Date(start).getUTCDay() || 7]),
    months: v.months === undefined ? [] : unique(v.months),
    ordinal: v.ordinal ?? 1,
    weekday: v.weekday ?? 1,
    offset: v.offset ?? 0,
    ...(until ? { until } : {}),
    ...(v.count === undefined ? {} : { count: v.count }),
    missing: v.missing ?? (unit === 'NTH' ? 'SKIP' : 'LAST'),
    weekend: v.weekend ?? 'KEEP',
    calendar: v.calendar ?? 'WEEK',
  };
}
