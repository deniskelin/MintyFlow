import { channelHealth } from './channel-health.js';
import { Injectable, Logger } from '@nestjs/common';
import type { DeliveryAttempt } from '@mintyflow/contracts';
import { Database } from './database.js';
import { emailChannel } from './email.js';
import { smtp } from './email-transport.js';
import { emailStore } from './email-store.js';
import { authorize } from './email-policy.js';
import { createWebPush } from './web-push.js';
import { pushStore, vapid } from './web-push-store.js';
import { recordAttempt } from './notification-deliveries.js';
import { dayMs } from './notification-cards.js';
import type { ChannelDelivery, Prisma } from './generated/prisma/client.js';

export function transports(db: Database) {
  const config = vapid();
  return {
    email: emailChannel(emailStore(db), smtp(process.env)),
    push: createWebPush(pushStore(db, config), config),
  };
}
type Job = ChannelDelivery;
export async function history(
  tx: Prisma.TransactionClient,
  j: Job,
  status: DeliveryAttempt['status'],
  reason: DeliveryAttempt['reason'] = null,
) {
  await recordAttempt(tx, {
    userId: j.userId,
    deliveryId: j.id,
    attempt: j.attempt,
    at: new Date(),
    channel: j.channel === 'telegram' ? 'telegram' : j.channel === 'email' ? 'email' : 'push',
    status,
    reason,
  });
}
export async function finish(tx: Prisma.TransactionClient, j: Job, result: string, retryAfter = 0) {
  const retry = result === 'temporary' && j.attempt < 4;
  const status =
    result === 'accepted' || result === 'unknown'
      ? result
      : ['duplicate', 'cancelled', 'disabled', 'unavailable'].includes(result)
        ? 'cancelled'
        : 'failed';
  const reason =
    status === 'accepted'
      ? null
      : status === 'unknown'
        ? 'uncertain'
        : retry
          ? 'retry'
          : status === 'cancelled'
            ? 'inactive'
            : 'rejected';
  const count = await tx.channelDelivery.updateMany({
    where: { id: j.id, state: 'processing', attempt: j.attempt, reservation: j.reservation },
    data: retry
      ? {
          state: 'pending',
          attempt: { increment: 1 },
          runAt: new Date(
            Date.now() + Math.max(retryAfter * 1000, 60000 * (j.attempt === 1 ? 1 : j.attempt === 2 ? 5 : 30)),
          ),
          claimed: false,
        }
      : { state: status, runAt: new Date() },
  });
  if (!count.count) return;
  await history(tx, j, status, reason);
  if (!retry && (j.channel === 'telegram' || j.channel === 'email' || j.channel === 'push'))
    await channelHealth(tx, j.userId, j.channel, j.id, result, j.type);
  if (retry) await history(tx, { ...j, attempt: j.attempt + 1 }, 'pending');
}

export async function drainChannels(db: Database, channels = transports(db), userId?: string) {
  const now = new Date();
  const jobs = await db.channelDelivery.findMany({
    where: {
      channel: { in: ['email', 'push'] },
      ...(userId && { userId }),
      state: { in: ['pending', 'processing'] },
      runAt: { lte: now },
    },

    orderBy: { runAt: 'asc' },
    take: 50,
  });
  for (const j of jobs) {
    const ready = await db.$transaction(async (tx) => {
      if (j.state === 'processing') {
        // После передачи транспорту повтор опасен. До передачи можно восстановить задание.
        if (j.claimed) await finish(tx, j, 'unknown');
        else
          await tx.channelDelivery.updateMany({
            where: { id: j.id, state: 'processing', attempt: j.attempt, claimed: false, runAt: { lte: now } },
            data: { state: 'pending' },
          });
        return;
      }
      const acquired = await tx.channelDelivery.updateMany({
        where: { id: j.id, state: 'pending', attempt: j.attempt, runAt: { lte: now } },
        data: { state: 'processing', runAt: new Date(Date.now() + 120000) },
      });
      if (!acquired.count) return;
      await history(tx, j, 'pending');
      const decision = await authorize(tx, j.id, new Date());
      if (decision === 'later') {
        await tx.channelDelivery.update({
          where: { id: j.id },
          data: { state: 'pending', runAt: new Date(Date.now() + 60000) },
        });
        return;
      }
      if (!decision) {
        await finish(tx, j, 'cancelled');
        return;
      }
      await history(tx, j, 'processing');
      return { type: decision.type, portfolioId: decision.job.portfolioId, targetId: decision.targetId };
    });
    if (!ready) continue;
    const recipient = j.userId;
    const result =
      j.channel === 'email'
        ? await channels.email.deliver({ ...ready, userId: recipient, bindingId: j.bindingId, deliveryId: j.id })
        : await channels.push.deliver({
            kind: 'notification',
            userId: recipient,
            subscriptionId: j.bindingId,
            version: j.bindingVersion,
            notificationId: ready.targetId,
            attemptId: j.id,
          });
    await db.$transaction((tx) => finish(tx, j, result));
  }
}

@Injectable()
export class ChannelWorker {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private cleanup = 0;
  constructor(private readonly db: Database) {}
  onModuleInit() {
    const channels = transports(this.db);
    const enabled = !!channels.push.publicKey || !!smtp(process.env);
    this.timer = setInterval(() => {
      if (this.busy) return;
      this.busy = true;
      void this.tick(channels, enabled)
        .catch(() => Logger.error('Не удалось обработать очередь уведомлений'))
        .finally(() => {
          this.busy = false;
        });
    }, 15000);
  }
  private async tick(channels: ReturnType<typeof transports>, enabled: boolean) {
    if (Date.now() > this.cleanup) {
      const cutoff = new Date(Date.now() - 30 * dayMs);
      await this.db.channelDelivery.deleteMany({ where: { occurredAt: { lt: cutoff } } });
      await this.db.externalEpisode.deleteMany({ where: { occurredAt: { lt: cutoff } } });
      await this.db.emailReservation.deleteMany({ where: { day: { lt: cutoff.toISOString().slice(0, 10) } } });
      await this.db.pushSubscription.deleteMany({ where: { session: { expiresAt: { lte: new Date() } } } });
      this.cleanup = Date.now() + 3600000;
    }
    if (enabled) await drainChannels(this.db, channels);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
