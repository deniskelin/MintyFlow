import { notificationTypeSchema } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import type { ParticipantType } from './participant-notifications.js';
import type { SecurityType } from './security-notifications.js';

type Tx = Prisma.TransactionClient;
export type ActivityContext = { userId: string; importance: 'normal' | 'important' } & (
  | { type: ParticipantType; portfolioId: string; own: boolean; affected: boolean }
  | { type: SecurityType; portfolioId: null }
);

// Строгий парсер P0 не может читать новые типы в доступных портфелях.
export function participantSupported(type: ParticipantType) {
  return notificationTypeSchema.safeParse(type).success;
}

// Точка подключения матрицы. Обязательная безопасность проверяется до вызова.
export function centerEnabled(_tx: Tx, context: ActivityContext): Promise<boolean> {
  return Promise.resolve(context.portfolioId === null || !context.own);
}

export async function recordInformation(tx: Tx, auditId: bigint, recipients: ActivityContext[]) {
  if (!recipients.length) return;
  const status = 'informational';
  const cards = await tx.notification.createManyAndReturn({
    data: recipients.map(({ userId, portfolioId, type, importance }) => ({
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
