import { notificationRules } from './notification-rules.js';
import { notificationPreferenceSchema } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import type { ParticipantType } from './participant-notifications.js';
import type { SecurityType } from './security-notifications.js';

type Tx = Prisma.TransactionClient;
export type ActivityContext = { userId: string; importance: 'normal' | 'important' } & (
  | { type: ParticipantType; portfolioId: string; own: boolean; affected: boolean }
  | { type: SecurityType; portfolioId: null }
);

export async function recordInformation(tx: Tx, auditId: bigint | string, recipients: ActivityContext[]) {
  if (!recipients.length) return;
  const settings = await tx.notificationSettings.findMany({
    where: { userId: { in: recipients.map((c) => c.userId) } },
    select: { userId: true, preferences: true },
  });
  const index = new Map(settings.map((s) => [s.userId, notificationPreferenceSchema.array().parse(s.preferences)]));
  const now = new Date();
  const enabled = recipients.filter(
    (context) =>
      notificationRules({
        preferences: index.get(context.userId) ?? [],
        now,
        timezone: 'UTC',
        importance: context.importance,
        ...(context.portfolioId !== null && {
          portfolioId: context.portfolioId,
          activity: { own: context.own, affected: context.affected },
        }),
      }).resolve(context.type, 'center').mode === 'immediate',
  );
  if (!enabled.length) return;
  const status = 'informational';
  const cards = await tx.notification.createManyAndReturn({
    data: enabled.map(({ userId, portfolioId, type, importance }) => ({
      userId,
      portfolioId,
      type,
      importance,
      status,
      sourceVersion: 1,
      cardKey: ['activity', auditId, type, portfolioId ?? 'account'].join(':'),
    })),
    skipDuplicates: true,
    select: { id: true, type: true, cardKey: true, updatedAt: true },
  });
  if (cards.length)
    await tx.notificationEvent.createMany({
      data: cards.map(({ id, type, cardKey, updatedAt }) => ({
        notificationId: id,
        type,
        status,
        source: cardKey,
        version: 1,
        sourceVersion: 1,
        occurredAt: updatedAt,
      })),
    });
}
