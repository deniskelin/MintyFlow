import { z } from 'zod';
import { dateSchema, idSchema, isoDateTimeSchema, moneySchema } from './primitives.js';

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

export const goalViewSchema = planGoalSchema.extend({
  saved: moneySchema,
  projected: moneySchema,
});
export type GoalView = z.infer<typeof goalViewSchema>;

export const goalViewListSchema = z.array(goalViewSchema);
