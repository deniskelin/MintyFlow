import { z } from 'zod';
import {
  amountInputSchema,
  dateSchema,
  idSchema,
  moneySchema,
  operationKindSchema,
  optionalReferenceSchema,
} from './primitives.js';

export const purchaseBlockerKindSchema = z.enum(['PORTFOLIO_GAP', 'ACCOUNT_SHORTFALL', 'BELOW_MINIMUM']);
export const purchaseCheckStatusSchema = z.enum(['OK', 'BLOCKED', 'INCOMPLETE', 'INVALID']);
export const purchaseCheckReasonSchema = z.enum([
  'INVALID_RANGE',
  'INVALID_PRICE',
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_CREDIT',
  'ACCOUNT_NOT_DEBIT',
  'ACCOUNT_ARCHIVED',
  'ACCOUNT_NOT_OPENED',
  'INCOMPLETE',
  'NO_SUITABLE_DATE',
]);
export const purchaseIssueReasonSchema = z.enum([
  'MISSING_ACCOUNT',
  'UNKNOWN_ACCOUNT',
  'ARCHIVED_ACCOUNT',
  'MISSING_PAYMENT_ACCOUNT',
]);

export const purchaseConditionSchema = z.object({
  operationId: idSchema,
  kind: operationKindSchema,
  date: dateSchema,
});
export type PurchaseCondition = z.infer<typeof purchaseConditionSchema>;

export const purchaseBlockerSchema = z.object({
  kind: purchaseBlockerKindSchema,
  date: dateSchema,
  amount: moneySchema,
  operationId: idSchema.nullable(),
  purchase: z.boolean(),
});
export type PurchaseBlocker = z.infer<typeof purchaseBlockerSchema>;

export const purchaseIssueSchema = z.object({
  operationId: idSchema,
  reason: purchaseIssueReasonSchema,
});
export type PurchaseIssue = z.infer<typeof purchaseIssueSchema>;

export const purchaseLimitingSchema = z.object({
  operationId: idSchema,
  date: dateSchema,
  amount: moneySchema,
  kind: operationKindSchema,
});
export type PurchaseLimiting = z.infer<typeof purchaseLimitingSchema>;

export const purchaseEvaluationSchema = z.object({
  date: dateSchema,
  slot: z.number().int().nonnegative(),
  beforeOperationId: idSchema.nullable(),
  afterOperationId: idSchema.nullable(),
  available: z.boolean(),
  balanceAfter: moneySchema,
  low: moneySchema,
  lowDate: dateSchema,
  accountLow: moneySchema,
  accountLowDate: dateSchema,
  blockers: z.array(purchaseBlockerSchema),
  condition: purchaseConditionSchema.nullable(),
  limiting: purchaseLimitingSchema.nullable(),
});
export type PurchaseEvaluation = z.infer<typeof purchaseEvaluationSchema>;

export const purchaseCheckResultSchema = z.object({
  status: purchaseCheckStatusSchema,
  complete: z.boolean(),
  price: moneySchema,
  accountId: idSchema,
  categoryId: z.string().nullable(),
  today: dateSchema,
  through: dateSchema,
  minimum: moneySchema,
  reason: purchaseCheckReasonSchema.nullable(),
  issues: z.array(purchaseIssueSchema),
  nearest: purchaseEvaluationSchema.nullable(),
  requested: purchaseEvaluationSchema.nullable(),
  earlier: purchaseEvaluationSchema.nullable(),
  blockers: z.array(purchaseBlockerSchema),
  limiting: purchaseLimitingSchema.nullable(),
  condition: purchaseConditionSchema.nullable(),
});
export type PurchaseCheckResult = z.infer<typeof purchaseCheckResultSchema>;

export const purchaseCheckResponseSchema = purchaseCheckResultSchema.extend({
  token: z.string().nullable(),
});
export type PurchaseCheckResponse = z.infer<typeof purchaseCheckResponseSchema>;

const purchaseCategorySchema = z.union([idSchema, z.literal(''), z.null()]).optional();

const purchaseBaseFields = {
  today: dateSchema,
  through: dateSchema,
  price: amountInputSchema,
  accountId: idSchema,
  categoryId: purchaseCategorySchema,
  before: optionalReferenceSchema,
};

export const purchaseCheckInputSchema = z.object({
  ...purchaseBaseFields,
  date: dateSchema.optional(),
});
export type PurchaseCheckInput = z.infer<typeof purchaseCheckInputSchema>;

export const purchasePlanInputSchema = z.object({
  ...purchaseBaseFields,
  date: dateSchema,
  slot: z.number().int().nonnegative(),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().max(120).optional(),
  comment: z.string().max(2000).optional(),
  tags: z.array(z.string().max(48)).max(50).optional(),
});
export type PurchasePlanInput = z.infer<typeof purchasePlanInputSchema>;
