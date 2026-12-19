import { z } from 'zod';
import { pauseSchema, seriesVersionSchema, type seriesPlanSchema, scheduleSchema } from '@mintyflow/contracts';
import { toDateOnly, type Pause, type Schedule } from '@mintyflow/core';
import type { Prisma } from '../generated/prisma/client.js';
import { parseStored, serializeJson } from './common.js';

export type SeriesPlan = z.infer<typeof seriesPlanSchema>;
export type SeriesVersion = z.infer<typeof seriesVersionSchema>;
const storedVersionsSchema = z.array(seriesVersionSchema);
const storedPausesSchema = z.array(pauseSchema);

export function decodeSchedule(raw: unknown): Schedule {
  const parsed = parseStored(raw, scheduleSchema, 'RecurringSeries.schedule');
  return {
    start: toDateOnly(parsed.start),
    unit: parsed.unit,
    interval: parsed.interval,
    weekdays: [...parsed.weekdays],
    days: [...parsed.days],
    ordinal: parsed.ordinal,
    weekday: parsed.weekday,
    offset: parsed.offset,
    months: [...parsed.months],
    dates: parsed.dates.map(toDateOnly),
    missing: parsed.missing,
    weekend: parsed.weekend,
    calendar: parsed.calendar,
    ...(parsed.count !== undefined ? { count: parsed.count } : {}),
    ...(parsed.until ? { until: toDateOnly(parsed.until) } : {}),
    ...(parsed.shifts ? { shifts: parsed.shifts.map((shift) => ({ from: shift.from, days: shift.days })) } : {}),
  };
}

export function decodeVersions(raw: unknown): SeriesVersion[] {
  return parseStored(raw, storedVersionsSchema, 'RecurringSeries.versions');
}

export function decodePauses(raw: unknown): Pause[] {
  const parsed = parseStored(raw, storedPausesSchema, 'RecurringSeries.pauses');
  return parsed.map((pause) => ({
    from: toDateOnly(pause.from),
    ...(pause.until ? { until: toDateOnly(pause.until) } : {}),
  }));
}

export const SeriesPlanStore = {
  decodeSchedule,
  decodeVersions,
  decodePauses,
  encodeSchedule(schedule: Schedule): Prisma.InputJsonValue {
    return serializeJson(schedule);
  },
  encodeVersions(versions: readonly SeriesVersion[]): Prisma.InputJsonValue {
    return serializeJson(versions);
  },
  encodePauses(pauses: readonly Pause[]): Prisma.InputJsonValue {
    return serializeJson(pauses);
  },
};
