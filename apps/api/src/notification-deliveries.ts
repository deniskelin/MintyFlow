import { deliveryQuerySchema, deliveryPageSchema } from '@mintyflow/contracts';
import { BadRequestException, Controller, Get, Headers, Query, UseGuards } from '@nestjs/common';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';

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
