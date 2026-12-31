import {
  notificationScheduleSchema,
  notificationSubscriptionsSchema,
  type NotificationSubscriptions,
} from '@mintyflow/contracts';
import { z } from 'zod';
import { subscribed } from './notification-schedule.js';

const topics: Record<keyof NotificationSubscriptions, string> = {
  features: 'Новые функции',
  changes: 'Изменения интерфейса и поведения',
  maintenance: 'Плановые работы',
  recommendations: 'Рекомендации',
};
const reference = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/)
    .max(128),
  topic: notificationSubscriptionsSchema.keyof(),
});
const plainText = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !/[<>\p{Cc}\p{Cf}]|\w+:\/\/|www\./iu.test(value));
const announcement = reference.extend({
  publishedAt: z.iso.datetime(),
  title: plainText.max(512),
  description: plainText.max(2048),
});
export type NewsAnnouncement = z.infer<typeof announcement>;

// Только проверенные тексты релиза. Идентификаторы не переиспользуем.
// Удаление записи из каталога отзывает и её описание в центре.
export const newsCatalogSchema = announcement
  .array()
  .refine((entries) => new Set(entries.map((item) => item.id)).size === entries.length);
export const newsCatalog: readonly NewsAnnouncement[] = newsCatalogSchema.parse([]);

export function newsContent(signal: unknown, schedule: unknown, catalog = newsCatalog) {
  const ref = reference.safeParse(signal);
  const current = notificationScheduleSchema.safeParse(schedule);
  if (!ref.success || !current.success || !subscribed(current.data, ref.data.topic)) return null;
  const item = announcement.safeParse(catalog.find((entry) => entry.id === ref.data.id));
  if (!item.success || item.data.topic !== ref.data.topic) return null;
  return {
    title: item.data.title,
    message: item.data.description,
    subscriptionReason: 'Вы подписаны на тему «' + topics[item.data.topic] + '»',
  };
}
