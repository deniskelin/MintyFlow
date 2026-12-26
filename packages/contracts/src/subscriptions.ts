import { z } from 'zod';
import { dateSchema, idSchema, moneySchema } from './primitives.js';

export const subscriptionActionSchema = z.enum(['CREATE', 'UPDATE', 'LINK']);
export type SubscriptionAction = z.infer<typeof subscriptionActionSchema>;

export const subscriptionReasonSchema = z.enum([
  'monthly',
  'same-account',
  'similar-description',
  'price-change',
  'end-of-month',
  'weekend-shift',
  'existing-series',
]);
export type SubscriptionReason = z.infer<typeof subscriptionReasonSchema>;

export const subscriptionSourceSchema = z.object({
  operationId: idSchema,
  paymentId: idSchema,
  date: dateSchema,
  amount: moneySchema,
  accountId: idSchema,
  name: z.string(),
});
export type SubscriptionSource = z.infer<typeof subscriptionSourceSchema>;

export const subscriptionScheduleSchema = z.object({
  unit: z.enum(['MONTH', 'END']),
  start: dateSchema,
  day: z.number().int().min(1).max(31).nullable(),
  weekend: z.enum(['KEEP', 'NEXT', 'PREVIOUS']),
});

export const subscriptionSuggestionSchema = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  action: subscriptionActionSchema,
  name: z.string(),
  accountId: idSchema,
  accountName: z.string(),
  categoryId: idSchema.nullable(),
  categoryName: z.string().nullable(),
  sources: z.array(subscriptionSourceSchema).min(3),
  nextDate: dateSchema,
  previousPrice: moneySchema,
  currentPrice: moneySchema,
  priceChange: moneySchema,
  yearlyEstimate: moneySchema,
  confidence: z.number().int().min(0).max(100),
  reasons: z.array(subscriptionReasonSchema),
  schedule: subscriptionScheduleSchema,
  existingSeriesId: idSchema.nullable(),
  existingSeriesAmount: moneySchema.nullable(),
  existingSeriesPaused: z.boolean(),
});
export type SubscriptionSuggestion = z.infer<typeof subscriptionSuggestionSchema>;

export const subscriptionListSchema = z.object({
  suggestions: z.array(subscriptionSuggestionSchema),
  dismissed: z.array(subscriptionSuggestionSchema),
});
export type SubscriptionList = z.infer<typeof subscriptionListSchema>;

export const subscriptionKeyInputSchema = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/),
});
export type SubscriptionKeyInput = z.infer<typeof subscriptionKeyInputSchema>;

export const subscriptionAcceptResponseSchema = z.object({
  id: idSchema,
  action: subscriptionActionSchema,
});
export type SubscriptionAcceptResponse = z.infer<typeof subscriptionAcceptResponseSchema>;
