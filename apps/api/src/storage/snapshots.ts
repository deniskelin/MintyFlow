import { z } from 'zod';
import {
  accountBaseSchema,
  creditModeSchema,
  dateSchema,
  moneySchema,
  operationKindSchema,
} from '@mintyflow/contracts';
import { parseStored } from './common.js';

const storedRuleSchema = z.object({
  since: z.string(),
  free: z.boolean().nullable(),
  savings: z.boolean().nullable(),
  net: z.boolean().nullable(),
  creditMode: creditModeSchema.optional(),
});

const storedAccountSchema = z.object({
  id: z.string(),
  base: accountBaseSchema,
  opening: z.string(),
  balance: moneySchema,
  limit: moneySchema,
  archivedOn: z.string().nullable(),
  rules: z.array(storedRuleSchema),
  typeRules: z.array(storedRuleSchema),
  overdueIncome: z.boolean(),
  overdueExpense: z.boolean(),
});

const storedPaymentSchema = z.object({
  accountId: z.string().nullable(),
  date: z.string(),
  amount: moneySchema,
  batch: z.string().nullable().optional(),
});

const storedOperationSchema = z.object({
  id: z.string(),
  position: z.string(),
  kind: operationKindSchema,
  group: z.string().nullable().optional(),
  cancelled: z.boolean().optional(),
  due: z.string(),
  amount: moneySchema,
  accountId: z.string().nullable(),
  closed: z.boolean(),
  payments: z.array(storedPaymentSchema),
  name: z.string().optional(),
  categoryId: z.string().nullable().optional(),
  sourceId: z.string().nullable().optional(),
  splits: z.array(z.object({ categoryId: z.string(), amount: moneySchema })).optional(),
});

const storedEnvelopeSchema = z.object({
  deadline: z.string().nullish(),
  rollover: z.enum(['RETURN', 'CARRY', 'CAP']).optional(),
  cap: moneySchema.nullish(),
  id: z.string(),
  categoryId: z.string(),
  month: z.string(),
  amount: moneySchema,
});

const storedPlanSchema = z.object({
  accounts: z.array(storedAccountSchema),
  operations: z.array(storedOperationSchema),
  minimum: moneySchema,
  envelopes: z.array(storedEnvelopeSchema).optional(),
});
export type StoredPlan = z.infer<typeof storedPlanSchema>;

const storedDaySchema = z.object({
  date: dateSchema,
  free: moneySchema,
  low: moneySchema,
  net: moneySchema,
  savings: moneySchema,
  debt: moneySchema,
});
const storedForecastSchema = z.object({
  asOf: dateSchema,
  through: dateSchema,
  days: z.array(storedDaySchema),
});
export type StoredForecast = z.infer<typeof storedForecastSchema>;

export const SnapshotStore = {
  decodePlan(raw: unknown): StoredPlan {
    return parseStored(raw, storedPlanSchema, 'PlanSnapshot.plan');
  },
  decodeForecast(raw: unknown): StoredForecast {
    return parseStored(raw, storedForecastSchema, 'PlanSnapshot.forecast');
  },
};
