import { z } from 'zod';
import {
  dateSchema,
  idSchema,
  isoDateTimeSchema,
  monthSchema,
  moneySchema,
  roleSchema,
  unsignedAmountInputSchema,
} from './primitives.js';

export const familyContributionKindSchema = z.enum(['TRANSFER_IN', 'INCOME']);
export type FamilyContributionKind = z.infer<typeof familyContributionKindSchema>;

export const familyPledgeSchema = z.object({
  id: idSchema,
  portfolioId: idSchema,
  month: monthSchema,
  participantId: idSchema.nullable(),
  promisedAmount: moneySchema,
  dueDate: dateSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type FamilyPledge = z.infer<typeof familyPledgeSchema>;

export const familyPledgeSaveInputSchema = z.object({
  id: idSchema.optional(),
  month: monthSchema,
  participantId: idSchema,
  promisedAmount: unsignedAmountInputSchema,
  dueDate: dateSchema.nullable().optional(),
});
export type FamilyPledgeSaveInput = z.infer<typeof familyPledgeSaveInputSchema>;

export const familyLinkInputSchema = z.object({
  pledgeId: idSchema,
  operationId: idSchema,
  beneficiaryId: idSchema.optional(),
});
export type FamilyLinkInput = z.infer<typeof familyLinkInputSchema>;

export const familyLinkSchema = z.object({
  id: idSchema,
  pledgeId: idSchema,
  operationId: idSchema,
  beneficiaryId: idSchema.nullable(),
  kind: familyContributionKindSchema,
  name: z.string(),
  date: dateSchema,
  actualDates: z.array(z.object({ date: dateSchema, amount: moneySchema })),
  contributed: moneySchema,
  planned: moneySchema,
  createdAt: isoDateTimeSchema,
});
export type FamilyLink = z.infer<typeof familyLinkSchema>;

export const familyContributionCandidateSchema = z.object({
  operationId: idSchema,
  kind: familyContributionKindSchema,
  name: z.string(),
  planned: dateSchema,
  due: dateSchema,
  contributed: moneySchema,
  plannedOutstanding: moneySchema,
  linked: z.boolean(),
});
export type FamilyContributionCandidate = z.infer<typeof familyContributionCandidateSchema>;

export const familyContributionRowSchema = z.object({
  participantId: idSchema.nullable(),
  label: z.string(),
  role: roleSchema.nullable(),
  active: z.boolean(),
  pledgeId: idSchema.nullable(),
  promised: moneySchema,
  contributed: moneySchema,
  remaining: moneySchema,
  excess: moneySchema,
  planned: moneySchema,
  unplanned: moneySchema,
  dueDate: dateSchema.nullable(),
  links: z.array(familyLinkSchema),
});
export type FamilyContributionRow = z.infer<typeof familyContributionRowSchema>;

export const familyContributionTotalsSchema = z.object({
  promised: moneySchema,
  contributed: moneySchema,
  remaining: moneySchema,
  excess: moneySchema,
  difference: moneySchema,
  planned: moneySchema,
  unplanned: moneySchema,
});
export type FamilyContributionTotals = z.infer<typeof familyContributionTotalsSchema>;

export const familyContributionMonthSchema = z.object({
  portfolioId: idSchema,
  month: monthSchema,
  deadline: dateSchema.nullable(),
  rows: z.array(familyContributionRowSchema),
  totals: familyContributionTotalsSchema,
  candidates: z.array(familyContributionCandidateSchema),
});
export type FamilyContributionMonth = z.infer<typeof familyContributionMonthSchema>;

export const familyContributionQuerySchema = z.object({
  month: monthSchema,
});
