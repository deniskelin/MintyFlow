import { readSchedule } from './notification-schedule.js';
import { enqueuePersonal, eventUuid } from './external-delivery.js';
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
  const users = await tx.user.findMany({
    where: { id: { in: recipients.map((c) => c.userId) }, status: 'ACTIVE' },
    select: { id: true, timezone: true, notificationSettings: { select: { preferences: true, schedule: true } } },
  });
  const index = new Map(users.map((u) => [u.id, u]));
  const now = new Date();
  const enabled: ActivityContext[] = [];
  for (const recipient of recipients) {
    const { userId, portfolioId, type, importance } = recipient;
    const user = index.get(userId);
    if (!user) continue;
    const context = {
      now,
      timezone: user.timezone,
      schedule: readSchedule(user.notificationSettings?.schedule),
      preferences: notificationPreferenceSchema.array().parse(user.notificationSettings?.preferences ?? []),
      importance,
    };
    const eventId = eventUuid(userId, 'activity', String(auditId), type, portfolioId ?? 'account');
    const active = true;
    if (recipient.portfolioId !== null) {
      const activity = { own: recipient.own, affected: recipient.affected };
      const event = {
        type: recipient.type,
        portfolioId: recipient.portfolioId,
        activity,
        importance,
        active,
        hasAccess: true,
      };
      await enqueuePersonal(
        tx,
        context,
        { userId, portfolioId, type, eventId, source: { activity, importance } },
        event,
      );
      if (notificationRules({ ...context, ...event }).resolve(type, 'center').mode === 'immediate')
        enabled.push(recipient);
    } else {
      await enqueuePersonal(
        tx,
        context,
        { userId, portfolioId, type, eventId, source: { importance } },
        { type: recipient.type, reason: null, importance, active },
      );
      if (notificationRules(context).resolve(type, 'center').mode === 'immediate') enabled.push(recipient);
    }
  }
  if (!enabled.length) return;
  const status = 'informational';
  const cards = await tx.notification.createManyAndReturn({
    data: enabled.map(({ userId, portfolioId, type, importance }) => ({
      id: eventUuid(userId, 'activity', String(auditId), type, portfolioId ?? 'account'),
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
        externalManaged: true,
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
