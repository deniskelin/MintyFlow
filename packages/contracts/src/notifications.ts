export * from './financial-notifications.js';
import {
  financialFields,
  financialCategories,
  financialEventSchema,
  financialSignalSchema,
} from './financial-notifications.js';
import { activityTypes, activityCategories, activityPreferences } from './activity-notifications.js';
import { z } from 'zod';
import {
  notificationDeliverySchema,
  notificationDigestsSchema,
  notificationGroupingSchema,
  notificationProfileSchema,
  notificationQuietExitSchema,
  notificationSubscriptionsSchema,
} from './notification-schedule.js';
import { clockSchema, dateSchema, idSchema, notificationEventsSchema, unsignedMoneySchema } from './primitives.js';

export const telegramNotificationTypes = notificationEventsSchema.keyof();
export const notificationTypeSchema = telegramNotificationTypes
  .or(financialEventSchema)
  .or(activityTypes)
  .or(z.enum(['dueToday', 'assigned', 'invitation', 'roleChanged', 'accessRevoked', 'digest', 'news']));
export type NotificationType = z.infer<typeof notificationTypeSchema>;
export const notificationCategorySchema = z.enum([
  'payments',
  'forecast',
  'credit',
  'membership',
  'plan',
  'budget',
  'goals',
  'activity',
  'security',
  'system',
]);
export const notificationCategories = {
  ...financialCategories,
  upcoming: 'payments',
  dueToday: 'payments',
  overdue: 'payments',
  assigned: 'payments',
  cashGap: 'forecast',
  credit: 'credit',
  invitation: 'membership',
  roleChanged: 'membership',
  accessRevoked: 'membership',
  digest: 'system',
  news: 'system',
  ownership: 'membership',
  portfolioDeleted: 'membership',
  ...activityCategories,
} as const satisfies Record<NotificationType, z.infer<typeof notificationCategorySchema>>;

const token = z.string().trim().min(1).max(512);
const version = z.int().nonnegative();
const instant = z.iso.datetime();
const importance = z.enum(['info', 'normal', 'important', 'critical']);
const channel = z.enum(['center', 'toast', 'telegram', 'email', 'push']);
const reason = z.enum([
  'disabled',
  'portfolioDisabled',
  'unavailable',
  'unverified',
  'centerDisabled',
  'paused',
  'quietHours',
  'snoozed',
  'rateLimited',
  'notResponsible',
  'threshold',
  'inactive',
  'noAccess',
]);
const action = z.enum(['open', 'confirm', 'partialPayment', 'accept', 'decline', 'snooze']);
export const notificationSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('payment'), portfolioId: idSchema, occurrenceId: token }),
  z.strictObject({
    kind: z.literal('assignment'),
    portfolioId: idSchema,
    occurrenceId: token,
    assignmentId: token,
  }),
  z.strictObject({ kind: z.literal('gap'), portfolioId: idSchema, episodeId: token }),
  z.strictObject({
    kind: z.literal('credit'),
    portfolioId: idSchema,
    accountId: idSchema,
    reason: token,
    episodeId: token,
  }),
  z.strictObject({ kind: z.literal('membership'), eventId: token }),
]);
export type NotificationSource = z.infer<typeof notificationSourceSchema>;
// Стадия платежа, сумма и дата первого дефицита не меняют ключ карточки.
export function notificationCardKey(source: NotificationSource): string {
  const value = notificationSourceSchema.parse(source);
  return JSON.stringify(value);
}

export const notificationStateSchema = z.strictObject({
  readAt: instant.nullable(),
  saved: z.boolean(),
  status: z.enum(['active', 'completed', 'cancelled', 'stale', 'informational']),
  placement: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('inbox') }),
    z.strictObject({ kind: z.literal('archive') }),
    z.strictObject({ kind: z.literal('snoozed'), until: instant }),
  ]),
});
export const notificationCardSchema = notificationStateSchema
  .extend({
    id: idSchema,
    version,
    type: notificationTypeSchema,
    importance,
    updatedAt: instant,
    title: token,
    message: z.string().max(2048),
    subscriptionReason: token,
    actions: z.array(action),
    requiresAction: z.boolean(),
    portfolioId: idSchema.optional(),
    operationId: idSchema.optional(),
    payerId: idSchema.optional(),
    accountId: idSchema.optional(),
    invitationId: idSchema.optional(),
    date: dateSchema.optional(),
    signal: financialSignalSchema.optional(),
    remaining: unsignedMoneySchema.optional(),
  })
  .refine(
    (c) =>
      !['portfolioDeleted', 'accessRevoked'].includes(c.type) ||
      (!c.signal &&
        !c.portfolioId &&
        !c.operationId &&
        !c.accountId &&
        !c.payerId &&
        !c.invitationId &&
        c.remaining === undefined &&
        !c.actions.length),
  );
export type NotificationCard = z.infer<typeof notificationCardSchema>;
export const notificationFilterSchema = z
  .strictObject({
    section: z.enum(['inbox', 'unread', 'attention', 'snoozed', 'saved', 'archive', 'all']).optional(),
    portfolioId: idSchema.optional(),
    accountId: idSchema.optional(),
    payerId: idSchema.optional(),
    search: z.string().trim().max(120).optional(),
    clearable: z.literal('true').optional(),
    category: notificationCategorySchema.optional(),
    type: notificationTypeSchema.optional(),
    importance: importance.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    read: z.enum(['true', 'false']).optional(),
    requiresAction: z.enum(['true', 'false']).optional(),
  })
  .refine((f) => !f.from || !f.to || f.from <= f.to);
