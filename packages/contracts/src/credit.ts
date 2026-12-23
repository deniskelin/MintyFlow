import { z } from 'zod';
import {
  interestLimitSchema,
  drawTypeSchema,
  creditReportSchema,
  recurringDrawSchema,
  statementComparisonSchema,
  statementSchema,
  statementValuesSchema,
} from './models.js';
import { amountInputSchema, dateSchema, idSchema, moneySchema, unsignedAmountInputSchema } from './primitives.js';

export const creditAlertValues = [
  'PAYMENT',
  'GRACE',
  'SHORT',
  'CAP',
  'LIMIT',
  'BLOCK',
  'CHANGE',
  'OVERDUE',
] as const;

const creditMoneySchema = unsignedAmountInputSchema;
const optionalNullable = () => idSchema.nullable().or(z.literal(''));

export const drawInputSchema = z
  .object({
    group: idSchema,
    destination: idSchema,
    kind: drawTypeSchema.optional(),
    value: creditMoneySchema.optional(),
    offset: z.number().int().min(0).max(730).optional(),
    date: z.union([dateSchema, z.literal('')]).optional(),
    condition: z.enum(['FULL', 'ANY', 'AMOUNT', 'NONE']).optional(),
    threshold: creditMoneySchema.optional(),
    applyFee: z.boolean().optional(),
  })
  .refine((value) => (value.kind ?? 'FIXED') !== 'PERCENT' || BigInt(value.value ?? '0') <= 10000n, {
    message: 'percent',
    path: ['value'],
  });

const creditPolicyObject = z.object({
  source: optionalNullable().optional(),
  planning: z.enum(['AUTO', 'OFFER', 'ONLY']).optional(),
  interestLimit: interestLimitSchema.optional(),
  mode: z.enum(['MANUAL', 'CYCLE', 'CALENDAR', 'FIRST', 'EACH']).optional(),
  closingDay: z.number().int().min(1).max(31).optional(),
  paymentDay: z.number().int().min(1).max(31).optional(),
  manual: z
    .array(
      z.object({
        due: dateSchema,
        amount: amountInputSchema,
        minimum: creditMoneySchema.optional(),
        asOf: dateSchema.optional(),
      }),
    )
    .max(120)
    .optional(),
  start: dateSchema.refine((value) => value <= '9900-01-01', { message: 'start' }),
  targets: z.record(idSchema, dateSchema).optional(),
  draws: z.array(drawInputSchema).max(100).optional(),
  recurringDraw: recurringDrawSchema.nullable().optional(),
  annual: z.number().int().min(0).max(100000).optional(),
  interest: z.union([creditMoneySchema, z.literal(''), z.null()]).optional(),
  paymentDue: z.union([dateSchema, z.literal(''), z.null()]).optional(),
  reminders: z.array(z.number().int().min(0).max(365)).max(60).optional(),
  graceDays: z.array(z.number().int().min(0).max(365)).max(60).optional(),
  alerts: z.array(z.enum(creditAlertValues)).max(creditAlertValues.length).optional(),
  period: z.enum(['MONTH', 'YEAR', 'CYCLE', 'MONTH_DAY', 'DAYS', 'MANUAL', 'ONCE']).optional(),
  days: z.number().int().min(1).max(3660).optional(),
  monthDay: z.number().int().min(1).max(31).optional(),
  cap: creditMoneySchema.optional(),
  paidCap: creditMoneySchema.optional(),
  feeRate: z.number().int().min(0).max(10000).optional(),
  low: creditMoneySchema.optional(),
  high: creditMoneySchema.optional(),
  basis: z.enum(['EXCESS', 'ALL']).optional(),
  applies: z
    .array(z.enum(['WITHDRAW', 'TRANSFER']))
    .max(2)
    .optional(),
  reset: z.union([dateSchema, z.literal(''), z.null()]).optional(),
  used: creditMoneySchema.optional(),
  cycle: z.number().int().min(1).max(366).optional(),
  grace: z.number().int().min(1).max(730).optional(),
  eligible: z
    .array(z.enum(['PURCHASE', 'WITHDRAW', 'TRANSFER', 'FEE']))
    .max(4)
    .optional(),
  strategy: z.enum(['GRACE', 'MIN', 'FULL', 'FIXED', 'PERCENT']).optional(),
  rate: z.number().int().min(0).max(10000).optional(),
  percent: z.number().int().min(0).max(10000).optional(),
  minimum: creditMoneySchema.optional(),
  minimumCap: z.number().int().min(0).max(10000).optional(),
  minimumStep: creditMoneySchema.optional(),
  leadDays: z.number().int().min(0).max(730).optional(),
  fixed: creditMoneySchema.optional(),
});
export type CreditPolicyInput = z.infer<typeof creditPolicyObject>;

