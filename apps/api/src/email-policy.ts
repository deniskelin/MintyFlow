import {
  dateSchema,
  idSchema,
  notificationPreferenceSchema,
  notificationTypeSchema,
  notificationCategories,
  type NotificationType,
} from '@mintyflow/contracts';
import { z } from 'zod';
import type { Prisma } from './generated/prisma/client.js';
import { visibleCards, dayMs } from './notification-cards.js';
import { notificationRules } from './notification-rules.js';
import { accessible } from './portfolio-access.js';
import { localDate, quietNow } from './timezone.js';

type Tx = Prisma.TransactionClient;
export async function lockRecipient(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR NO KEY UPDATE`;
}

export async function enqueueExternal(tx: Tx, notificationId: string, version: number, occurredAt: Date) {
  await tx.$executeRaw`SELECT enqueue_channels(${notificationId}::uuid,${version}::integer,${occurredAt}::timestamptz)`;
}

const sourceSchema = z.strictObject({
  operationId: idSchema.nullish(),
  accountId: idSchema.nullish(),
  invitationId: idSchema.nullish(),
  date: dateSchema.nullish(),
  assigned: z.boolean().optional(),
});
export type ExternalSignal = {
  userId: string;
  portfolioId: string | null;
  type: NotificationType;
  sourceVersion: number;
  eventId: string;
  occurredAt: Date;
  source: z.infer<typeof sourceSchema>;
};
// Только для события без карточки. Вызывается из транзакции пересчёта с устойчивым UUID эпизода.
export async function enqueueExternalSignal(tx: Tx, input: ExternalSignal) {
  const { userId, portfolioId, type, sourceVersion, eventId, occurredAt } = input;
  if (occurredAt.getTime() <= Date.now() - dayMs || occurredAt.getTime() > Date.now() + 60000) return;
  const signal = sourceSchema.parse(input.source);
  const email = await tx.emailBinding.findFirst({
    where: { userId, verifiedAt: { lte: occurredAt } },
    select: { verifiedId: true },
  });
  const devices = await tx.pushSubscription.findMany({
    where: { userId, state: 'active', connectedAt: { lte: occurredAt } },
    select: { id: true, version: true },
  });
  const bindings = devices.map(({ id, version }) => ({ channel: 'push', bindingId: id, bindingVersion: version }));
  if (email?.verifiedId) bindings.push({ channel: 'email', bindingId: email.verifiedId, bindingVersion: 1 });
  if (bindings.length)
    await tx.channelDelivery.createMany({
      data: bindings.map((binding) => ({
        ...binding,
        userId,
        portfolioId,
        type,
        signal,
        sourceVersion,
        notificationId: idSchema.parse(eventId),
        eventVersion: sourceVersion,
        occurredAt,
        runAt: occurredAt,
      })),
      skipDuplicates: true,
    });
}
async function currentSource(tx: Tx, input: ExternalSignal, now: Date) {
  const { type, userId, portfolioId, source, sourceVersion } = input;
  if (type === 'accessRevoked' || type === 'portfolioDeleted') return !portfolioId;
  if (type === 'invitation')
    return (
      !!source.invitationId &&
      !!(await tx.invitation.findFirst({
        where: {
          id: source.invitationId,
          recipientId: userId,
          expiresAt: { gt: now },
          portfolio: { archived: false, purgeAt: null, ownerId: { not: userId }, members: { none: { userId } } },
        },
        select: { id: true },
      }))
    );
  if (!portfolioId) return false;
  const portfolio = await tx.portfolio.findFirst({
    where: { id: portfolioId, ...accessible(userId), archived: false },
    select: { ownerId: true, notificationJob: { select: { sourceVersion: true, pending: true } } },
  });
  if (!portfolio) return false;
  if (type === 'ownership') return portfolio.ownerId === userId;
  if (type === 'roleChanged') return true;
  if (portfolio.notificationJob?.pending || portfolio.notificationJob?.sourceVersion !== sourceVersion)
    return false;
  if (notificationCategories[type] === 'payments') {
    if (!source.operationId || !source.date) return false;
    return !!(await tx.operation.findFirst({
      where: {
        id: source.operationId,
        portfolioId,
        purgeAt: null,
        suspended: false,
        closed: false,
        cancelled: false,
        due: source.date,
        ...((type === 'assigned' || source.assigned) && { payerId: userId }),
      },
      select: { id: true },
    }));
  }
  if (type === 'credit')
    return (
      !!source.accountId &&
      !!(await tx.account.findFirst({
        where: { id: source.accountId, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
        select: { id: true },
      }))
    );
  return true;
}

export async function authorize(tx: Tx, id: string, now: Date) {
  const job = await tx.channelDelivery.findUnique({
    where: { id },
    include: {
      user: { select: { timezone: true, status: true, notificationSettings: { select: { preferences: true } } } },
      notification: {
        include: {
          portfolio: { select: { ownerId: true, notificationJob: { select: { pending: true } } } },
          events: { orderBy: { version: 'desc' }, take: 1 },
        },
      },
    },
  });
  if (
    !job ||
    job.state !== 'processing' ||
    job.claimed ||
    job.occurredAt.getTime() <= now.getTime() - dayMs ||
    job.user.status !== 'ACTIVE'
  )
    return null;
  const n = job.notification;
  const event = n?.events[0];
  if (
    n &&
    ((n.type === 'ownership' && n.portfolio?.ownerId !== job.userId) ||
      n.userId !== job.userId ||
      n.portfolioId !== job.portfolioId ||
      n.type !== job.type ||
      n.sourceVersion !== job.sourceVersion ||
      n.placement !== 'inbox' ||
      !['active', 'informational'].includes(n.status) ||
      (event &&
        (event.version > job.eventVersion ||
          (event.version === job.eventVersion && event.expiresAt && event.expiresAt <= now))))
  )
    return null;
  const type = notificationTypeSchema.parse(job.type);
  const { timezone } = job.user;
  const source = n ?? sourceSchema.parse(job.signal);
  const day = localDate(now, timezone);
  const days = source.date ? (Date.parse(source.date) - Date.parse(day)) / dayMs : undefined;
  if ((type === 'dueToday' && days !== 0) || (type === 'overdue' && (days === undefined || days >= 0))) return null;
  const channel = job.channel === 'email' ? 'email' : 'push';
  const rule = notificationRules({
    now,
    timezone,
    assignedToRecipient: !!source.assigned,
    ...(days !== undefined && { daysUntil: days }),
    ...(job.portfolioId && { portfolioId: job.portfolioId }),
    [channel]: { available: true, connected: true },
    preferences: notificationPreferenceSchema.array().parse(job.user.notificationSettings?.preferences ?? []),
  }).resolve(type, channel);
  if (rule.reasons.some((r) => r !== 'paused' && r !== 'quietHours')) return null;
  if (type === 'cashGap' && days !== undefined && days > (rule.values.daysAhead ?? 7)) return null;
  if (
    rule.mode === 'off' ||
    (type === 'dueToday' && quietNow(now, timezone, '00:00', rule.values.dueTime ?? '09:00')) ||
    (n?.portfolio?.notificationJob?.pending && notificationCategories[type] !== 'membership')
  )
    return 'later';
  if (n) {
    const [card] = await visibleCards(tx, n.userId, now, { id: n.id, version: n.version });
    if (!card) return null;
  } else if (!(await currentSource(tx, { ...job, type, eventId: job.notificationId, source }, now))) return null;
  return { job, type, values: rule.values, channel };
}

export async function claim(tx: Tx, id: string, attempt: number) {
  return (
    (
      await tx.channelDelivery.updateMany({
        where: { id, attempt, state: 'processing', claimed: false },
        data: { claimed: true },
      })
    ).count === 1
  );
}
