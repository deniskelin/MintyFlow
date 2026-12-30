import { z } from 'zod';
import { auditTargetTypes } from './audit-labels.js';
import { confirmBodySchema, deviceBrowsers, devicePlatforms } from './auth.js';
import { dateSchema, idSchema, isoDateTimeSchema, roleSchema } from './primitives.js';

export const adminAuditCategories = [
  'auth',
  'security',
  'admin',
  'profile',
  'portfolio',
  'accounts',
  'sharing',
  'operations',
  'series',
  'credit',
  'calendar',
  'exchange',
  'telegram',
  'data',
] as const;
export const adminAuditCategorySchema = z.enum(adminAuditCategories);
export type AdminAuditCategory = z.infer<typeof adminAuditCategorySchema>;

export const userStatusSchema = z.enum(['ACTIVE', 'BLOCKED']);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const botStates = ['UNKNOWN', 'OK', 'BLOCKED', 'FAILED'] as const;
export const botStateSchema = z.enum(botStates);
export type BotState = z.infer<typeof botStateSchema>;

export const auditResultSchema = z.enum(['SUCCESS', 'FAILED', 'DENIED']);
export type AuditResult = z.infer<typeof auditResultSchema>;

export const adminPortfolioStatusSchema = z.enum(['ACTIVE', 'ARCHIVED', 'TRASHED']);
export type AdminPortfolioStatus = z.infer<typeof adminPortfolioStatusSchema>;

export const adminStatusFilterSchema = z.enum(['ALL', 'ACTIVE', 'BLOCKED']);
export const adminRoleFilterSchema = z.enum(['ALL', 'ADMIN', 'USER']);
export const adminTelegramFilterSchema = z.enum(['ALL', 'LINKED', 'UNLINKED']);
export const adminBotFilterSchema = z.enum(['ALL', ...botStates]);

export const auditDeviceFilterSchema = z.union([
  idSchema,
  z.literal('none'),
  z.literal('forgotten'),
  z.literal(''),
]);
export type AuditDeviceFilter = z.infer<typeof auditDeviceFilterSchema>;

export const auditMatchModeSchema = z.enum(['any', 'all']);
export type AuditMatchMode = z.infer<typeof auditMatchModeSchema>;

function csvField<T extends z.ZodType<string>>(item: T, max: number) {
  return z
    .string()
    .max(max)
    .refine(
      (value) => value === '' || value.split(',').every((part) => part.length > 0 && item.safeParse(part).success),
    );
}

