import { z } from 'zod';
import { idSchema, isoDateTimeSchema, moneySchema } from './primitives.js';

export const envelopeMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const envelopeAmountSchema = z.string().regex(/^[1-9]\d{0,17}$/);

export const rolloverSchema = z.enum(['RETURN', 'CARRY', 'CAP']);
export const envelopeSchema = z.object({
  rollover: rolloverSchema.optional(),
  deadline: envelopeMonthSchema.nullish(),
  cap: envelopeAmountSchema.nullish(),
  id: idSchema,
  portfolioId: idSchema,
  categoryId: idSchema,
  month: envelopeMonthSchema,
  amount: moneySchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type Envelope = z.infer<typeof envelopeSchema>;

export const envelopeListSchema = z.array(envelopeSchema);

const budgetInput = z.object({
  categoryId: idSchema,
  month: envelopeMonthSchema,
  amount: envelopeAmountSchema,
});
export const envelopeSaveInputSchema = budgetInput
  .extend({
    rollover: rolloverSchema.optional(),
    deadline: envelopeMonthSchema.optional(),
    cap: envelopeAmountSchema.optional(),
  })
  .refine((row) => !row.deadline || (row.deadline >= row.month && (!row.rollover || row.rollover === 'RETURN')))
  .refine((row) => (row.rollover === 'CAP') === (row.cap !== undefined));
export type EnvelopeSaveInput = z.infer<typeof envelopeSaveInputSchema>;

export const envelopeTemplateSchema = z.array(budgetInput.omit({ month: true })).max(500);
export const envelopeBatchSchema = z.object({
  month: envelopeMonthSchema,
  template: z.boolean(),
  entries: envelopeTemplateSchema.min(1),
});
export type EnvelopeBatch = z.infer<typeof envelopeBatchSchema>;
