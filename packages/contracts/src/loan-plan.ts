import { loanAmendmentSchema, refinancingSchema } from './loan-amendments.js';
import { z } from 'zod';
import { dateSchema, idSchema, amountInputSchema, moneySchema } from './primitives.js';

import { loanDraftSchema } from './settings.js';
const terms = z.union([loanDraftSchema, z.strictObject({})]);
const charge = z.string().regex(/^(0|[1-9]\d{0,17})$/);
export const loanRowSchema = z.object({
  due: dateSchema,
  principal: amountInputSchema,
  interest: charge,
  fee: charge,
  penalty: amountInputSchema.optional(),
  scheduled: dateSchema.optional(),
  pinned: z.boolean().optional(),
});
export const loanProposalSchema = z.object({
  revision: z.number().int().nonnegative(),
  sourceId: idSchema,
  rows: loanRowSchema.array().min(1).max(1200),
  terms: terms.optional(),
  amendment: loanAmendmentSchema.optional(),
  unlock: dateSchema.array().optional(),
  reason: z.string().trim().min(1).max(240),
});
export const loanApplySchema = loanProposalSchema.extend({ token: z.string().length(64) });
export const loanImpactSchema = z.object({
  token: z.string(),
  created: z.number(),
  updated: z.number(),
  removed: z.number(),
  payment: moneySchema,
  oldPayment: moneySchema,
  overpayment: moneySchema,
  oldOverpayment: moneySchema,
  through: dateSchema,
  forecast: z.object({ before: moneySchema, after: moneySchema }).optional(),
  schedule: loanRowSchema.array().optional(),
  newGaps: dateSchema.array(),
});
export const loanPlanSchema = z.object({
  revision: z.number(),
  sourceId: idSchema.nullable(),
  terms: terms,
  rows: loanRowSchema.extend({ locked: z.boolean() }).array(),
  history: z.array(
    z.object({
      revision: z.number(),
      reason: z.string(),
      amendment: loanAmendmentSchema.optional(),
      refinancing: refinancingSchema.optional(),
      createdAt: z.string(),
      sourceId: idSchema,
      rows: loanRowSchema.array(),
    }),
  ),
});
export type LoanProposal = z.infer<typeof loanProposalSchema>;
export type LoanRow = z.infer<typeof loanRowSchema>;
export type LoanImpact = z.infer<typeof loanImpactSchema>;
export type LoanPlanView = z.infer<typeof loanPlanSchema>;
