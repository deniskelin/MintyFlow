import { z } from 'zod';
import { notificationEventsInputSchema, notificationEventsSchema } from './primitives.js';
import { idSchema, isoDateTimeSchema, roleSchema } from './primitives.js';

export const telegramConfigSchema = z.object({
  enabled: z.boolean(),
  botUsername: z.string().nullable(),
});

export const telegramSettingsAccountSchema = z.object({
  telegramId: z.string(),
  username: z.string().nullable(),
  firstName: z.string().nullable(),
  linkedAt: isoDateTimeSchema,
});

export const telegramSettingsViewSchema = z.object({
  available: z.boolean(),
  botUsername: z.string().nullable(),
  account: telegramSettingsAccountSchema.nullable(),
  delivery: z.object({
    failed: z.number(),
    lastError: z.string().nullable(),
    lastFailedAt: isoDateTimeSchema.nullable(),
  }),
  settings: z.object({
    enabled: z.boolean(),
    quietStart: z.string().nullable(),
    quietEnd: z.string().nullable(),
    timezone: z.string(),
    events: notificationEventsSchema,
  }),
  eventDefaults: notificationEventsSchema,
  portfolios: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      role: roleSchema,
      enabled: z.boolean(),
      custom: z.boolean(),
      events: notificationEventsSchema,
    }),
  ),
});
export type TelegramSettingsView = z.infer<typeof telegramSettingsViewSchema>;

export const telegramSettingsInputSchema = z.looseObject({
  enabled: z.boolean().optional(),
  quietStart: z.string().nullable().optional(),
  quietEnd: z.string().nullable().optional(),
  timezone: z.string().nullable().optional(),
  events: notificationEventsInputSchema,
});

export const telegramPortfolioSettingsInputSchema = z.looseObject({
  enabled: z.boolean().optional(),
  custom: z.boolean().optional(),
  events: notificationEventsInputSchema,
});

export const telegramLinkTokenSchema = z.object({
  token: z.string(),
  expiresAt: isoDateTimeSchema,
  botUsername: z.string().nullable(),
  deepLink: z.string().nullable(),
});

export const telegramIdentityInputSchema = z.object({
  username: z.string().regex(/^@?[A-Za-z0-9_]{3,64}$/),
  botId: z.string().regex(/^\d{1,20}$/),
});

export const telegramPollInputSchema = z.object({
  reserve: z.boolean().optional(),
  reservation: idSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export const telegramPollResponseSchema = z.object({
  reservations: z.array(idSchema).optional(),
  messages: z.array(
    z.object({
      id: idSchema,
      chatId: z.string(),
      kind: z.string(),
      text: z.string(),
      portfolioId: idSchema.nullable(),
      operationId: idSchema.nullable(),
      confirmable: z.boolean(),
    }),
  ),
});

export const telegramActionInputSchema = z.object({
  telegramId: z.string().regex(/^\d{1,20}$/),
  action: z.enum(['CONFIRM', 'SNOOZE']),
  deliveryId: idSchema,
});
export const telegramActionResponseSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});

export const telegramResultInputSchema = z.object({
  reservation: idSchema.optional(),
  unknown: z.boolean().optional(),
  retryAfter: z.int().positive().optional(),
  id: z.string().regex(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i),
  ok: z.boolean(),
  error: z.string().optional(),
  permanent: z.boolean().optional(),
});

export const telegramInternalLinkInputSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  telegramId: z.string().regex(/^\d{1,20}$/),
  chatId: z.string().regex(/^-?\d{1,20}$/),
  username: z.string().optional(),
  firstName: z.string().optional(),
});
export const telegramInternalLinkResponseSchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: z.enum(['expired', 'taken', 'blocked']), reason: z.string().optional() }),
]);

export const telegramLoginConfirmInputSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  telegramId: z.string().regex(/^\d{1,20}$/),
});
export const telegramLoginConfirmResponseSchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    code: z.enum(['expired', 'not_linked', 'blocked']),
    reason: z.string().optional(),
  }),
]);

export const telegramInternalStatusInputSchema = z.object({
  telegramId: z.string().regex(/^\d{1,20}$/),
});
export const telegramInternalStatusResponseSchema = z.union([
  z.object({ linked: z.literal(false) }),
  z.object({
    linked: z.literal(true),
    label: z.string(),
    notificationsEnabled: z.boolean(),
    blocked: z.boolean(),
    blockReason: z.string().optional(),
  }),
]);

export type TelegramSettingsInput = z.infer<typeof telegramSettingsInputSchema>;
export type TelegramPortfolioSettingsInput = z.infer<typeof telegramPortfolioSettingsInputSchema>;
export type TelegramIdentityInput = z.infer<typeof telegramIdentityInputSchema>;
export type TelegramPollInput = z.infer<typeof telegramPollInputSchema>;
export type TelegramActionInput = z.infer<typeof telegramActionInputSchema>;
export type TelegramResultInput = z.infer<typeof telegramResultInputSchema>;
export type TelegramInternalLinkInput = z.infer<typeof telegramInternalLinkInputSchema>;
export type TelegramLoginConfirmInput = z.infer<typeof telegramLoginConfirmInputSchema>;
export type TelegramInternalStatusInput = z.infer<typeof telegramInternalStatusInputSchema>;
