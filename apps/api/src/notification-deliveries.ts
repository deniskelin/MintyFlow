import {
  deliveryAttemptSchema,
  deliveryQuerySchema,
  deliveryPageSchema,
  type DeliveryAttempt,
} from '@mintyflow/contracts';
import { BadRequestException, Controller, Get, Headers, Query, UseGuards } from '@nestjs/common';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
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

@Controller('api/notification-deliveries')
@UseGuards(AuthGuard)
export class NotificationDeliveriesController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Get()
  async list(@Headers('cookie') cookie: string, @Query() query: unknown) {
    const { userId } = await this.access.require(cookie);
    const { channel, from, to, cursor } = deliveryQuerySchema.parse(query);
    const cutoff = Date.now() - 30 * 86400000;
    const where = {
      userId,
      ...(channel && { channel }),
      at: { gt: new Date(cutoff), ...(from && { gte: new Date(from) }), ...(to && { lt: new Date(to) }) },
    };
    const anchor = cursor
      ? await this.db.deliveryAttempt.findFirst({ where: { ...where, id: cursor }, select: { at: true } })
      : null;
    if (cursor && !anchor) throw new BadRequestException();
    const rows = await this.db.deliveryAttempt.findMany({
      where: {
        ...where,
        ...(anchor && cursor && { OR: [{ at: { lt: anchor.at } }, { at: anchor.at, id: { lt: cursor } }] }),
      },
      select: { id: true, channel: true, status: true, reason: true, at: true },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: 31,
    });
    return deliveryPageSchema.parse({
      items: rows.slice(0, 30).map((r) => ({ ...r, at: r.at.toISOString() })),
      nextCursor: rows.length > 30 ? rows[29]?.id : null,
    });
  }
}
