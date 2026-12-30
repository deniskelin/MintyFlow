import { isDeepStrictEqual } from 'node:util';
import {
  idSchema,
  moneySchema,
  notificationDigestSchema,
  notificationDigestSectionSchema,
  notificationScheduleSchema,
  type NotificationDigest,
  type NotificationScheduleChannel,
} from '@mintyflow/contracts';
import { z } from 'zod';
import type { Prisma } from './generated/prisma/client.js';
import { buildDigests, groupDigestChanges, type DigestChange } from './notification-digest.js';
import { digestAccess, readDigestSource } from './notification-digest-source.js';
import { digestInterval } from './notification-digest-time.js';

type Tx = Prisma.TransactionClient;
export type DigestReference = {
  userId: string;
  intervalId: string;
  channel: NotificationScheduleChannel;
  portfolioId: string | null;
  key: string;
};
// В карточку и очередь передаём только ссылку. Запись должна быть в той же транзакции.
export type DigestPublish = (tx: Tx, ref: DigestReference) => Promise<void>;

const snapshotSchema = z.object({
  options: notificationDigestSchema,
  portfolioIds: z.array(idSchema),
  items: z.array(
    z.object({
      id: z.string(),
      portfolioId: idSchema,
      section: notificationDigestSectionSchema,
      type: z.string(),
      date: z.string().nullable(),
      importance: z.enum(['critical', 'important', 'normal', 'info']),
      money: z.object({ currency: z.string(), minor: moneySchema }).optional(),
    }),
  ),
});

function normalize(rule: NotificationDigest) {
  return { ...rule, portfolioIds: rule.portfolioIds.map((id) => id.toLowerCase()) };
}

export async function collectDigests(tx: Tx, userId: string, now: Date, publish: DigestPublish) {
  const settings = await tx.notificationSettings.findUnique({
    where: { userId, user: { status: 'ACTIVE' } },
    select: { schedule: true, updatedAt: true, user: { select: { timezone: true } } },
  });
  if (!settings) return;
  const parsed = notificationScheduleSchema.safeParse(settings.schedule);
  if (!parsed.success) return;
  const { timezone } = settings.user;
  for (const rule of parsed.data.digests ?? []) {
    const options = normalize(rule);
    const interval = digestInterval(rule, timezone, now);
    // Не отправляем предыдущий выпуск при включении нового расписания.
    if (interval.scheduledAt < settings.updatedAt) continue;
    const { frequency } = rule;
    const slot = { userId, frequency, date: interval.date };
    if (
      await tx.notificationDigestInterval.findUnique({
        where: { userId_frequency_date: slot },
        select: { id: true },
      })
    )
      continue;
    const source = await readDigestSource(tx, { userId, portfolioIds: options.portfolioIds, interval, timezone });
    const digests = buildDigests({ userId, scheduleId: frequency, interval, options, ...source });
    // Храним только выбранные строки, без копий по числу каналов и без готовых итогов.
    const items = digests.filter((d) => d.channel === options.channels[0]).flatMap((d) => d.items);
    const [saved] = await tx.notificationDigestInterval.createManyAndReturn({
      data: [
        {
          userId,
          frequency,
          ...interval,
          snapshot: {
            options,
            portfolioIds: [...source.accessiblePortfolioIds],
            items,
          },
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (!saved) continue;
    for (const { key, channel, portfolioId } of digests)
      await publish(tx, { userId, intervalId: saved.id, channel, portfolioId, key });
  }
}

async function visibleIds(tx: Tx, userId: string, ids: string[]) {
  if (!ids.length) return [];
  const portfolios = await tx.portfolio.findMany({ where: digestAccess(userId, ids), select: { id: true } });
  return portfolios.map((p) => p.id);
}

async function resolveDigest(tx: Tx, ref: DigestReference, delivery: boolean) {
  const { intervalId: id, userId, key, channel, portfolioId } = ref;
  const row = await tx.notificationDigestInterval.findUnique({
    where: { id, userId },
    include: { user: { select: { notificationSettings: { select: { schedule: true } } } } },
  });
  if (!row) return null;
  const { snapshot, frequency, date, from, scheduledAt, nextAt } = row;
  const { options, portfolioIds, items } = snapshotSchema.parse(snapshot);
  if (!options.channels.includes(channel) || options.splitByPortfolio !== (portfolioId !== null)) return null;
  if (delivery) {
    const parsed = notificationScheduleSchema.safeParse(row.user.notificationSettings?.schedule);
    if (!parsed.success || !parsed.data.digests?.some((d) => isDeepStrictEqual(normalize(d), options))) return null;
  }
  const accessiblePortfolioIds = await visibleIds(tx, userId, portfolioIds);
  // После отзыва пересчитываем и состав, и суммы из исходного снимка.
  return (
    buildDigests({
      userId,
      interval: { date, from, scheduledAt, nextAt },
      scheduleId: frequency,
      options: { ...options, channels: [channel] },
      accessiblePortfolioIds,
      items: items.map(({ money, ...item }) =>
        money ? { ...item, money: { ...money, minor: BigInt(money.minor) } } : item,
      ),
    }).find((d) => d.key === key && d.portfolioId === portfolioId) ?? null
  );
}

export function readDigest(tx: Tx, ref: DigestReference) {
  return resolveDigest(tx, ref, false);
}

export function readDigestForDelivery(tx: Tx, ref: DigestReference) {
  return resolveDigest(tx, ref, true);
}

/** На входе события одного получателя после применения его подписок. */
export async function readDigestGroups(tx: Tx, userId: string, changes: readonly DigestChange[]) {
  const settings = await tx.notificationSettings.findUnique({ where: { userId }, select: { schedule: true } });
  const parsed = notificationScheduleSchema.safeParse(settings?.schedule);
  const ids = await visibleIds(tx, userId, [...new Set(changes.map((c) => c.portfolioId))]);
  const groups = groupDigestChanges(changes, ids);
  if (parsed.success && parsed.data.grouping?.enabled) return groups;
  return groups
    .flatMap(({ events }) =>
      events.map((first) => ({
        first,
        events: [first],
        highlights: first.importance === 'critical' || first.importance === 'important' ? [first] : [],
      })),
    )
    .sort((a, b) => a.first.at.getTime() - b.first.at.getTime());
}
