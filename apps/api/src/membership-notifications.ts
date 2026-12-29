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
      telegramAccount: { select: { chatId: true, botState: true } },
      notificationSettings: { select: { preferences: true } },
    },
  });
  if (!user || user.status !== 'ACTIVE') return;
  const portfolioId = 'portfolioId' in event ? event.portfolioId : null;
  const rules = notificationRules({
    now,
    telegram: { available: true, connected: user.telegramAccount?.botState === 'OK' },
    timezone: user.timezone,
    preferences: notificationPreferenceSchema.array().parse(user.notificationSettings?.preferences ?? []),
    ...(portfolioId && { portfolioId }),
  });
  const { type } = event;
  const invitation = event.type === 'invitation' ? event : null;
  // Передача и удаление уже попадают в прежнюю очередь в portfolio-notifications.
  if (
    type !== 'ownership' &&
    type !== 'portfolioDeleted' &&
    user.telegramAccount &&
    rules.resolve(type, 'telegram').reasons.every((r) => r === 'quietHours' || r === 'paused')
  ) {
    await tx.telegramDelivery.create({
      data: {
        userId,
        portfolioId,
        chatId: user.telegramAccount.chatId,
        kind: type,
        dedupeKey: [type, userId, invitation?.id ?? randomUUID()].join(':'),
        text: 'В MintyFlow есть важное уведомление',
      },
    });
  }
  if (rules.resolve(type, 'center').mode === 'off') return;
  const cardKey = notificationCardKey({ kind: 'membership', eventId: invitation?.id ?? randomUUID() });
  const status = invitation ? 'active' : 'informational';
  await tx.notification.create({
    data: {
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
  await tx.invitation.deleteMany({ where: { id: { in: ids } } });
  await tx.notification.deleteMany({ where: { type: 'invitation', reason: { in: ids } } });
}

export async function forgetPortfolio(tx: Tx, portfolioId: string, userId: string) {
  // Даже при первой записи PATCH должен столкнуться с новой версией. UPSERT
  // блокирует строку до конца транзакции и возвращает последние принятые изменения.
  const { preferences } = await tx.notificationSettings.upsert({
    where: { userId },
    create: { userId, version: 1 },
    update: { version: { increment: 1 } },
    select: { preferences: true },
  });
  const current = notificationPreferenceSchema.array().parse(preferences);
  const retained = current.filter(({ scope }) => scope.portfolioId !== portfolioId);
  if (retained.length !== current.length)
    await tx.notificationSettings.update({ where: { userId }, data: { preferences: retained } });
  await tx.notification.deleteMany({ where: { portfolioId, userId } });
  await tx.telegramDelivery.deleteMany({ where: { portfolioId, userId, status: { in: ['PENDING', 'RESERVED'] } } });
  await tx.telegramPortfolioSettings.deleteMany({ where: { portfolioId, userId } });
}
