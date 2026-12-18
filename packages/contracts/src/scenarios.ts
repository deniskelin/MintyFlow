import { z } from 'zod';
import { dateSchema, idSchema, isoDateTimeSchema, moneySchema } from './primitives.js';

const changeNameSchema = z.string().min(1).max(120);
const changeAmountSchema = z.string().regex(/^[1-9]\d{0,17}$/);

export const scenarioAddChangeSchema = z.object({
  type: z.literal('ADD'),
  id: idSchema,
  kind: z.enum(['INCOME', 'EXPENSE']),
  name: changeNameSchema,
  amount: changeAmountSchema,
  date: dateSchema,
  accountId: idSchema.nullable(),
});

export const scenarioEditChangeSchema = z.object({
  type: z.literal('EDIT'),
  operationId: idSchema,
  amount: changeAmountSchema.optional(),
  date: dateSchema.optional(),
  name: changeNameSchema.optional(),
});

export const scenarioCancelChangeSchema = z.object({
  type: z.literal('CANCEL'),
  operationId: idSchema,
});

export const scenarioChangeSchema = z.discriminatedUnion('type', [
  scenarioAddChangeSchema,
  scenarioEditChangeSchema,
  scenarioCancelChangeSchema,
]);
export type ScenarioChange = z.infer<typeof scenarioChangeSchema>;

export const scenarioChangesSchema = z.array(scenarioChangeSchema);
export type ScenarioChanges = z.infer<typeof scenarioChangesSchema>;

export const planScenarioSchema = z.object({
  id: idSchema,
  portfolioId: idSchema,
  name: z.string(),
  changes: scenarioChangesSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type PlanScenario = z.infer<typeof planScenarioSchema>;

export const scenarioListSchema = z.array(planScenarioSchema);

export const scenarioSaveInputSchema = z.object({
  name: z.string(),
  changes: scenarioChangesSchema,
});
export type ScenarioSaveInput = z.infer<typeof scenarioSaveInputSchema>;

export const scenarioCompareQuerySchema = z.object({
  today: dateSchema,
  horizon: z.enum(['12', '24', '36']).optional(),
});

export const scenarioPointSchema = z.object({
  date: dateSchema,
  baseFree: moneySchema,
  scenarioFree: moneySchema,
  delta: moneySchema,
});
export type ScenarioPoint = z.infer<typeof scenarioPointSchema>;

export const scenarioImpactSchema = z.object({
  changeId: idSchema,
  type: z.enum(['ADD', 'EDIT', 'CANCEL']),
  name: z.string(),
  date: dateSchema.nullable(),
  impact: moneySchema,
  beforeFlow: moneySchema.nullable(),
  afterFlow: moneySchema.nullable(),
});
export type ScenarioImpact = z.infer<typeof scenarioImpactSchema>;

export const scenarioCompareSchema = z.object({
  scenario: planScenarioSchema,
  today: dateSchema,
  through: dateSchema,
  summary: z.object({
    baseFreeToday: moneySchema,
    scenarioFreeToday: moneySchema,
    baseline: moneySchema,
    baseLow: moneySchema,
    baseLowDate: dateSchema,
    scenarioLow: moneySchema,
    scenarioLowDate: dateSchema,
    totalDelta: moneySchema,
  }),
  points: z.array(scenarioPointSchema),
  changes: z.array(scenarioImpactSchema),
});
export type ScenarioCompare = z.infer<typeof scenarioCompareSchema>;
