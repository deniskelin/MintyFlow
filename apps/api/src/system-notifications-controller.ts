import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { notifySystem } from './system-notifications.js';

const episode = { userId: z.uuid(), id: z.uuid() };
export const systemReportSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...episode,
    type: z.enum(['syncConflict', 'syncError', 'syncRestored', 'copyFailed', 'copyRestored', 'connectionRestored']),
  }),
  z.strictObject({
    ...episode,
    type: z.enum(['connectionLost', 'syncPending']),
    elapsedMs: z
      .int()
      .min(900000)
      .max(60 * 86400000),
  }),
  z.strictObject({
    userId: z.uuid(),
    type: z.literal('updateAvailable'),
    id: z
      .string()
      .max(32)
      .regex(/^\d+\.\d+\.\d+$/),
  }),
]);

@Controller('api/system-notifications')
@UseGuards(AuthGuard)
export class SystemNotificationsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post()
  @HttpCode(204)
  async report(@Headers('cookie') cookie: string, @Body() body: unknown) {
    const { userId, deviceId } = await this.access.require(cookie);
    const result = systemReportSchema.safeParse(body);
    // Смена пользователя в соседней вкладке не переносит очередь в новый сеанс.
    if (!result.success || result.data.userId !== userId) throw new BadRequestException();
    const { type, id } = result.data;
    this.access.limit('system:' + userId, 30);
    await this.db.$transaction((tx) =>
      notifySystem(tx, userId, { type, id: type === 'updateAvailable' ? id : deviceId + ':' + id }),
    );
  }
}
