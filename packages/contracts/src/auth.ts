import { z } from 'zod';
import { idSchema, isoDateTimeSchema, lowerIdSchema } from './primitives.js';
import { publicUserSchema } from './models.js';

export const DEFAULT_SESSION_MINUTES = 7 * 24 * 60;
export const DEFAULT_TRUST_DAYS = 3650;
export const MAX_TRUST_DAYS = 3650;
export const DEFAULT_DEVICE_IDLE_MINUTES = 240;
export const MAX_DEVICE_IDLE_MINUTES = 7 * 24 * 60;
// Присутствие устройства — отдельный от сеанса heartbeat: «в сети» только пока
// приложение открыто и связь подтверждается свежим сигналом.
export const DEVICE_PRESENCE_HEARTBEAT_MS = 20_000;
export const DEVICE_PRESENCE_TTL_MS = 90_000;

export const devicePlatforms = [
  'PC',
  'iPhone',
  'iPad',
  'Android',
  'Windows',
  'macOS',
  'Linux',
  'Telegram',
  'Other',
] as const;
export const deviceBrowsers = ['Chrome', 'Safari', 'Firefox', 'Edge', 'Yandex', 'Telegram', 'Other'] as const;
export const deviceStatuses = ['online', 'authorized', 'locked', 'offline'] as const;
export type DevicePlatform = (typeof devicePlatforms)[number];
export type DeviceBrowser = (typeof deviceBrowsers)[number];
export type DeviceStatus = (typeof deviceStatuses)[number];

export const grantSchema = z.object({
  user: publicUserSchema,
  expiresAt: isoDateTimeSchema,
  trustedUntil: isoDateTimeSchema.optional(),
  idleMinutes: z.number().optional(),
});
export type GrantResult = z.infer<typeof grantSchema>;

export const sessionSchema = z.union([
  z.object({
    user: publicUserSchema,
    expiresAt: isoDateTimeSchema,
    trustedUntil: isoDateTimeSchema.nullable().optional(),
    idleMinutes: z.number().optional(),
    registrationOpen: z.boolean().optional(),
  }),
  z.object({
    user: z.null(),
    blocked: z.literal(true),
    reason: z.string(),
  }),
  z.object({
    user: z.null(),
    locked: z.literal(true),
    registrationOpen: z.boolean(),
  }),
  z.object({
    user: z.null(),
    locked: z.literal(true).optional(),
    registrationOpen: z.boolean(),
  }),
]);
export type Session = z.infer<typeof sessionSchema>;

