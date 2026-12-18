import { z } from 'zod';
import { creditReportSchema, statementComparisonSchema, statementSchema, statementValuesSchema } from './models.js';
import { dateSchema, idSchema, unsignedMoneySchema } from './primitives.js';

export const drawInputSchema = z.looseObject({
  group: idSchema,
  destination: idSchema,
  kind: z.enum(['FIXED', 'PERCENT', 'FREE', 'AVAILABLE', 'PAYMENT']).optional(),
  value: unsignedMoneySchema.optional(),
  offset: z.number().int().min(0).max(730).optional(),
  date: z.string().optional(),
  condition: z.enum(['FULL', 'ANY', 'AMOUNT', 'NONE']).optional(),
  threshold: unsignedMoneySchema.optional(),
  applyFee: z.boolean().optional(),
});

export const creditPolicyBodySchema = z.looseObject({
  source: z.union([idSchema, z.literal(''), z.null()]).optional(),
  planning: z.enum(['AUTO', 'OFFER', 'ONLY']).optional(),
  mode: z.enum(['MANUAL', 'CYCLE', 'FIRST']).optional(),
  manual: z
    .array(
      z.object({
        due: z.string(),
        amount: z.string(),
      }),
    )
    .max(120)
    .optional(),
  start: z.string(),
  targets: z.record(z.string(), z.string()).optional(),
  draws: z.array(drawInputSchema).max(100).optional(),
  annual: z.number().int().min(0).max(100000).optional(),
  interest: z.union([unsignedMoneySchema, z.literal(''), z.null()]).optional(),
  paymentDue: z.union([z.string(), z.null()]).optional(),
  reminders: z.array(z.number().int().min(0).max(365)).max(60).optional(),
  graceDays: z.array(z.number().int().min(0).max(365)).max(60).optional(),
  alerts: z.array(z.string()).max(8).optional(),
  period: z.enum(['MONTH', 'YEAR', 'CYCLE', 'DAYS', 'MANUAL', 'ONCE']).optional(),
  days: z.number().int().min(1).max(3660).optional(),
  cap: unsignedMoneySchema.optional(),
  feeRate: z.number().int().min(0).max(10000).optional(),
  low: unsignedMoneySchema.optional(),
  high: unsignedMoneySchema.optional(),
  basis: z.enum(['EXCESS', 'ALL']).optional(),
  applies: z
    .array(z.enum(['WITHDRAW', 'TRANSFER']))
    .max(2)
    .optional(),
  reset: z.union([dateSchema, z.literal(''), z.null()]).optional(),
  used: unsignedMoneySchema.optional(),
  cycle: z.number().int().min(1).max(366).optional(),
  grace: z.number().int().min(1).max(730).optional(),
  eligible: z
    .array(z.enum(['PURCHASE', 'WITHDRAW', 'TRANSFER', 'FEE']))
    .max(4)
    .optional(),
  strategy: z.enum(['GRACE', 'MIN', 'FULL', 'FIXED', 'PERCENT']).optional(),
  rate: z.number().int().min(0).max(10000).optional(),
  percent: z.number().int().min(0).max(10000).optional(),
  minimum: unsignedMoneySchema.optional(),
  fixed: unsignedMoneySchema.optional(),
});

export const creditSaveInputSchema = creditPolicyBodySchema.extend({
  revision: z.number(),
});

export const creditStatementInputSchema = statementValuesSchema.extend({
  revision: z.number(),
  charged: z.boolean().optional(),
  confirm: z.boolean().optional(),
  expected: z.unknown().optional(),
});

export const creditStatementResponseSchema = z.union([statementComparisonSchema, creditReportSchema]);

export { creditReportSchema, statementComparisonSchema, statementSchema, statementValuesSchema };