export const auditActorTokenSchema = z
  .string()
  .regex(/^(?:self|admins|system|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/);
export type AuditActorToken = z.infer<typeof auditActorTokenSchema>;
export const auditTargetTypeSchema = z.enum(
  Object.keys(auditTargetTypes) as [keyof typeof auditTargetTypes, ...(keyof typeof auditTargetTypes)[]],
);

export const auditQuerySchema = z.object({
  page: z.string().regex(/^\d+$/).optional(),
  limit: z.string().regex(/^\d+$/).optional(),
  category: csvField(adminAuditCategorySchema, 1000).optional(),
  portfolio: csvField(idSchema, 4000).optional(),
  device: csvField(auditDeviceFilterSchema, 4000).optional(),
  result: csvField(auditResultSchema, 200).optional(),
  actor: csvField(auditActorTokenSchema, 4000).optional(),
  targetType: csvField(auditTargetTypeSchema, 4000).optional(),
  q: z.string().max(200).optional(),
  categoryMatch: auditMatchModeSchema.optional(),
  portfolioMatch: auditMatchModeSchema.optional(),
  deviceMatch: auditMatchModeSchema.optional(),
  resultMatch: auditMatchModeSchema.optional(),
  from: z.union([dateSchema, z.literal('')]).optional(),
  to: z.union([dateSchema, z.literal('')]).optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditExportFormatSchema = z.enum(['csv', 'json']);
export const auditExportQuerySchema = auditQuerySchema.omit({ page: true, limit: true }).extend({
  format: auditExportFormatSchema,
});
export type AuditExportQuery = z.infer<typeof auditExportQuerySchema>;

export const adminUsersQuerySchema = z.object({
  query: z.string().max(100).optional(),
  status: adminStatusFilterSchema.optional(),
  role: adminRoleFilterSchema.optional(),
  telegram: adminTelegramFilterSchema.optional(),
  botState: adminBotFilterSchema.optional(),
  page: z.string().regex(/^\d+$/).optional(),
  limit: z.string().regex(/^\d+$/).optional(),
});
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;

export const adminTelegramAccountSchema = z.object({
  linked: z.literal(true),
  telegramId: z.string(),
  chatId: z.string(),
  username: z.string().nullable(),
  firstName: z.string().nullable(),
  linkedAt: isoDateTimeSchema,
  lastSeenAt: isoDateTimeSchema.nullable(),
  botState: botStateSchema,
  lastBotError: z.string().nullable(),
  lastBotCheckAt: isoDateTimeSchema.nullable(),
  notificationsEnabled: z.boolean(),
});
export type AdminTelegramAccount = z.infer<typeof adminTelegramAccountSchema>;

export const adminUserRowSchema = z.object({
  id: idSchema,
  email: z.string().nullable(),
  status: userStatusSchema,
  isAdmin: z.boolean(),
  createdAt: isoDateTimeSchema,
  blockedAt: isoDateTimeSchema.nullable(),
  blockReason: z.string().nullable(),
  hasPassword: z.boolean(),
  totpEnabled: z.boolean(),
  passkeys: z.number(),
  recoveryCodes: z.number(),
  portfolios: z.number(),
  notificationsEnabled: z.boolean(),
  lastActivityAt: isoDateTimeSchema,
  telegram: adminTelegramAccountSchema.nullable(),
});
export type AdminUserRow = z.infer<typeof adminUserRowSchema>;

export const adminRegistrationSchema = z.object({
  registrationOpen: z.boolean(),
  requiresPassword: z.boolean(),
  totp: z.boolean(),
});
export type AdminRegistration = z.infer<typeof adminRegistrationSchema>;
export const adminUsersPageSchema = adminRegistrationSchema.extend({
  users: z.array(adminUserRowSchema),
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(1),
});
export type AdminUsersPage = z.infer<typeof adminUsersPageSchema>;

export const adminUserDetailSchema = z.object({
  id: idSchema,
  email: z.string().nullable(),
  status: userStatusSchema,
  isAdmin: z.boolean(),
  createdAt: isoDateTimeSchema,
  timezone: z.string(),
  onboarded: z.boolean(),
  blockedAt: isoDateTimeSchema.nullable(),
  blockedBy: idSchema.nullable(),
  blockReason: z.string().nullable(),
  hasPassword: z.boolean(),
  totpEnabled: z.boolean(),
  passkeys: z.number(),
  recoveryCodes: z.number(),
  sessions: z.number(),
  trustedDevices: z.number(),
  passwordResetExpiresAt: isoDateTimeSchema.nullable(),
  notificationsEnabled: z.boolean(),
  telegramNotificationsEnabled: z.boolean(),
});
export type AdminUserDetailUser = z.infer<typeof adminUserDetailSchema>;

export const adminUserPortfolioSchema = z.object({
  id: idSchema,
  name: z.string(),
  ownerId: idSchema,
  owner: z.object({ id: idSchema, email: z.string().nullable() }),
  role: roleSchema,
  status: adminPortfolioStatusSchema,
  purgeAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  members: z.number(),
});
export type AdminUserPortfolio = z.infer<typeof adminUserPortfolioSchema>;

export const adminUserDetailResponseSchema = z.object({
  user: adminUserDetailSchema,
  telegram: adminTelegramAccountSchema.nullable(),
  portfolios: z.array(adminUserPortfolioSchema),
});
export type AdminUserDetailResponse = z.infer<typeof adminUserDetailResponseSchema>;

export const auditDeviceSchema = z.object({
  id: idSchema,
  platform: z.enum(devicePlatforms),
  browser: z.enum(deviceBrowsers),
  name: z.string().nullable(),
  forgotten: z.boolean(),
});
export type AuditDevice = z.infer<typeof auditDeviceSchema>;

export const auditEventSchema = z.object({
  id: z.string(),
  createdAt: isoDateTimeSchema,
  actorId: idSchema.nullable(),
  actorLabel: z.string(),
  category: z.string(),
  action: z.string(),
  targetUserId: idSchema.nullable(),
  portfolioIds: z.array(idSchema),
  entityId: z.string().nullable(),
  result: auditResultSchema,
  metadata: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  deviceId: idSchema.nullable(),
  device: auditDeviceSchema.nullable(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

export const auditRangeSchema = z.object({
  from: dateSchema,
  to: dateSchema,
});
export type AuditRange = z.infer<typeof auditRangeSchema>;

export const auditFilterOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type AuditFilterOption = z.infer<typeof auditFilterOptionSchema>;

export const auditPageSchema = z.object({
  events: z.array(auditEventSchema),
  devices: z.array(auditDeviceSchema),
  actors: z.array(auditFilterOptionSchema),
  targetTypes: z.array(auditFilterOptionSchema),
  retentionDays: z.number().int().positive().nullable(),
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(1),
  availableRange: auditRangeSchema.nullable(),
  fullRange: auditRangeSchema.nullable(),
});
export type AuditPage = z.infer<typeof auditPageSchema>;

export const auditPortfolioSchema = z.object({
  id: idSchema,
  name: z.string(),
  archived: z.boolean(),
});
export type AuditPortfolio = z.infer<typeof auditPortfolioSchema>;

export const auditOwnResponseSchema = auditPageSchema.extend({
  portfolios: z.array(auditPortfolioSchema),
});
export type AuditOwnResponse = z.infer<typeof auditOwnResponseSchema>;

export const adminBlockInputSchema = confirmBodySchema.extend({
  reason: z.string().min(1).max(500),
});
export type AdminBlockInput = z.infer<typeof adminBlockInputSchema>;

export const adminRoleChangeInputSchema = confirmBodySchema.extend({
  admin: z.boolean(),
});
export type AdminRoleChangeInput = z.infer<typeof adminRoleChangeInputSchema>;

export const adminRegistrationInputSchema = confirmBodySchema.extend({
  open: z.boolean(),
});
export type AdminRegistrationInput = z.infer<typeof adminRegistrationInputSchema>;

export const adminResetPasswordResponseSchema = z.object({
  token: z.string(),
  expiresAt: isoDateTimeSchema,
});
export type AdminResetPasswordResponse = z.infer<typeof adminResetPasswordResponseSchema>;

export const adminTestTelegramResponseSchema = z.object({
  queued: z.boolean(),
});
export type AdminTestTelegramResponse = z.infer<typeof adminTestTelegramResponseSchema>;
