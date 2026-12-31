import { notificationPreferenceSchema, notificationScheduleSchema } from '@mintyflow/contracts';
import { eventUuid } from './external-delivery.js';
import type { Prisma } from './generated/prisma/client.js';
import { newsCatalog, newsCatalogSchema } from './notification-news.js';
import { subscribed } from './notification-schedule.js';
export async function publishNews(tx: Prisma.TransactionClient, userId: string, now: Date, catalog = newsCatalog) {
  if (!catalog.length) return 0;
  const entries = newsCatalogSchema.parse(catalog);
  await tx.$queryRaw`SELECT "userId" FROM "NotificationSettings" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
  const settings = await tx.notificationSettings.findUnique({
    where: { userId, user: { status: 'ACTIVE' } },
    select: { schedule: true, preferences: true, updatedAt: true, historyDays: true },
  });
  if (!settings) return 0;
  const schedule = notificationScheduleSchema.safeParse(settings.schedule);
  const preferences = notificationPreferenceSchema.array().safeParse(settings.preferences);
  if (!schedule.success || !preferences.success) return 0;
  const { vacation } = schedule.data;
  const center = preferences.data.filter(
    ({ scope }) =>
      !scope.portfolioId && !scope.type && !scope.category && (!scope.channel || scope.channel === 'center'),
  );
  if (center.some(({ values }) => values.enabled === false || values.mode === 'off')) return 0;
  let count = 0;
  for (const { id, topic, publishedAt } of entries) {
    const at = new Date(publishedAt);
    // У тем нет отдельных дат подписки. При изменении настроек не догоняем старые выпуски.
    if (at > now || at < settings.updatedAt || now.getTime() - at.getTime() >= settings.historyDays * 86400000)
      continue;
    if (!subscribed(schedule.data, topic)) continue;
    if (
      vacation &&
      Date.parse(vacation.until) > at.getTime() &&
      !vacation.allowedTypes.some((type: string) => type === 'news')
    )
      continue;
    const cardKey = 'news:' + id;
    // Очистка прочитанного удаляет карточку вместе с событиями. Ключ внутренней
    // команды сохраняется отдельно, чтобы повтор обхода не вернул удалённую новость.
    const requestId = eventUuid('news', userId, id);
    const claimed = await tx.notificationCommand.createMany({
      data: { userId, requestId, digest: cardKey, result: { id }, createdAt: now },
      skipDuplicates: true,
    });
    if (!claimed.count) continue;
    const fields = { type: 'news', status: 'informational', sourceVersion: 1 };
    const [card] = await tx.notification.createManyAndReturn({
      data: { ...fields, userId, cardKey, signal: { id, topic }, importance: 'info', updatedAt: at },
      select: { id: true },
      skipDuplicates: true,
    });
    if (!card) continue;
    await tx.notificationEvent.create({
      data: {
        ...fields,
        notificationId: card.id,
        version: 1,
        source: cardKey,
        occurredAt: at,
        externalManaged: true,
      },
    });
    count++;
  }
  return count;
}