const emailInput = z.string().refine((value) => {
  const email = value.trim().toLowerCase();
  return (
    email.length > 0 && email.length <= 254 && !email.includes('\0') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
});
const passwordInput = z.string().refine((value) => [...value].length >= 1 && [...value].length <= 128);

export const registerInputSchema = z.object({
  email: emailInput,
  password: z.string().refine((value) => [...value].length >= 15 && [...value].length <= 128),
  invite: z.string().optional(),
});

export const loginInputSchema = z.object({
  email: emailInput,
  password: passwordInput,
  code: z.string().optional(),
});

export const registerResponseSchema = z.object({
  user: publicUserSchema.extend({ email: z.string() }),
  registrationOpen: z.boolean(),
  expiresAt: isoDateTimeSchema,
});

export const timezoneInputSchema = z.object({ timezone: z.string() });
export const timezoneResponseSchema = z.object({ user: publicUserSchema });

export const passkeyDeviceTypes = ['singleDevice', 'multiDevice'] as const;
export const passkeySchema = z.object({
  id: z.string(),
  rpId: z.string(),
  label: z.string().nullable(),
  aaguid: z.string().nullable(),
  backedUp: z.boolean().nullable(),
  deviceType: z.enum(passkeyDeviceTypes).nullable(),
  transports: z.array(z.string()),
  platform: z.enum(devicePlatforms).nullable(),
  browser: z.enum(deviceBrowsers).nullable(),
  createdAt: isoDateTimeSchema,
  lastUsedAt: isoDateTimeSchema.nullable(),
});
export type Passkey = z.infer<typeof passkeySchema>;

export const securityResponseSchema = z.object({
  keys: z.array(passkeySchema),
  backups: z.number(),
  totp: z.boolean(),
});

export const confirmBodySchema = z.object({
  password: z.string().optional(),
  code: z.string().optional(),
  mode: z.literal('additional').optional(),
});
export const emptyBodySchema = z.object({});
export const totpEnableInputSchema = z.object({ code: z.string() });
export const totpStartResponseSchema = z.object({ uri: z.string(), secret: z.string() });
export const recoveryCodesResponseSchema = z.object({ codes: z.array(z.string()) });
export const resetPasswordInputSchema = z.object({
  token: z.string(),
  newPassword: z.string().refine((value) => [...value].length >= 15 && [...value].length <= 128),
});

export const webAuthnCredentialSchema = z.looseObject({
  id: z.string(),
  rawId: z.string(),
  type: z.string(),
  response: z.looseObject({}),
});
export const registrationOptionsSchema = z.looseObject({
  challenge: z.string(),
  rp: z.looseObject({ name: z.string(), id: z.string() }),
  user: z.looseObject({ id: z.string(), name: z.string() }),
  pubKeyCredParams: z.array(z.unknown()),
  timeout: z.number().optional(),
});
export const authenticationOptionsSchema = z.looseObject({
  challenge: z.string(),
  rpId: z.string(),
  timeout: z.number().optional(),
  userVerification: z.string().optional(),
});
export const passkeyRemoveInputSchema = confirmBodySchema.extend({ id: z.string().optional() });
export const passkeyRenameInputSchema = z.object({
  id: z.string().min(1),
  label: z.string().refine((value) => [...value.trim()].length <= 60 && !/\p{Cc}/u.test(value)),
});

export const securitySettingsSchema = securityResponseSchema;
export type SecuritySettings = z.infer<typeof securitySettingsSchema>;
export const deviceSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  // Совместимость со старым контрактом списка устройств.
  deviceName: z.string().nullable(),
  platform: z.enum(devicePlatforms),
  browser: z.enum(deviceBrowsers),
  ip: z.string().nullable(),
  lastSeenAt: isoDateTimeSchema,
  createdAt: isoDateTimeSchema,
  trustedUntil: isoDateTimeSchema.nullable(),
  idleMinutes: z.number(),
  isCurrent: z.boolean(),
  status: z.enum(deviceStatuses),
  online: z.boolean(),
  authorized: z.boolean(),
  hasPin: z.boolean(),
  trusted: z.boolean(),
  expiresAt: isoDateTimeSchema.nullable(),
});
export type Device = z.infer<typeof deviceSchema>;
export const deviceListSchema = z.object({
  current: idSchema,
  devices: z.array(deviceSchema),
  totp: z.boolean(),
});

export type DeviceList = z.infer<typeof deviceListSchema>;
export const trustDeviceInputSchema = confirmBodySchema.extend({
  name: z.string(),
  days: z.number().int().min(1).max(MAX_TRUST_DAYS).optional(),
  idleMinutes: z.number().int().min(1).max(MAX_DEVICE_IDLE_MINUTES).optional(),
  pin: z.string().regex(/^\d{6}$/),
});
export const updateDeviceInputSchema = confirmBodySchema.extend({
  name: z.string(),
  days: z.number().int().min(1).max(MAX_TRUST_DAYS).optional(),
  idleMinutes: z.number().int().min(1).max(MAX_DEVICE_IDLE_MINUTES).optional(),
});
export const updateDeviceResponseSchema = z.object({
  trustedUntil: isoDateTimeSchema.nullable(),
  idleMinutes: z.number(),
  expiresAt: isoDateTimeSchema,
});
export type UpdateDeviceInput = z.infer<typeof updateDeviceInputSchema>;
export type UpdateDeviceResponse = z.infer<typeof updateDeviceResponseSchema>;
export const trustedSessionSchema = z.object({
  user: publicUserSchema,
  expiresAt: isoDateTimeSchema,
  trustedUntil: isoDateTimeSchema,
  idleMinutes: z.number(),
});
export const unlockInputSchema = z.object({ pin: z.string().regex(/^\d{6}$/) });
export const unlockErrorSchema = z.object({ remaining: z.number() });
export const renewResponseSchema = z.object({ expiresAt: isoDateTimeSchema });
export const devicePresenceInputSchema = z.object({ online: z.boolean() });
export type DevicePresenceInput = z.infer<typeof devicePresenceInputSchema>;
export const revokeDeviceInputSchema = z.object({ id: lowerIdSchema });
export const revokeDeviceSessionsInputSchema = z.union([
  z.object({ id: lowerIdSchema }).strict(),
  z.object({ others: z.literal(true) }).strict(),
]);
export type RevokeDeviceSessionsInput = z.infer<typeof revokeDeviceSessionsInputSchema>;

