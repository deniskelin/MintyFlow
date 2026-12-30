import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AuditClient } from './audit.js';
import type { Database } from './database.js';
import { lockRecipient } from './email-policy.js';
import { validAddress, type EmailTransport } from './email-transport.js';
import { Prisma } from './generated/prisma/client.js';
import { auditSecurity } from './security-notifications.js';

const CODE_TTL_MS = 10 * 60_000;
const REQUEST_COOLDOWN_MS = 60_000;
const MAX_ATTEMPTS = 5;

export type EmailChangeRequestResult =
  | { status: 'accepted' | 'failed' | 'unknown'; email: string }
  | 'invalid'
  | 'unavailable'
  | 'rateLimited'
  | 'unchanged'
  | 'taken'
  | 'noEmail'
  | 'inactive';

export type EmailChangeConfirmResult =
  { user: { id: string; email: string; isAdmin: boolean; timezone: string } } | 'invalid' | 'taken' | 'inactive';

function digest(requestId: string, code: string) {
  return createHash('sha256')
    .update(requestId + ':' + code)
    .digest('hex');
}

function sameCode(hash: string, requestId: string, code: string) {
  const expected = Buffer.from(hash, 'hex');
  const actual = Buffer.from(digest(requestId, code), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function recent(requestedAt: Date, now: Date) {
  return now.getTime() - requestedAt.getTime() < REQUEST_COOLDOWN_MS;
}

export function emailChangeService(db: Database, send: EmailTransport | null, clock = () => new Date()) {
  return {
    async request(userId: string, rawEmail: string): Promise<EmailChangeRequestResult> {
      const email = rawEmail.trim().toLowerCase();
      if (!validAddress(email)) return 'invalid';
      if (!send) return 'unavailable';
      const pending = await db.$transaction(async (tx) => {
        await lockRecipient(tx, userId);
        const now = clock();
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { email: true, status: true },
        });
        if (!user || user.status !== 'ACTIVE') return 'inactive' as const;
        if (!user.email) return 'noEmail' as const;
        if (user.email.trim().toLowerCase() === email) return 'unchanged' as const;
        if (
          await tx.user.findFirst({
            where: { email, id: { not: userId } },
            select: { id: true },
          })
        )
          return 'taken' as const;
        const previous = await tx.emailChange.findUnique({
          where: { userId },
          select: { requestedAt: true },
        });
        if (previous && recent(previous.requestedAt, now)) return 'rateLimited' as const;
        const requestId = randomUUID();
        const code = String(randomInt(10000000, 100000000));
        const data = {
          email,
          requestId,
          hash: digest(requestId, code),
          expires: new Date(now.getTime() + CODE_TTL_MS),
          attempts: 0,
          requestedAt: now,
        };
        await tx.emailChange.upsert({
          where: { userId },
          create: { userId, ...data },
          update: data,
        });
        return { requestId, code };
      });
      if (typeof pending === 'string') return pending;
      const outcome = await send(
        email,
        'Код подтверждения смены почты MintyFlow — ' +
          pending.code +
          '. Действует 10 минут. Если вы не запрашивали смену почты, проигнорируйте письмо.',
      ).catch(() => 'unknown' as const);
      if (outcome === 'temporary' || outcome === 'permanent') {
        await db.emailChange.deleteMany({ where: { userId, requestId: pending.requestId } });
        return { status: 'failed', email };
      }
      return { status: outcome === 'accepted' ? 'accepted' : 'unknown', email };
    },

    async confirm(userId: string, code: string, client?: AuditClient): Promise<EmailChangeConfirmResult> {
      try {
        return await db.$transaction(async (tx) => {
          await lockRecipient(tx, userId);
          const now = clock();
          const user = await tx.user.findUnique({
            where: { id: userId },
            select: { status: true },
          });
          if (!user || user.status !== 'ACTIVE') return 'inactive' as const;
          const pending = await tx.emailChange.findUnique({ where: { userId } });
          if (!pending || pending.expires <= now) {
            if (pending) await tx.emailChange.deleteMany({ where: { userId, requestId: pending.requestId } });
            return 'invalid' as const;
          }
          if (!/^\d{8}$/.test(code) || !sameCode(pending.hash, pending.requestId, code)) {
            const attempts = pending.attempts + 1;
            if (attempts >= MAX_ATTEMPTS)
              await tx.emailChange.deleteMany({ where: { userId, requestId: pending.requestId } });
            else
              await tx.emailChange.updateMany({
                where: { userId, requestId: pending.requestId },
                data: { attempts },
              });
            return 'invalid' as const;
          }
          const taken = await tx.user.findFirst({
            where: { email: pending.email, id: { not: userId } },
            select: { id: true },
          });
          if (taken) {
            await tx.emailChange.deleteMany({ where: { userId, requestId: pending.requestId } });
            return 'taken' as const;
          }
          const updated = await tx.user.update({
            where: { id: userId },
            data: { email: pending.email },
            select: { id: true, isAdmin: true, timezone: true },
          });
          await tx.emailChange.deleteMany({ where: { userId, requestId: pending.requestId } });
          await auditSecurity(tx, {
            actorId: userId,
            targetUserId: userId,
            category: 'security',
            action: 'account.email',
            ...(client ? { client } : {}),
          });
          return { user: { ...updated, email: pending.email } };
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'taken';
        throw error;
      }
    },
  };
}
