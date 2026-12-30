import { deliveryAttemptSchema, type DeliveryAttempt } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';

type Attempt = Omit<DeliveryAttempt, 'id' | 'at'> & {
  userId: string;
  deliveryId: string;
  attempt: number;
  at: Date;
};
export async function recordAttempt(tx: Prisma.TransactionClient, data: Attempt) {
  const { userId, deliveryId, attempt, at } = data;
  const { channel, status, reason } = deliveryAttemptSchema.parse({
    id: deliveryId,
    at: at.toISOString(),
    channel: data.channel,
    status: data.status,
    reason: data.reason,
  });
  const key = { userId, channel, deliveryId, attempt };
  const created = await tx.deliveryAttempt.createMany({
    data: [{ ...key, status, reason, at, ...(status === 'pending' && attempt === 1 && { id: deliveryId }) }],
    skipDuplicates: true,
  });
  if (created.count || status === 'pending') return;
  // Повтор результата не возвращает завершённую попытку в очередь.
  await tx.deliveryAttempt.updateMany({
    where: { ...key, status: { in: status === 'processing' ? ['pending'] : ['pending', 'processing'] } },
    data: { status, reason, ...(status === 'processing' && { at: data.at }) },
  });
}
