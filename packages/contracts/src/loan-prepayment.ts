import { z } from 'zod';
import { dateSchema, idSchema, amountInputSchema, moneySchema } from './primitives.js';

export const prepaymentSchema = z.strictObject({ date: dateSchema, sourceId: idSchema, amount: amountInputSchema });
export const prepaymentApplySchema = prepaymentSchema.extend({
  token: z.string().length(64),
  strategy: z.enum(['term', 'payment']),
});
const outcome = z.object({
  payment: moneySchema,
  count: z.number(),
  end: dateSchema,
  overpayment: moneySchema,
  saving: moneySchema,
  free: moneySchema,
  low: moneySchema,
  savings: moneySchema,
  gaps: dateSchema.array(),
  goals: z.array(
    z.object({ name: z.string(), target: moneySchema, date: dateSchema, projected: moneySchema.nullable() }),
  ),
});
export const prepaymentReviewSchema = z.object({
  token: z.string(),
  through: dateSchema,
  minimum: moneySchema,
  interest: moneySchema,
  total: moneySchema,
  before: outcome,
  term: outcome,
  payment: outcome,
});
export type Prepayment = z.infer<typeof prepaymentSchema>;
export type PrepaymentApply = z.infer<typeof prepaymentApplySchema>;
export type PrepaymentReview = z.infer<typeof prepaymentReviewSchema>;
