import type { Database } from './database.js';
import type { EmailStore } from './email.js';
import { authorize, claim, lockRecipient } from './email-policy.js';

export function emailStore(db: Database): EmailStore {
  return {
    locked: (userId, run) =>
      db.$transaction(async (tx) => {
        await lockRecipient(tx, userId);
        const {
          email,
          status,
          timezone,
          emailBinding: b,
        } = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { email: true, status: true, timezone: true, emailBinding: true },
        });
        const address = email ?? '';
        return run({
          active: status === 'ACTIVE',
          address: email,
          timezone,
          state: {
            verified: b?.verifiedId ? { id: b.verifiedId, address } : null,
            pending:
              b?.pendingId && b.hash && b.expires
                ? { id: b.pendingId, address, hash: b.hash, expires: b.expires, attempts: b.attempts }
                : null,
            requestedAt: b?.requestedAt ?? null,
            testedAt: b?.testedAt ?? null,
          },
          async save({ pending, verified, requestedAt, testedAt }) {
            const data = {
              pendingId: pending?.id ?? null,
              hash: pending?.hash ?? null,
              expires: pending?.expires ?? null,
              attempts: pending?.attempts ?? 0,
              verifiedId: verified?.id ?? null,
              verifiedAt: verified ? (verified.id === b?.verifiedId ? b.verifiedAt : new Date()) : null,
              requestedAt,
              testedAt,
            };
            await tx.emailBinding.upsert({ where: { userId }, create: { userId, ...data }, update: data });
          },
          async resolve(input, now) {
            const result = await authorize(tx, input.deliveryId, now);
            if (
              result &&
              result !== 'later' &&
              result.channel === 'email' &&
              result.job.userId === userId &&
              result.job.bindingId === input.bindingId &&
              result.type === input.type &&
              result.job.portfolioId === input.portfolioId &&
              (await claim(tx, input.deliveryId, result.job.attempt))
            )
              return { authorized: true, current: true, mode: 'immediate', values: result.values };
            return { authorized: false, current: false, mode: 'off', values: {} };
          },
          async reserve({ deliveryId, portfolioId, type }, day) {
            return !!(
              await tx.emailReservation.createMany({
                data: [{ deliveryId, userId, type, scope: portfolioId ?? '', day }],
                skipDuplicates: true,
              })
            ).count;
          },
        });
      }),
    async release(deliveryId) {
      await db.emailReservation.deleteMany({ where: { deliveryId } });
    },
  };
}
