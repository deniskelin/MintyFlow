import { z } from 'zod';
import { prepaymentSchema, repaymentForecastSchema } from './loan-prepayment.js';
import { idSchema, dateSchema, moneySchema } from './primitives.js';

export const debtInputSchema = prepaymentSchema.extend({
  order: idSchema
    .array()
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
});
const strategy = z.enum(['rate', 'small', 'relief', 'minimum', 'manual']);
export const debtApplySchema = debtInputSchema.extend({ token: z.string().length(64), strategy });
const outcome = repaymentForecastSchema.extend({
  end: dateSchema.nullable(),
  overpayment: moneySchema,
  payments: z.number(),
  total: moneySchema,
  spent: moneySchema,
  debts: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      end: dateSchema,
      upfront: moneySchema,
      interest: moneySchema,
      next: moneySchema,
      principal: moneySchema,
      annual: z.number(),
    }),
  ),
});
export const debtReviewSchema = z.object({
  token: z.string(),
  through: dateSchema,
  minimum: moneySchema,
  sourceName: z.string(),
  excluded: z.array(
    z.object({ name: z.string(), reason: z.enum(['card', 'missing', 'date', 'protected', 'reconcile', 'terms']) }),
  ),
  searched: z.number(),
  limit: z.number(),
  before: outcome,
  options: outcome.extend({ strategy, reachable: z.boolean() }).array(),
});
export type DebtInput = z.infer<typeof debtInputSchema>;
export type DebtApply = z.infer<typeof debtApplySchema>;
export type DebtReview = z.infer<typeof debtReviewSchema>;
