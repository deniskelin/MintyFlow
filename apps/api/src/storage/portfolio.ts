import { z } from 'zod';
import { dateSchema, historyValueSchema, idSchema, moneySchema, scheduleSchema } from '@mintyflow/contracts';
import type { Schedule } from '@mintyflow/core';
import type { Prisma } from '../generated/prisma/client.js';
import { parseStored, serializeJson } from './common.js';
import { decodeSchedule } from './series.js';

const calendarChangeSchema = z.object({ name: z.string(), before: z.string(), after: z.string() });
const calendarChangesSchema = z.array(calendarChangeSchema);
export type CalendarChange = z.infer<typeof calendarChangeSchema>;

const initialPlanSchema = z.object({ date: dateSchema, amount: moneySchema });
export type OperationInitialPlan = z.infer<typeof initialPlanSchema>;

const undoSnapshotSchema = z.object({
  id: idSchema,
  due: dateSchema,
  planned: dateSchema,
  exception: z.boolean(),
  manualDate: z.boolean(),
  provisional: z.boolean(),
});
type UndoSnapshot = z.infer<typeof undoSnapshotSchema>;
const storedUndoEnvelopeSchema = z.object({
  id: idSchema,
  userId: idSchema,
  undo: z.string(),
  states: z.array(undoSnapshotSchema),
  expected: z.string(),
  schedule: scheduleSchema.nullable(),
});
export type Undo = {
  id: string;
  userId: string;
  undo: string;
  states: UndoSnapshot[];
  expected: string;
  schedule: Schedule | null;
};

const operationChangeValuesSchema = z.record(z.string(), historyValueSchema);
export type OperationChangeValues = z.infer<typeof operationChangeValuesSchema>;

export const PortfolioStorage = {
  decodeCalendarChanges(raw: unknown): CalendarChange[] {
    return parseStored(raw, calendarChangesSchema, 'Portfolio.calendarChanges');
  },
  encodeCalendarChanges(changes: readonly CalendarChange[]): Prisma.InputJsonValue {
    return serializeJson(changes);
  },
  decodeInitialPlan(raw: unknown): OperationInitialPlan | null {
    return raw == null ? null : parseStored(raw, initialPlanSchema, 'Operation.initialPlan');
  },
  decodeLastMove(raw: unknown): Undo | null {
    if (raw == null) return null;
    const parsed = parseStored(raw, storedUndoEnvelopeSchema, 'Portfolio.lastMove');
    return {
      id: parsed.id,
      userId: parsed.userId,
      undo: parsed.undo,
      states: parsed.states,
      expected: parsed.expected,
      schedule: parsed.schedule ? decodeSchedule(parsed.schedule) : null,
    };
  },
  encodeLastMove(lastMove: Undo): Prisma.InputJsonValue {
    return serializeJson(lastMove);
  },
  decodeOperationChange(raw: unknown): OperationChangeValues {
    return parseStored(raw, operationChangeValuesSchema, 'OperationChange');
  },
};