export const telegramStartResponseSchema = z.object({
  token: z.string(),
  expiresAt: isoDateTimeSchema,
  botUsername: z.string().nullable(),
  deepLink: z.string().nullable(),
});

export const telegramStatusInputSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) });
export const telegramStatusResponseSchema = z.union([
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('blocked'), reason: z.string() }),
  grantSchema.extend({ status: z.literal('approved') }),
]);
export type TelegramStatusResponse = z.infer<typeof telegramStatusResponseSchema>;

export const telegramWebAppInputSchema = z.looseObject({
  initData: z.string(),
  create: z.boolean().optional(),
  invite: z.string().optional(),
});
export const telegramUnlinkedSchema = z.object({
  status: z.literal('unlinked'),
  telegram: z.object({ username: z.string().nullable(), firstName: z.string().nullable() }),
  registrationOpen: z.boolean(),
});
export const telegramWebAppResponseSchema = z.union([telegramUnlinkedSchema, grantSchema]);
export type TelegramWebAppResponse = z.infer<typeof telegramWebAppResponseSchema>;

export const credentialsInputSchema = z.object({
  email: emailInput,
  password: z.string().refine((value) => [...value].length >= 15 && [...value].length <= 128),
});
export const credentialsResponseSchema = z.object({ user: publicUserSchema.extend({ email: z.string() }) });

export const emailChangeRequestInputSchema = z.object({
  email: emailInput,
  password: z.string().optional(),
  code: z.string().optional(),
});
export const emailChangeRequestResponseSchema = z.object({
  email: z.string(),
  status: z.enum(['accepted', 'failed', 'unknown']),
});
export const emailChangeConfirmInputSchema = z.object({ code: z.string().regex(/^\d{8}$/) });
export const emailChangeConfirmResponseSchema = z.object({ user: publicUserSchema.extend({ email: z.string() }) });

export type RegisterInput = z.infer<typeof registerInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type TimezoneInput = z.infer<typeof timezoneInputSchema>;
export type ConfirmBody = z.infer<typeof confirmBodySchema>;
export type TotpEnableInput = z.infer<typeof totpEnableInputSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordInputSchema>;
export type WebAuthnCredential = z.infer<typeof webAuthnCredentialSchema>;
export type PasskeyRemoveInput = z.infer<typeof passkeyRemoveInputSchema>;
export type PasskeyRenameInput = z.infer<typeof passkeyRenameInputSchema>;
export type TrustDeviceInput = z.infer<typeof trustDeviceInputSchema>;
export type UnlockInput = z.infer<typeof unlockInputSchema>;
export type RevokeDeviceInput = z.infer<typeof revokeDeviceInputSchema>;
export type TelegramStatusInput = z.infer<typeof telegramStatusInputSchema>;
export type TelegramWebAppInput = z.infer<typeof telegramWebAppInputSchema>;
export type CredentialsInput = z.infer<typeof credentialsInputSchema>;
export type EmailChangeRequestInput = z.infer<typeof emailChangeRequestInputSchema>;
export type EmailChangeConfirmInput = z.infer<typeof emailChangeConfirmInputSchema>;
