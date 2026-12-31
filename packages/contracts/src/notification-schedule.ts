import { z } from 'zod';
import { clockSchema, idSchema } from './primitives.js';

export const notificationScheduleChannelSchema = z.enum(['center', 'email', 'push']);
export const notificationDigestSectionSchema = z.enum([
  'today',
  'tomorrow',
  'week',
  'income',
  'expenses',
  'debts',
  'risks',
  'budgets',
  'goals',
]);

function unique(items: string[]) {
  return new Set(items).size === items.length;
}

const digestFields = {
  time: clockSchema,
  channels: z.array(notificationScheduleChannelSchema).min(1).max(3).refine(unique),
  // Пустой список охватывает все доступные активные портфели.
  portfolioIds: z
    .array(idSchema)
    .max(100)
    .refine((ids) => unique(ids.map((id) => id.toLowerCase()))),
  sections: z.array(notificationDigestSectionSchema).min(1).max(9).refine(unique),
  splitByPortfolio: z.boolean(),
  skipEmpty: z.boolean().default(true),
};
export const notificationDigestSchema = z.discriminatedUnion('frequency', [
  z.strictObject({ ...digestFields, frequency: z.literal('daily') }),
  z.strictObject({ ...digestFields, frequency: z.literal('weekly'), day: z.int().min(1).max(7) }),
  z.strictObject({ ...digestFields, frequency: z.literal('monthly'), day: z.int().min(1).max(31) }),
]);
export const notificationDigestsSchema = z
  .array(notificationDigestSchema)
  .max(3)
  .refine((items) => unique(items.map((item) => item.frequency)));

export const notificationStageSchema = z.strictObject({
  channel: notificationScheduleChannelSchema,
  delayMinutes: z.int().min(0).max(1440),
  condition: z.enum(['unread', 'importanceIncreased']),
});
const stages = z
  .array(notificationStageSchema)
  .min(1)
  .max(3)
  .refine(
    (items) =>
      unique(items.map((item) => item.channel)) &&
      items.every((item, index) => !index || item.delayMinutes > items[index - 1]!.delayMinutes),
  );
export const notificationDeliverySchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('parallel') }),
  z.strictObject({ mode: z.literal('sequential'), stages }),
]);
export const defaultNotificationDelivery = { mode: 'parallel' } as const satisfies NotificationDelivery;
export const notificationGroupingSchema = z.strictObject({ enabled: z.boolean(), windowMinutes: z.literal(15) });
export const notificationProfileSchema = z.enum([
  'recommended',
  'minimal',
  'financialControl',
  'family',
  'dailyDigest',
  'maximum',
  'custom',
]);
export const notificationSubscriptionsSchema = z.strictObject({
  features: z.boolean(),
  changes: z.boolean(),
  maintenance: z.boolean(),
  recommendations: z.boolean(),
});
export const notificationQuietExitSchema = z.enum(['digest', 'individual', 'skip']);

export type NotificationScheduleChannel = z.infer<typeof notificationScheduleChannelSchema>;
export type NotificationDigestSection = z.infer<typeof notificationDigestSectionSchema>;
export type NotificationDigest = z.infer<typeof notificationDigestSchema>;
export type NotificationDigests = z.infer<typeof notificationDigestsSchema>;
export type NotificationStage = z.infer<typeof notificationStageSchema>;
export type NotificationDelivery = z.infer<typeof notificationDeliverySchema>;
export type NotificationGrouping = z.infer<typeof notificationGroupingSchema>;
export type NotificationProfile = z.infer<typeof notificationProfileSchema>;
export type NotificationSubscriptions = z.infer<typeof notificationSubscriptionsSchema>;
export type NotificationQuietExit = z.infer<typeof notificationQuietExitSchema>;