function refineCreditPolicy(value: CreditPolicyInput, ctx: z.RefinementCtx) {
  if ((value.planning ?? 'AUTO') === 'AUTO' && !value.source) {
    ctx.addIssue({ code: 'custom', path: ['source'], message: 'source' });
  }
  const dues = new Set<string>();
  for (const [index, item] of (value.manual ?? []).entries()) {
    if (item.due < value.start) ctx.addIssue({ code: 'custom', path: ['manual', index, 'due'], message: 'due' });
    if (dues.has(item.due)) ctx.addIssue({ code: 'custom', path: ['manual', index, 'due'], message: 'due' });
    dues.add(item.due);
  }
  if (value.paymentDue && value.paymentDue < value.start) {
    ctx.addIssue({ code: 'custom', path: ['paymentDue'], message: 'paymentDue' });
  }
  const low = BigInt(value.low ?? '0');
  const high = BigInt(value.high ?? '0');
  if (high && high < low) ctx.addIssue({ code: 'custom', path: ['high'], message: 'high' });
}

export const creditPolicyBodySchema = creditPolicyObject.superRefine(refineCreditPolicy);
export type CreditPolicyBodyInput = z.infer<typeof creditPolicyBodySchema>;

export const creditSaveInputSchema = creditPolicyObject
  .extend({
    accountLimit: unsignedAmountInputSchema.optional(),
    revision: z.number(),
  })
  .superRefine(refineCreditPolicy);
export type CreditSaveInput = z.infer<typeof creditSaveInputSchema>;

const statementBillInputSchema = z.object({
  due: dateSchema,
  grace: creditMoneySchema,
  minimum: creditMoneySchema,
});

export const creditStatementInputSchema = z
  .object({
    debt: creditMoneySchema,
    available: creditMoneySchema,
    minimum: creditMoneySchema.optional(),
    interest: creditMoneySchema,
    free: creditMoneySchema,
    due: z.union([dateSchema, z.literal('')]).optional(),
    grace: creditMoneySchema.optional(),
    bills: z.array(statementBillInputSchema).max(120).optional(),
    revision: z.number(),
    charged: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expected: z.unknown().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.bills && (!value.due || value.grace === undefined))
      ctx.addIssue({ code: 'custom', path: ['grace'], message: 'grace' });
  });
export type CreditStatementInput = z.infer<typeof creditStatementInputSchema>;

export const creditStatementResponseSchema = z.union([statementComparisonSchema, creditReportSchema]);

export const creditSpendKindSchema = z.enum(['EXPENSE', 'FEE', 'INTEREST', 'TRANSFER', 'CORRECTION', 'REFUND']);
export const creditSpendInputSchema = z.object({
  date: dateSchema,
  available: creditMoneySchema,
  kind: creditSpendKindSchema.optional(),
  categoryId: optionalNullable().optional(),
  destination: optionalNullable().optional(),
  sourceId: optionalNullable().optional(),
  creditTransfer: z.boolean().optional(),
  name: z.string().trim().max(120).optional(),
  confirm: z.boolean().optional(),
  expected: z.union([creditMoneySchema, z.null()]).optional(),
});
export type CreditSpendInput = z.infer<typeof creditSpendInputSchema>;

export const creditSpendPreviewSchema = z.object({
  date: dateSchema,
  expected: unsignedAmountInputSchema,
  actual: unsignedAmountInputSchema,
  difference: moneySchema,
  action: z.enum(['SPEND', 'INCREASE', 'NONE']),
  options: z.array(creditSpendKindSchema),
});
export const creditSpendResponseSchema = creditSpendPreviewSchema.extend({ id: idSchema.optional() });
export type CreditSpendPreview = z.infer<typeof creditSpendPreviewSchema>;
export type CreditSpendResponse = z.infer<typeof creditSpendResponseSchema>;

export { creditReportSchema, statementComparisonSchema, statementSchema, statementValuesSchema };

const plannedTransfer = z.object({ due: dateSchema, amount: moneySchema, account: z.string() }).nullable();
export const creditPreviewSchema = z.object({
  report: creditReportSchema,
  changes: z.array(z.object({ draw: z.boolean(), before: plannedTransfer, after: plannedTransfer })),
});
export type CreditPreview = z.infer<typeof creditPreviewSchema>;
