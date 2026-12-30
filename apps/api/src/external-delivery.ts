import { createHash } from 'node:crypto';
import type { Prisma } from './generated/prisma/client.js';
import { notificationRules, type NotificationContext } from './notification-rules.js';
import { activityDeliveryRule } from './activity-delivery.js';
import { enqueueExternalSignal, type ExternalSignal } from './email-policy.js';
import { smtp, validAddress } from './email-transport.js';
import { botToken } from './telegram-config.js';
import { vapid, liveSession } from './web-push-store.js';
import { accessible } from './portfolio-access.js';
import { recordAttempt } from './notification-deliveries.js';

type Tx = Prisma.TransactionClient;
export function eventUuid(...parts: string[]) {
  const hash = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '8' + hash.slice(13, 16),
    'a' + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join('-');
}
export async function channels(tx: Tx, userId: string) {
  const user = await tx.user.findFirst({
    where: { id: userId, status: 'ACTIVE' },
    select: {
      email: true,
      emailBinding: { select: { verifiedId: true } },
      telegramAccount: { select: { botState: true } },
      pushSubscriptions: {
        where: { state: 'active', session: liveSession(userId, new Date()) },
        take: 1,
        select: { id: true },
      },
    },
  });
  return {
    telegram: { available: !!botToken(), connected: user?.telegramAccount?.botState === 'OK' },
    email: {
      available: !!smtp(process.env) && validAddress(user?.email ?? null),
      connected: !!user?.emailBinding?.verifiedId,
    },
    push: { available: !!vapid(), connected: !!user?.pushSubscriptions.length },
  };
}

export async function enqueuePersonal(
  tx: Tx,
  context: NotificationContext,
  input: Omit<ExternalSignal, 'sourceVersion' | 'occurredAt'>,
  candidate?: Parameters<typeof activityDeliveryRule>[1],
) {
  const { userId, type } = input;
  if (!context.preferences.some((p) => p.scope.channel && ['telegram', 'email', 'push'].includes(p.scope.channel)))
    return;
  if (
    input.portfolioId &&
    !(await tx.portfolio.findFirst({
      where: {
        id: input.portfolioId,
        ...accessible(userId),
        archived: type === 'portfolioArchived',
        ...(type === 'ownership' && { ownerId: userId }),
      },
      select: { id: true },
    }))
  )
    return;
  const ctx = { ...context, ...(await channels(tx, userId)) };
  for (const channel of ['email', 'push', 'telegram'] as const) {
    // Подписки Telegram на передачу и удаление уже обрабатывает portfolio-notifications.
    if (channel === 'telegram' && (type === 'ownership' || type === 'portfolioDeleted')) continue;
    if (
      candidate
        ? !activityDeliveryRule(ctx, candidate, channel, true)
        : notificationRules(ctx)
            .resolve(type, channel)
            .reasons.some((r) => r !== 'paused' && r !== 'quietHours')
    )
      continue;
    await enqueueExternalSignal(tx, { ...input, channel, sourceVersion: 1, occurredAt: context.now });
  }
}

// Захваченная транспортом попытка должна получить квитанцию, даже если источник исчез.
export async function cancelJobs(tx: Tx, where: Prisma.ChannelDeliveryWhereInput) {
  const cancelled = await tx.channelDelivery.updateManyAndReturn({
    where: { ...where, claimed: false, state: { in: ['pending', 'processing'] } },
    data: { state: 'cancelled' },
    select: { id: true, userId: true, attempt: true, channel: true },
  });
  for (const { id, userId, attempt, channel } of cancelled) {
    if (channel === 'telegram' || channel === 'email' || channel === 'push')
      await recordAttempt(tx, {
        deliveryId: id,
        userId,
        attempt,
        channel,
        status: 'cancelled',
        reason: 'inactive',
        at: new Date(),
      });
  }
}
