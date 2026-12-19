import { z } from 'zod';

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const lowerUuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export const idSchema = z.string().regex(uuidPattern);
export const lowerIdSchema = z.string().regex(lowerUuidPattern);

export function isValidDateOnly(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= '0001-01-01' &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export const dateSchema = z.string().refine(isValidDateOnly, { message: 'date' });
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const isoDateTimeSchema = z.string().refine((value) => Number.isFinite(Date.parse(value)), {
  message: 'datetime',
});

export const moneySchema = z.string().regex(/^-?\d+$/);
export const unsignedMoneySchema = z.string().regex(/^\d+$/);
export const amountInputSchema = z.string().regex(/^[1-9]\d{0,17}$/);
export const signedAmountInputSchema = z.string().regex(/^-?\d{1,18}$/);
export const unsignedAmountInputSchema = z.string().regex(/^\d{1,18}$/);
export const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const accountBases = [
  'CASH',
  'DEBIT',
  'CREDIT',
  'SAVINGS',
  'BROKERAGE',
  'DEPOSIT',
  'OTHER',
  'LOAN',
  'RECEIVABLE',
] as const;
export const accountBaseSchema = z.enum(accountBases);
export type AccountBase = z.infer<typeof accountBaseSchema>;

export const creditModeSchema = z.enum(['OWN', 'LIMIT', 'BALANCE']);
export const roleSchema = z.enum(['OWNER', 'MANAGER', 'VIEWER']);
export const memberRoleSchema = z.enum(['MANAGER', 'VIEWER']);

export const operationKinds = [
  'INCOME',
  'EXPENSE',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'FEE',
  'INTEREST',
  'REFUND',
  'ADJUST_UP',
  'ADJUST_DOWN',
] as const;
export const operationKindSchema = z.enum(operationKinds);
export const journalKindSchema = z.enum(['INCOME', 'EXPENSE']);
export const transferKinds = ['TRANSFER', 'REPAY', 'WITHDRAW', 'LOAN_RECEIPT', 'LOAN_PAYMENT'] as const;
export const transferKindSchema = z.enum(transferKinds);

export const flagsSchema = z.object({
  free: z.boolean(),
  savings: z.boolean(),
  net: z.boolean(),
});

export const optionalReferenceSchema = z.union([idSchema, z.literal(''), z.null()]).optional();

export const nullableUuidSchema = idSchema.nullable();

export const notificationEventsSchema = z.object({
  upcoming: z.object({ enabled: z.boolean(), daysBefore: z.number() }),
  overdue: z.object({ enabled: z.boolean() }),
  cashGap: z.object({ enabled: z.boolean(), daysAhead: z.number() }),
  credit: z.object({ enabled: z.boolean() }),
  ownership: z.object({ enabled: z.boolean() }),
  portfolioDeleted: z.object({ enabled: z.boolean() }),
});
export type NotificationEvents = z.infer<typeof notificationEventsSchema>;

export const notificationEventsInputSchema = z
  .object({
    upcoming: z
      .object({ enabled: z.boolean().optional(), daysBefore: z.number().int().min(0).max(14).optional() })
      .optional(),
    overdue: z.object({ enabled: z.boolean().optional() }).optional(),
    cashGap: z
      .object({ enabled: z.boolean().optional(), daysAhead: z.number().int().min(1).max(30).optional() })
      .optional(),
    credit: z.object({ enabled: z.boolean().optional() }).optional(),
    ownership: z.object({ enabled: z.boolean().optional() }).optional(),
    portfolioDeleted: z.object({ enabled: z.boolean().optional() }).optional(),
  })
  .optional();
