import { z } from 'zod';
import { dateSchema, idSchema, isoDateTimeSchema, moneySchema } from './primitives.js';

export const planSnapshotSchema = z.object({
  id: idSchema,
  portfolioId: idSchema,
  name: z.string(),
  asOf: dateSchema,
  through: dateSchema,
  createdAt: isoDateTimeSchema,
});
export type PlanSnapshot = z.infer<typeof planSnapshotSchema>;
export const snapshotListSchema = z.array(planSnapshotSchema);

export const snapshotCreateInputSchema = z.object({
  name: z.string().optional(),
  today: dateSchema,
});
export type SnapshotCreateInput = z.infer<typeof snapshotCreateInputSchema>;

export const snapshotCompareQuerySchema = z.object({
  today: dateSchema,
  horizon: z.enum(['12', '24', '36']).optional(),
});

export const snapshotPointSchema = z.object({
  date: dateSchema,
  snapshotFree: moneySchema,
  currentFree: moneySchema,
  delta: moneySchema,
});
export type SnapshotPoint = z.infer<typeof snapshotPointSchema>;

export const snapshotChangeSchema = z.object({
  kind: z.enum(['ADDED', 'REMOVED', 'CHANGED']),
  operationId: idSchema.nullable(),
  name: z.string(),
  date: dateSchema.nullable(),
  impact: moneySchema,
  beforeFlow: moneySchema.nullable(),
  afterFlow: moneySchema.nullable(),
});
export type SnapshotChange = z.infer<typeof snapshotChangeSchema>;

export const snapshotCompareSchema = z.object({
  snapshot: planSnapshotSchema,
  today: dateSchema,
  through: dateSchema,
  summary: z.object({
    snapshotFreeToday: moneySchema,
    currentFreeToday: moneySchema,
    baseline: moneySchema,
    snapshotLow: moneySchema,
    snapshotLowDate: dateSchema,
    currentLow: moneySchema,
    currentLowDate: dateSchema,
    totalDelta: moneySchema,
  }),
  points: z.array(snapshotPointSchema),
  changes: z.array(snapshotChangeSchema),
});
export type SnapshotCompare = z.infer<typeof snapshotCompareSchema>;
