import { createHash, createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthSession } from './access.js';
import type { Database } from './database.js';
import { authorize, claim, lockRecipient } from './email-policy.js';
import { webPushSubscriptionSchema, type WebPushStore, type WebPushConfig } from './web-push.js';
import { localDate } from './timezone.js';

export function vapid(env: NodeJS.ProcessEnv = process.env): WebPushConfig | undefined {
  const {
    MINTYFLOW_WEB_PUSH_VAPID_SUBJECT: subject,
    MINTYFLOW_WEB_PUSH_VAPID_PUBLIC_KEY: publicKey,
    MINTYFLOW_WEB_PUSH_VAPID_PRIVATE_KEY: privateKey,
  } = env;
  if (
    subject &&
    /^(mailto:|https:\/\/)\S+$/.test(subject) &&
    publicKey &&
    /^B[A-P][\w-]{85}$/.test(publicKey) &&
    privateKey &&
    /^[\w-]{43}$/.test(privateKey)
  )
    return { subject, publicKey, privateKey };
  return undefined;
}
export const liveSession = (userId: string, now: Date) => ({
  userId,
  expiresAt: { gt: now },
  user: { status: 'ACTIVE' as const },
  device: { userId, forgottenAt: null },
});
const disabled = { state: 'disabled', material: null, fingerprint: null, version: { increment: 1 } };
function key(config: WebPushConfig) {
  return Buffer.from(hkdfSync('sha256', config.privateKey, '', 'MintyFlow Push subscription', 32));
}
function seal(data: string, config: WebPushConfig, owner: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(config), iv);
  cipher.setAAD(Buffer.from(owner));
  return Buffer.concat([iv, cipher.update(data, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
function open(data: string, config: WebPushConfig, owner: string) {
  const bytes = Buffer.from(data, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(config), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(owner));
  cipher.setAuthTag(bytes.subarray(-16));
  return webPushSubscriptionSchema.parse(
    JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString()),
  );
}
export async function connectPush(
  db: Database,
  { id: sessionId, userId }: Pick<AuthSession, 'id' | 'userId'>,
  input: unknown,
  config: WebPushConfig,
) {
  const subscription = webPushSubscriptionSchema.parse(input);
  const fingerprint = createHash('sha256').update(subscription.endpoint).digest('hex');
  const data = JSON.stringify(subscription);
  await db.$transaction(async (tx) => {
    await lockRecipient(tx, userId);
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${fingerprint},0))`;
    const session = await tx.session.findFirst({
      where: { id: sessionId, ...liveSession(userId, new Date()) },
      select: { deviceId: true },
    });
    if (!session) throw new NotFoundException();
    const old = await tx.pushSubscription.findUnique({ where: { fingerprint } });
    if (old?.sessionId === sessionId && old.userId === userId && old.material) {
      try {
        if (JSON.stringify(open(old.material, config, sessionId)) === data) return;
      } catch {
        /* Новый ключ установки. */
      }
    }
    await tx.pushSubscription.deleteMany({
      where: { OR: [{ fingerprint }, { userId, session: { deviceId: session.deviceId } }] },
    });
    await tx.pushSubscription.create({
      data: { sessionId, userId, fingerprint, name: 'Браузер', material: seal(data, config, sessionId) },
    });
  });
}
export function pushStore(db: Database, config?: WebPushConfig): WebPushStore {
  return {
    async disable({ userId, subscriptionId: id, version }, reason) {
      const count = await db.pushSubscription.updateMany({
        where: { userId, id, version, state: 'active' },
        data: { ...disabled, state: reason === 'expired' ? 'expired' : 'disabled' },
      });
      if (!count.count && reason === 'manual') {
        if (await db.pushSubscription.findFirst({ where: { id, userId } })) throw new ConflictException();
        throw new NotFoundException();
      }
    },
    async disableSession(userId, sessionId) {
      await db.pushSubscription.deleteMany({ where: { userId, sessionId } });
    },
    async claimAuthorized(input) {
      if (!config) return 'cancelled';
      const { userId, subscriptionId: id, version, attemptId } = input;
      return db.$transaction(async (tx) => {
        await lockRecipient(tx, userId);
        const now = new Date();
        const sub = await tx.pushSubscription.findFirst({
          where: { id, userId, version, state: 'active', session: liveSession(userId, now) },
        });
        if (!sub?.material) return 'cancelled' as const;
        if (input.kind === 'test') {
          if (!(await tx.session.findFirst({ where: { id: input.sessionId, ...liveSession(userId, now) } })))
            return 'cancelled' as const;
          const updated = await tx.user.updateMany({
            where: {
              id: userId,
              OR: [{ pushTestedAt: null }, { pushTestedAt: { lte: new Date(now.getTime() - 60000) } }],
            },
            data: { pushTestedAt: now },
          });
          if (!updated.count) return 'rateLimited' as const;
        } else {
          const result = await authorize(tx, attemptId, now);
          if (
            !result ||
            result === 'later' ||
            result.channel !== 'push' ||
            result.job.bindingId !== id ||
            result.job.bindingVersion !== version ||
            result.job.userId !== userId ||
            result.job.notificationId !== input.notificationId
          )
            return 'cancelled' as const;
          const timezone = result.job.user.timezone;
          const earlier = await tx.channelDelivery.findMany({
            where: {
              notificationId: input.notificationId,
              bindingId: id,
              id: { not: attemptId },
              state: { in: ['processing', 'accepted', 'unknown'] },
              claimed: true,
              type: result.type,
              runAt: { gte: new Date(now.getTime() - 26 * 3600000) },
            },
            select: { runAt: true },
          });
          if (earlier.some((e) => localDate(e.runAt, timezone) === localDate(now, timezone)))
            return 'cancelled' as const;
          if (!(await claim(tx, attemptId, result.job.attempt))) return 'cancelled' as const;
        }
        try {
          return open(sub.material, config, sub.sessionId);
        } catch {
          await tx.pushSubscription.updateMany({ where: { id, version }, data: disabled });
          return 'cancelled' as const;
        }
      });
    },
  };
}
