import { z } from 'zod';
import { amountInputSchema, dateSchema, idSchema } from './primitives.js';

const effective = dateSchema;
const annual = z.number().int().min(0).max(99999999);
const months = z.number().int().min(1).max(1200);
const replacement = {
  effective,
  annual,
  months,
  firstDue: dateSchema,
  method: z.enum(['ANNUITY', 'DIFFERENTIAL']),
};
export const loanAmendmentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['INSURANCE', 'COMMISSION', 'PENALTY']), effective, amount: amountInputSchema }),
  z.object({ kind: z.literal('MOVE'), effective, due: dateSchema }),
  z.object({ kind: z.literal('HOLIDAY'), effective, months }),
  z.object({ kind: z.literal('RATE'), effective, annual }),
  z.object({ kind: z.literal('RESTRUCTURE'), ...replacement }),
  z.object({ kind: z.literal('REFINANCE'), ...replacement, name: z.string().trim().min(1).max(100) }),
]);
export const refinancingSchema = z.object({ closed: idSchema, opened: idSchema, principal: amountInputSchema });
export type LoanAmendment = z.infer<typeof loanAmendmentSchema>;
