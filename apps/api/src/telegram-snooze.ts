import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
type Source = {
  operationId: string | null;
  portfolioId: string | null;
  type: string;
  accountId: string | null;
  reason: string | null;
};

// Ключи до перехода на центр содержат вхождение или пару счёт/причина.
export function matchesSource(card: Source, key: string) {
  const [type, , portfolioId, id, reason] = key.replace(/^payer:/, '').split(':');
  if (type === 'invitation') return card.type === type && card.reason === portfolioId;
  if (card.portfolioId !== portfolioId) return false;
  if (card.operationId) return card.operationId === id;
  return (
    card.type === type &&
    (type === 'cashGap' || (type === 'credit' && id === card.accountId && reason === card.reason))
  );
}

export async function activeSnoozes(tx: Tx, userId: string, now: Date) {
  return tx.$queryRaw<{ dedupeKey: string; until: Date }[]>`
    SELECT s."dedupeKey", s.until::date::timestamp AT TIME ZONE u.timezone AS until
    FROM "TelegramSnooze" s JOIN "User" u ON u.id=s."userId"
    WHERE s."userId"=${userId}::uuid AND s.until::date::timestamp AT TIME ZONE u.timezone > ${now}`;
}

export async function reschedule(tx: Tx, userId: string, ids: string[], repeat: boolean) {
  const cards = await tx.notification.findMany({ where: { userId, id: { in: ids }, status: 'active' } });
  if (!cards.length) return;
  const matches = (key: string) => cards.some((c) => matchesSource(c, key));
  const old = await tx.telegramSnooze.findMany({ where: { userId } });
  await tx.telegramSnooze.deleteMany({
    where: { userId, dedupeKey: { in: old.map((s) => s.dedupeKey).filter(matches) } },
  });
  if (!repeat) return;
  for (const card of cards) {
    if (card.type !== 'invitation' || !card.reason) continue;
    await tx.telegramDelivery.updateMany({
      where: { userId, kind: 'invitation', dedupeKey: 'invitation:' + userId + ':' + card.reason, status: 'SENT' },
      data: { status: 'PENDING', nextAttemptAt: card.snoozedUntil, attempts: 0, reservation: null },
    });
  }
  const sent = await tx.telegramDelivery.findMany({
    where: {
      userId,
      status: 'SENT',
      portfolioId: { in: cards.flatMap((c) => (c.portfolioId ? [c.portfolioId] : [])) },
    },
    select: { id: true, dedupeKey: true },
  });
  for (const item of sent)
    if (matches(item.dedupeKey))
      await tx.telegramDelivery.updateMany({
        where: { id: item.id, dedupeKey: item.dedupeKey, status: 'SENT' },
        data: { dedupeKey: 'snoozed:' + item.id, confirmable: false },
      });
}
