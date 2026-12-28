import { z } from 'zod';
import { idSchema, isoDateTimeSchema, moneySchema } from './primitives.js';

export const envelopeMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const envelopeAmountSchema = z.string().regex(/^[1-9]\d{0,17}$/);

export const envelopeSchema = z.object({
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

export const envelopeSaveInputSchema = z.object({
  categoryId: idSchema,
  month: envelopeMonthSchema,
  amount: envelopeAmountSchema,
});
export type EnvelopeSaveInput = z.infer<typeof envelopeSaveInputSchema>;

export const envelopeTemplateSchema = z.array(envelopeSaveInputSchema.omit({ month: true })).max(500);
export const envelopeBatchSchema = z.object({
  month: envelopeMonthSchema,
  template: z.boolean(),
  entries: envelopeTemplateSchema.min(1),
});
export type EnvelopeBatch = z.infer<typeof envelopeBatchSchema>;
