import { z } from 'zod';
import { dateSchema, idSchema, isoDateTimeSchema, moneySchema, operationKindSchema } from './primitives.js';

export const goalAmountSchema = z.string().regex(/^[1-9]\d{0,17}$/);

export const goalContributionSchema = z.object({
  amount: goalAmountSchema,
  date: dateSchema,
  recurring: z.boolean(),
});
export type GoalContribution = z.infer<typeof goalContributionSchema>;

export const goalContributionsSchema = z.array(goalContributionSchema);

export const planGoalSchema = z.object({
  id: idSchema,
  portfolioId: idSchema,
  name: z.string(),
  targetAmount: moneySchema,
  targetDate: dateSchema,
  accountIds: z.array(idSchema),
  contributions: goalContributionsSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type PlanGoal = z.infer<typeof planGoalSchema>;

export const planGoalListSchema = z.array(planGoalSchema);

export const goalSaveInputSchema = z.object({
  name: z.string(),
  targetAmount: goalAmountSchema,
  targetDate: dateSchema,
  accountIds: z.array(idSchema),
  contributions: goalContributionsSchema,
});
export type GoalSaveInput = z.infer<typeof goalSaveInputSchema>;

export const goalListQuerySchema = z.object({
  today: dateSchema,
});

export const goalLinkedTransferSchema = z.object({
  groupId: idSchema,
  date: dateSchema,
  amount: moneySchema,
  paid: moneySchema,
  remaining: moneySchema,
  sourceAccountId: idSchema.nullable(),
  destinationAccountId: idSchema.nullable(),
  cancelled: z.boolean(),
});
export type GoalLinkedTransfer = z.infer<typeof goalLinkedTransferSchema>;

export const goalViewSchema = planGoalSchema.extend({
  saved: moneySchema,
  projected: moneySchema,
  linkedTransfers: z.array(goalLinkedTransferSchema).optional(),
});
export type GoalView = z.infer<typeof goalViewSchema>;

export const goalViewListSchema = z.array(goalViewSchema);

export const goalScheduleStatusSchema = z.enum(['REACHED', 'OK', 'SHORTFALL', 'INVALID']);
export type GoalScheduleStatus = z.infer<typeof goalScheduleStatusSchema>;

export const goalScheduleReasonSchema = z.enum([
  'INVALID_RANGE',
  'INVALID_TARGET',
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_CREDIT',
  'ACCOUNT_NOT_DEBIT',
  'ACCOUNT_ARCHIVED',
  'ACCOUNT_NOT_OPENED',
  'SAME_ACCOUNT',
  'DESTINATION_NOT_SAVINGS',
  'INVALID_ANCHOR',
  'HORIZON_LIMITED',
]);
export type GoalScheduleReason = z.infer<typeof goalScheduleReasonSchema>;

export const goalScheduleBlockerKindSchema = z.enum(['PORTFOLIO_GAP', 'ACCOUNT_SHORTFALL', 'BELOW_MINIMUM']);
export const goalScheduleBlockerSchema = z.object({
  kind: goalScheduleBlockerKindSchema,
  date: dateSchema,
  amount: moneySchema,
  operationId: idSchema.nullable(),
  contribution: z.boolean(),
});
export type GoalScheduleBlocker = z.infer<typeof goalScheduleBlockerSchema>;

export const goalScheduleLimitingSchema = z.object({
  operationId: idSchema,
  date: dateSchema,
  amount: moneySchema,
  kind: operationKindSchema,
});
export type GoalScheduleLimiting = z.infer<typeof goalScheduleLimitingSchema>;

export const goalScheduleContributionSchema = z.object({
  date: dateSchema,
  amount: moneySchema,
  status: z.enum(['OK', 'PROBLEM']),
  balanceAfter: moneySchema,
  freeAfter: moneySchema,
  remainingAfter: moneySchema,
  blockers: z.array(goalScheduleBlockerSchema),
  limiting: goalScheduleLimitingSchema.nullable(),
  laterDate: dateSchema.nullable(),
  reducedAmount: moneySchema.nullable(),
  slot: z.number().int().nonnegative(),
  afterOperationId: idSchema.nullable(),
  beforeOperationId: idSchema.nullable(),
});
export type GoalScheduleContribution = z.infer<typeof goalScheduleContributionSchema>;

export const goalScheduleResultSchema = z.object({
  status: goalScheduleStatusSchema,
  complete: z.boolean(),
  reason: goalScheduleReasonSchema.nullable(),
  today: dateSchema,
  horizon: dateSchema,
  targetDate: dateSchema,
  targetAmount: moneySchema,
  saved: moneySchema,
  planned: moneySchema,
  remaining: moneySchema,
  contributions: z.array(goalScheduleContributionSchema),
  shortfall: moneySchema,
  achievableDate: dateSchema.nullable(),
  horizonLimited: z.boolean(),
  blockers: z.array(goalScheduleBlockerSchema),
  limiting: goalScheduleLimitingSchema.nullable(),
});
export type GoalScheduleResult = z.infer<typeof goalScheduleResultSchema>;

export const goalScheduleAnchorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('DAY_OF_MONTH'), day: z.number().int().min(1).max(31) }),
  z.object({ kind: z.literal('AFTER_INCOME'), operationId: idSchema.nullable().optional() }),
]);
export type GoalScheduleAnchor = z.infer<typeof goalScheduleAnchorSchema>;

export const goalScheduleInputSchema = z.object({
  today: dateSchema,
  horizon: dateSchema,
  sourceAccountId: idSchema,
  destinationAccountId: idSchema,
  anchor: goalScheduleAnchorSchema,
  linkGroupIds: z.array(idSchema).max(50).optional(),
});
export type GoalScheduleInput = z.infer<typeof goalScheduleInputSchema>;

export const goalScheduleResponseSchema = goalScheduleResultSchema.extend({
  token: z.string(),
});
export type GoalScheduleResponse = z.infer<typeof goalScheduleResponseSchema>;

export const goalScheduleApplyInputSchema = goalScheduleInputSchema.extend({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export type GoalScheduleApplyInput = z.infer<typeof goalScheduleApplyInputSchema>;

export const goalScheduleApplyResponseSchema = z.object({
  goal: planGoalSchema,
  groups: z.array(idSchema),
  created: z.array(idSchema),
  linked: z.array(idSchema),
});
export type GoalScheduleApplyResponse = z.infer<typeof goalScheduleApplyResponseSchema>;
