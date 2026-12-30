import { randomUUID } from 'node:crypto';
import { channelCommandSchema, channelConnectionsSchema, type ChannelResult } from '@mintyflow/contracts';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { transports } from './email-queue.js';
import { connectPush, liveSession, vapid } from './web-push-store.js';
import { channelHealth } from './channel-health.js';
import { recordAttempt } from './notification-deliveries.js';

function response(result: string): ChannelResult {
  if (result === 'rateLimited') throw new HttpException('Повторите через минуту', 429);
  if (['unavailable', 'unverified', 'disabled', 'cancelled'].includes(result)) throw new NotFoundException();
  return { status: result === 'accepted' || result === 'unknown' ? result : 'failed' };
}

@Controller('api/notification-channels')
@UseGuards(AuthGuard)
export class ConnectionsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Get()
  async list(@Headers('cookie') cookie: string) {
    const { userId, id } = await this.access.require(cookie);
    const { email, push } = transports(this.db);
    const devices = await this.db.pushSubscription.findMany({
      where: { userId, session: liveSession(userId, new Date()) },
      select: { id: true, version: true, name: true, state: true, sessionId: true },
      orderBy: { connectedAt: 'asc' },
    });
    return channelConnectionsSchema.parse({
      email: await email.status(userId),
      publicKey: push.publicKey,
      devices: devices.map(({ sessionId, ...device }) => ({ ...device, current: sessionId === id })),
    });
  }
  @Post()
  @HttpCode(200)
  async command(@Headers('cookie') cookie: string, @Body() input: unknown): Promise<ChannelResult> {
    const session = await this.access.require(cookie);
    const { userId } = session;
    const parsed = channelCommandSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException();
    const body = parsed.data;
    const { email, push } = transports(this.db);
    const ok = { status: 'accepted' } as const;
    switch (body.action) {
      case 'testEmail':
        break;
      case 'requestEmail':
        return response(await email.request(userId));
      case 'confirmEmail':
        if (!(await email.confirm(userId, body.code))) throw new BadRequestException();
        return ok;
      case 'disableEmail':
        await email.disable(userId);
        return ok;
      case 'connectPush': {
        const config = vapid();
        if (!config) throw new NotFoundException();
        await connectPush(this.db, session, body.subscription, config);
        return ok;
      }
      case 'renamePush':
      case 'disablePush':
      case 'testPush': {
        const { id, version } = body;
        const device = await this.db.pushSubscription.findFirst({
          where: { id, userId, session: liveSession(userId, new Date()) },
          select: { version: true, state: true },
        });
        if (!device) throw new NotFoundException();
        if (device.version !== version || device.state !== 'active') throw new ConflictException();
        if (body.action === 'renamePush') {
          if (
            !(
              await this.db.pushSubscription.updateMany({
                where: { id, userId, version },
                data: { name: body.name, version: { increment: 1 } },
              })
            ).count
          )
            throw new ConflictException();
          return ok;
        }
        if (body.action === 'disablePush') {
          await push.disconnect({ userId, subscriptionId: id, version });
          return ok;
        }
        break;
      }
    }
    const deliveryId = randomUUID();
    const channel = body.action === 'testEmail' ? 'email' : 'push';
    const result = response(
      body.action === 'testEmail'
        ? await email.test(userId)
        : await push.deliver({
            userId,
            subscriptionId: body.id,
            version: body.version,
            attemptId: deliveryId,
            kind: 'test',
            sessionId: session.id,
          }),
    );
    await recordAttempt(this.db, {
      userId,
      deliveryId,
      attempt: 1,
      channel,
      status: result.status,
      at: new Date(),
      reason: result.status === 'accepted' ? null : result.status === 'unknown' ? 'uncertain' : 'rejected',
    });
    await this.db.$transaction((tx) => channelHealth(tx, userId, channel, deliveryId, result.status));
    return result;
  }
}