export const notificationQuerySchema = notificationFilterSchema.safeExtend({
  cursor: token.optional(),
  limit: z
    .string()
    .regex(/^(?:[1-9]\d?|100)$/)
    .transform(Number)
    .default(30),
});
export const notificationPageSchema = z.strictObject({
  items: z.array(notificationCardSchema).max(100),
  nextCursor: token.nullable(),
  total: version,
  snapshot: token,
});
export const notificationSummarySchema = z.strictObject({
  unread: version,
  important: version,
  critical: version,
  attention: version,
  version,
});
const targets = z.union([
  z.strictObject({
    items: z
      .array(z.strictObject({ id: idSchema, version }))
      .min(1)
      .max(100)
      .refine((a) => new Set(a.map((i) => i.id)).size === a.length),
  }),
  z.strictObject({ filter: notificationFilterSchema, snapshot: token }),
]);
const base = { requestId: idSchema, targets };
export const notificationCommandSchema = z.discriminatedUnion('command', [
  z.strictObject({ ...base, command: z.literal('snooze'), until: instant }),
  z.strictObject({ ...base, command: z.enum(['read', 'unread', 'save', 'unsave', 'restore', 'archive', 'clear']) }),
]);
export type NotificationCommand = z.infer<typeof notificationCommandSchema>;
export const notificationResultSchema = z.strictObject({
  changed: version,
  skipped: version,
  summary: notificationSummarySchema,
});

const quiet = z.strictObject({ start: clockSchema, end: clockSchema }).refine((q) => q.start !== q.end);
const pause = z.union([instant, z.literal('indefinite')]);
const privacy = z.enum(['minimal', 'standard', 'detailed']);
const mode = z.enum(['immediate', 'off']);
const scope = z
  .strictObject({
    portfolioId: idSchema.optional(),
    category: notificationCategorySchema.optional(),
    type: notificationTypeSchema.optional(),
    channel: channel.optional(),
  })
  .refine((s) => !(s.type && s.category));
export const notificationVacationSchema = z.strictObject({
  until: instant,
  allowedTypes: z.array(notificationTypeSchema).refine((types) => new Set(types).size === types.length),
});
export type NotificationVacation = z.infer<typeof notificationVacationSchema>;
export const notificationScheduleSchema = z
  .strictObject({
    digests: notificationDigestsSchema.nullish(),
    grouping: notificationGroupingSchema.nullish(),
    profile: notificationProfileSchema.nullish(),
    vacation: notificationVacationSchema.nullish(),
    subscriptions: notificationSubscriptionsSchema.nullish(),
    delivery: notificationDeliverySchema.nullish(),
    quietExit: notificationQuietExitSchema.nullish(),
    allowCriticalDuringQuiet: z.boolean().nullish(),
  })
  .refine((schedule) => Object.keys(schedule).length > 0);
export type NotificationSchedule = z.infer<typeof notificationScheduleSchema>;
const values = z.strictObject({
  ...financialFields,
  ...activityPreferences,
  enabled: z.boolean().nullish(),
  mode: mode.nullish(),
  daysBefore: z.int().min(0).max(14).nullish(),
  daysAhead: z.int().min(1).max(30).nullish(),
  dueTime: clockSchema.nullish(),
  onlyAssigned: z.boolean().nullish(),
  quiet: quiet.nullish(),
  weekly: z
    .array(quiet.safeExtend({ day: z.int().min(1).max(7) }))
    .max(28)
    .nullish(),
  historyDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullish(),
  pause: pause.nullish(),
  counter: z.enum(['all', 'important', 'off']).nullish(),
  privacy: privacy.nullish(),
  details: z.array(z.enum(['amount', 'portfolio', 'account', 'operation', 'participant'])).nullish(),
});
export const notificationPreferenceSchema = z
  .strictObject({ scope, values })
  .refine((p) => Object.keys(p.values).length > 0);
export const notificationSettingsQuerySchema = z.strictObject({ portfolioId: idSchema.optional() });
export const notificationSettingsPatchSchema = z
  .strictObject({
    version,
    changes: z.array(notificationPreferenceSchema).max(100),
    schedule: notificationScheduleSchema.optional(),
  })
  .refine((patch) => patch.changes.length > 0 || patch.schedule !== undefined);
export const notificationSettingsSchema = z.strictObject({
  version,
  schedule: notificationScheduleSchema.optional(),
  timezone: token,
  catalog: z.array(notificationTypeSchema),
  channels: z.array(
    z.strictObject({ channel, available: z.boolean(), connected: z.boolean(), enabled: z.boolean() }),
  ),
  preferences: z.array(notificationPreferenceSchema),
  effective: z.array(
    z.strictObject({ type: notificationTypeSchema, channel, mode, values, reasons: z.array(reason) }),
  ),
});
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;
export type NotificationSettingsPatch = z.infer<typeof notificationSettingsPatchSchema>;
export const notificationTestInputSchema = z.strictObject({ connectionId: idSchema.optional() });
export const notificationTestResultSchema = z.strictObject({
  id: idSchema,
  status: z.enum(['pending', 'processing', 'accepted', 'cancelled', 'failed', 'unknown']),
});

const externalChannel = z.enum(['telegram', 'email', 'push']);
export const deliveryQuerySchema = z
  .strictObject({
    channel: externalChannel.optional(),
    from: instant.optional(),
    to: instant.optional(),
    cursor: idSchema.optional(),
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.from) < Date.parse(q.to));
export const deliveryAttemptSchema = notificationTestResultSchema.extend({
  channel: externalChannel,
  at: instant,
  reason: z.enum(['blocked', 'rejected', 'retry', 'uncertain', 'inactive', 'unavailable']).nullable(),
});
export type DeliveryAttempt = z.infer<typeof deliveryAttemptSchema>;
export const deliveryPageSchema = z.strictObject({
  items: z.array(deliveryAttemptSchema).max(30),
  nextCursor: idSchema.nullable(),
});
