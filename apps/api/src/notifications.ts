import { expireTrust } from './activity-trust.js';
import { idSchema, notificationCommandSchema } from '@mintyflow/contracts';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Logger,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import type { Prisma } from './generated/prisma/client.js';
import { dayMs, historyDays, visibleCards } from './notification-cards.js';
import { command, page, summary } from './notification-center.js';

export async function wakeNotifications(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const where = { userId, status: 'active', placement: 'snoozed', snoozedUntil: { lte: now } };
  if (!(await tx.notification.findFirst({ where, select: { id: true } }))) return;
  for (const { id, version } of await visibleCards(tx, userId, now, where)) {
    await tx.notification.updateMany({
      where: { ...where, id, version },
      data: { placement: 'inbox', snoozedUntil: null, readAt: null, updatedAt: now, version: { increment: 1 } },
    });
  }
}

export async function maintainNotifications(db: Database, now: Date) {
  await expireTrust(db, now);
  const cutoff = new Date(now.getTime() - historyDays * dayMs);
  await db.notificationSnapshot.deleteMany({ where: { createdAt: { lte: new Date(now.getTime() - dayMs) } } });
  await db.notificationCommand.deleteMany({ where: { createdAt: { lte: cutoff } } });
  await db.deliveryAttempt.deleteMany({ where: { at: { lte: new Date(now.getTime() - 30 * dayMs) } } });
  await db.$executeRaw`DELETE FROM "Notification" n
    WHERE status IN ('informational','completed','cancelled','stale')
    AND "updatedAt" <= ${now}::timestamptz - INTERVAL '24 hours' * COALESCE(
      (SELECT "historyDays" FROM "NotificationSettings" s WHERE s."userId"=n."userId"),90)`;
  const users = await db.notification.findMany({
    where: { placement: 'snoozed', status: 'active', snoozedUntil: { lte: now }, user: { status: 'ACTIVE' } },
    distinct: ['userId'],
    select: { userId: true },
  });
  for (const { userId } of users) await db.$transaction((tx) => wakeNotifications(tx, userId, now));
}

@Controller('api/notifications')
@UseGuards(AuthGuard)
export class NotificationsController implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      void maintainNotifications(this.db, new Date()).catch(() =>
        Logger.error('Не удалось обновить центр уведомлений'),
      );
    }, 60_000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async session(cookie: string) {
    const { userId, user } = await this.access.require(cookie);
    const now = new Date();
    await this.db.$transaction((tx) => wakeNotifications(tx, userId, now));
    return { userId, timezone: user.timezone, now };
  }

  @Get()
  async list(@Headers('cookie') cookie: string, @Query() query: unknown) {
    const { userId, timezone, now } = await this.session(cookie);
    return this.db.$transaction((tx) => page(tx, userId, timezone, query, now), {
      isolationLevel: 'RepeatableRead',
    });
  }
  @Get('summary')
  async summary(@Headers('cookie') cookie: string) {
    const { userId, now } = await this.session(cookie);
    return this.db.$transaction(async (tx) => summary(await visibleCards(tx, userId, now)), {
      isolationLevel: 'RepeatableRead',
    });
  }
  @Get(':id')
  async detail(@Headers('cookie') cookie: string, @Param('id') id: string) {
    const { userId, now } = await this.session(cookie);
    if (!idSchema.safeParse(id).success) throw new NotFoundException();
    const [card] = await this.db.$transaction((tx) => visibleCards(tx, userId, now, { id }), {
      isolationLevel: 'RepeatableRead',
    });
    if (!card) throw new NotFoundException();
    return card;
  }
  @Post('actions')
  async actions(@Headers('cookie') cookie: string, @Body() input: unknown) {
    const { userId, timezone, now } = await this.session(cookie);
    const body = notificationCommandSchema.safeParse(input);
    if (!body.success) throw new BadRequestException();
    return this.db.$transaction((tx) => command(tx, userId, timezone, body.data, now));
  }
}
