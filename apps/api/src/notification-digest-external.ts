import { idSchema, notificationPreferenceSchema } from '@mintyflow/contracts';
import { z } from 'zod';
import { eventUuid } from './external-delivery.js';
import type { ChannelDelivery, Prisma } from './generated/prisma/client.js';
import { readDigestForDelivery, type DigestReference } from './notification-digest-store.js';
import { notificationRules } from './notification-rules.js';
import { readSchedule } from './notification-stages.js';

type Tx = Prisma.TransactionClient;
const reference = z.strictObject({ intervalId: idSchema, key: z.string() });

export async function publishExternalDigest(tx: Tx, ref: DigestReference): Promise<void> {
  const { channel, userId, portfolioId, intervalId, key } = ref;
  if (channel === 'center') return;
  const { scheduledAt: occurredAt } = await tx.notificationDigestInterval.findUniqueOrThrow({
    where: { id: intervalId, userId },
    select: { scheduledAt: true },
  });
  const bindings =
    channel === 'email'
      ? (
          await tx.emailBinding.findMany({
            where: { userId, verifiedAt: { lte: occurredAt }, verifiedId: { not: null } },
            select: { verifiedId: true },
          })
        ).map(({ verifiedId }) => ({ bindingId: verifiedId!, bindingVersion: 1 }))
      : (
          await tx.pushSubscription.findMany({
            where: { userId, state: 'active', connectedAt: { lte: occurredAt } },
            select: { id: true, version: true },
          })
        ).map(({ id, version }) => ({ bindingId: id, bindingVersion: version }));
  if (!bindings.length) return;
  await tx.channelDelivery.createMany({
    data: bindings.map((binding) => ({
      ...binding,
      channel,
      userId,
      portfolioId,
      occurredAt,
      runAt: occurredAt,
      notificationId: eventUuid(key),
      eventVersion: 1,
      sourceVersion: 1,
      type: 'digest',
      signal: { intervalId, key },
    })),
    skipDuplicates: true,
  });
}

export async function postpone(tx: Tx, job: ChannelDelivery, runAt: Date, quietSince?: string) {
  const source = job.signal && typeof job.signal === 'object' && !Array.isArray(job.signal) ? job.signal : {};
  await tx.channelDelivery.updateMany({
    where: { id: job.id, state: 'processing', attempt: job.attempt, claimed: false },
    data: { state: 'pending', runAt, ...(quietSince && { signal: { ...source, quietSince } }) },
  });
  return 'later' as const;
}

export async function authorizeDigest(
  tx: Tx,
  job: ChannelDelivery,
  now: Date,
  timezone: string,
  settings: { preferences: Prisma.JsonValue; schedule: Prisma.JsonValue } | null,
) {
  const { channel, userId, portfolioId } = job;
  const parsed = reference.safeParse(job.signal);
  if (!settings || job.cardId || (channel !== 'email' && channel !== 'push') || !parsed.success) return null;
  const digest = await readDigestForDelivery(tx, { userId, portfolioId, channel, ...parsed.data });
  if (
    !digest ||
    eventUuid(digest.key) !== job.notificationId ||
    now < digest.interval.scheduledAt ||
    now >= digest.interval.nextAt
  )
    return null;
  const schedule = readSchedule(settings.schedule);
  const preferences = notificationPreferenceSchema.array().parse(settings.preferences);
  const resolve = (id: string | null) =>
    notificationRules({
      now,
      timezone,
      schedule,
      preferences,
      ...(id && { portfolioId: id }),
      [channel]: { available: true, connected: true },
    }).resolve('digest', channel);
  const rule = resolve(portfolioId);
  const rules = [rule];
  if (!portfolioId) {
    for (const id of new Set(digest.items.map((item) => item.portfolioId))) rules.push(resolve(id));
  }
  const reasons = rules.flatMap((r) => r.reasons);
  if (reasons.some((r) => r !== 'paused' && r !== 'quietHours')) return null;
  if (reasons.includes('quietHours') && schedule.quietExit === 'skip') return null;
  if (reasons.length) return postpone(tx, job, new Date(+now + 60000));
  if (rules.some((r) => r.values.privacy === 'minimal')) rule.values.privacy = 'minimal';
  return rule.values;
}

// Обе привязки повторяют authorize под блокировкой получателя. Первый ещё актуальный
// источник представляет всю группу. После неопределённого ответа повтор запрещён.
export async function quietSummary(tx: Tx, job: ChannelDelivery, quietSince: string) {
  const prior = await tx.channelDelivery.findFirst({
    where: {
      userId: job.userId,
      channel: job.channel,
      bindingId: job.bindingId,
      claimed: true,
      state: { in: ['processing', 'accepted', 'unknown'] },
      runAt: { gte: new Date(quietSince) },
      signal: { path: ['quietSummary'], equals: true },
    },
    select: { id: true },
  });
  if (prior) return false;
  const source = job.signal && typeof job.signal === 'object' && !Array.isArray(job.signal) ? job.signal : {};
  await tx.channelDelivery.updateMany({
    where: { id: job.id, attempt: job.attempt, state: 'processing', claimed: false },
    data: { signal: { ...source, quietSummary: true } },
  });
  return true;
}
