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

export const scenarioGapSchema = z.object({
  kind: z.enum(['NEW', 'WORSENED']),
  date: dateSchema,
  shortfall: moneySchema,
  baseShortfall: moneySchema,
  operationId: idSchema.nullable(),
  operationName: z.string().nullable(),
});
export type ScenarioGap = z.infer<typeof scenarioGapSchema>;

export const scenarioRecoverySchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('RECOVERED'),
    date: dateSchema,
    balance: moneySchema,
  }),
  z.object({
    status: z.literal('BEYOND_HORIZON'),
  }),
]);
export type ScenarioRecovery = z.infer<typeof scenarioRecoverySchema>;

export const scenarioAnalysisSchema = z.object({
  gap: scenarioGapSchema.nullable(),
  minBalance: moneySchema,
  minDate: dateSchema,
  recovery: scenarioRecoverySchema.nullable(),
});
export type ScenarioAnalysis = z.infer<typeof scenarioAnalysisSchema>;

export const scenarioComparisonSchema = z.object({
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
  analysis: scenarioAnalysisSchema,
});
export type ScenarioComparison = z.infer<typeof scenarioComparisonSchema>;

export const scenarioCompareSchema = scenarioComparisonSchema.extend({
  scenario: planScenarioSchema,
});
export type ScenarioCompare = z.infer<typeof scenarioCompareSchema>;

export const scenarioTemplateDelaySchema = z.object({
  type: z.literal('DELAY_INCOME'),
  operationId: idSchema,
  days: z.number().int().min(1).max(3650),
});

export const scenarioTemplateReduceSchema = z.object({
  type: z.literal('REDUCE_INCOME'),
  operationIds: z.array(idSchema).min(1).max(200),
  percent: z.number().int().min(1).max(100),
});

export const scenarioTemplateExpenseSchema = z.object({
  type: z.literal('EXTRA_EXPENSE'),
  name: z.string().min(1).max(120),
  amount: changeAmountSchema,
  date: dateSchema,
  accountId: idSchema.nullable(),
});

export const scenarioTemplateInputSchema = z.discriminatedUnion('type', [
  scenarioTemplateDelaySchema,
  scenarioTemplateReduceSchema,
  scenarioTemplateExpenseSchema,
]);
export type ScenarioTemplateInput = z.infer<typeof scenarioTemplateInputSchema>;

export const scenarioTemplatePreviewInputSchema = z.object({
  template: scenarioTemplateInputSchema,
  today: dateSchema,
  horizon: z.enum(['12', '24', '36']).optional(),
});
export type ScenarioTemplatePreviewInput = z.infer<typeof scenarioTemplatePreviewInputSchema>;

export const scenarioTemplateAffectedSchema = z.object({
  change: z.enum(['SHIFT', 'REDUCE', 'ADD']),
  operationId: idSchema,
  kind: z.enum(['INCOME', 'EXPENSE']),
  name: z.string(),
  dateBefore: dateSchema.nullable(),
  dateAfter: dateSchema,
  amountBefore: moneySchema,
  amountAfter: moneySchema,
  accountId: idSchema.nullable(),
});
export type ScenarioTemplateAffected = z.infer<typeof scenarioTemplateAffectedSchema>;

export const scenarioTemplateProblemSchema = z.enum([
  'INCOME_NOT_FOUND',
  'NO_INCOMES',
  'INVALID_DAYS',
  'INVALID_PERCENT',
  'INVALID_AMOUNT',
  'DATE_IN_PAST',
  'INVALID_NAME',
]);
export type ScenarioTemplateProblem = z.infer<typeof scenarioTemplateProblemSchema>;

export const scenarioTemplatePreviewSchema = z.union([
  z.object({
    status: z.literal('READY'),
    changes: scenarioChangesSchema,
    affected: z.array(scenarioTemplateAffectedSchema),
    comparison: scenarioComparisonSchema,
  }),
  z.object({
    status: scenarioTemplateProblemSchema,
  }),
]);
export type ScenarioTemplatePreview = z.infer<typeof scenarioTemplatePreviewSchema>;
