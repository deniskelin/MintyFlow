import { readSchedule, filterSchedulePortfolios } from './notification-schedule.js';
import { cancelJobs, enqueuePersonal, eventUuid } from './external-delivery.js';
import { randomUUID } from 'node:crypto';
import { notificationCardKey, notificationPreferenceSchema } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import { notificationRules } from './notification-rules.js';

type Tx = Prisma.TransactionClient;
type MembershipEvent =
  | { type: 'invitation'; id: string; expiresAt: Date }
  | { type: 'roleChanged' | 'ownership'; portfolioId: string }
  | { type: 'accessRevoked' | 'portfolioDeleted' };

export async function notifyMember(tx: Tx, userId: string, event: MembershipEvent, now = new Date()) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      status: true,
      timezone: true,
      notificationSettings: { select: { preferences: true, schedule: true } },
    },
  });
  if (!user || user.status !== 'ACTIVE') return;
  const portfolioId = 'portfolioId' in event ? event.portfolioId : null;
  const context = {
    now,
    timezone: user.timezone,
    schedule: readSchedule(user.notificationSettings?.schedule),
    preferences: notificationPreferenceSchema.array().parse(user.notificationSettings?.preferences ?? []),
    ...(portfolioId && { portfolioId }),
  };
  const rules = notificationRules(context);
  const { type } = event;
  const invitation = event.type === 'invitation' ? event : null;
  const eventId = invitation ? eventUuid('invitation', invitation.id) : randomUUID();
  await enqueuePersonal(tx, context, {
    userId,
    portfolioId,
    type,
    eventId,
    source: invitation ? { invitationId: invitation.id } : {},
  });
  if (rules.resolve(type, 'center').mode === 'off') return;
  const cardKey = notificationCardKey({ kind: 'membership', eventId: invitation?.id ?? eventId });
  const status = invitation ? 'active' : 'informational';
  await tx.notification.create({
    data: {
      id: eventId,
      userId,
      portfolioId,
      cardKey,
      type,
      status,
      reason: invitation?.id ?? null,
      importance: invitation ? 'normal' : 'important',
      sourceVersion: 1,
      updatedAt: now,
      events: {
        create: {
          type,
          status,
          source: cardKey,
          version: 1,
          sourceVersion: 1,
          externalManaged: true,
          occurredAt: now,
          expiresAt: invitation?.expiresAt ?? null,
        },
      },
    },
  });
}

// Личная карточка не даёт доступа к портфелю. Удаляем её вместе с приглашением.
export async function removeInvitations(tx: Tx, where: Prisma.InvitationWhereInput) {
  const invites = await tx.invitation.findMany({ where, select: { id: true } });
  if (!invites.length) return;
  const ids = invites.map(({ id }) => id);
  await cancelJobs(tx, {
    type: 'invitation',
    notificationId: { in: ids.map((id) => eventUuid('invitation', id)) },
  });
  await tx.invitation.deleteMany({ where: { id: { in: ids } } });
  await tx.notification.deleteMany({ where: { type: 'invitation', reason: { in: ids } } });
}

export async function forgetPortfolio(tx: Tx, portfolioId: string, userId: string) {
  // Даже при первой записи PATCH должен столкнуться с новой версией. UPSERT
  // блокирует строку до конца транзакции и возвращает последние принятые изменения.
  const { preferences, schedule } = await tx.notificationSettings.upsert({
    where: { userId },
    create: { userId, version: 1 },
    update: { version: { increment: 1 } },
    select: { preferences: true, schedule: true },
  });
  const current = notificationPreferenceSchema.array().parse(preferences);
  const retained = current.filter(({ scope }) => scope.portfolioId !== portfolioId);
  const before = readSchedule(schedule);
  const after = filterSchedulePortfolios(before, (id) => id !== portfolioId);
  if (retained.length !== current.length || before.digests?.some((d) => d.portfolioIds.includes(portfolioId)))
    await tx.notificationSettings.update({ where: { userId }, data: { preferences: retained, schedule: after } });
  await cancelJobs(tx, { portfolioId, userId });
  await tx.notificationSignalState.deleteMany({ where: { portfolioId, userId } });
  await tx.notification.deleteMany({ where: { portfolioId, userId } });
  await tx.telegramDelivery.deleteMany({ where: { portfolioId, userId, status: { in: ['PENDING', 'RESERVED'] } } });
  await tx.telegramPortfolioSettings.deleteMany({ where: { portfolioId, userId } });
}
