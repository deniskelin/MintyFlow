import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { tokenHash } from './access.js';
import { Database } from './database.js';
import { validInternalToken, telegramInternalToken } from './telegram-config.js';
import { claimDeliveries, generateDeliveries, recordDelivery } from './telegram-delivery.js';

function digits(value: unknown, signed = false) {
  if (typeof value !== 'string' || !(signed ? /^-?\d{1,20}$/ : /^\d{1,20}$/).test(value))
    throw new BadRequestException();
  return value;
}

@Controller('api/internal/telegram')
export class TelegramInternalController {
  constructor(private readonly db: Database) {}

  private guard(header: string | undefined) {
    if (!validInternalToken(header, telegramInternalToken())) throw new NotFoundException();
  }

  @Post('identity')
  @HttpCode(204)
  async identity(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() body: unknown) {
    this.guard(internal);
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const username = typeof input.username === 'string' ? input.username.trim().replace(/^@/, '') : '';
    if (!/^[A-Za-z0-9_]{3,64}$/.test(username)) throw new BadRequestException();
    const botId = digits(input.botId);
    await this.db.telegramBotInfo.upsert({
      where: { id: 1 },
      create: { id: 1, username, botId },
      update: { username, botId },
    });
  }

  @Post('poll')
  @HttpCode(200)
  async poll(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() body: unknown) {
    this.guard(internal);
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const raw = input.limit ?? 50;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 100) throw new BadRequestException();
    await generateDeliveries(this.db);
    return { messages: await claimDeliveries(this.db, raw) };
  }

  @Post('result')
  @HttpCode(204)
  async result(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() body: unknown) {
    this.guard(internal);
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const id =
      typeof input.id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.id) ? input.id : '';
    if (!id || typeof input.ok !== 'boolean') throw new BadRequestException();
    const error = typeof input.error === 'string' ? input.error : undefined;
    await recordDelivery(this.db, id, input.ok, error, input.permanent === true);
  }

  @Post('link')
  @HttpCode(200)
  async link(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() body: unknown) {
    this.guard(internal);
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const rawToken =
      typeof input.token === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(input.token) ? input.token : '';
    if (!rawToken) throw new BadRequestException();
    const telegramId = digits(input.telegramId);
    const chatId = digits(input.chatId, true);
    const username =
      typeof input.username === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(input.username.replace(/^@/, ''))
        ? input.username.replace(/^@/, '')
        : null;
    const firstName =
      typeof input.firstName === 'string' && input.firstName.trim() ? input.firstName.trim().slice(0, 128) : null;
    const hash = tokenHash(rawToken);
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      const [record] = await tx.$queryRaw<{ userId: string }[]>`
        SELECT "userId" FROM "TelegramLinkToken"
        WHERE "tokenHash" = ${hash} AND kind = 'LINK' AND "usedAt" IS NULL AND "expiresAt" > ${now}
        FOR UPDATE
      `;
      if (!record) return { ok: false, code: 'expired' };
      const byTelegram = await tx.telegramAccount.findUnique({ where: { telegramId } });
      if (byTelegram && byTelegram.userId !== record.userId) return { ok: false, code: 'taken' };
      const byUser = await tx.telegramAccount.findUnique({ where: { userId: record.userId } });
      if (byUser) {
        await tx.telegramAccount.update({
          where: { userId: record.userId },
          data: { telegramId, chatId, username, firstName, lastSeenAt: now },
        });
      } else {
        await tx.telegramAccount.create({
          data: { userId: record.userId, telegramId, chatId, username, firstName, lastSeenAt: now },
        });
      }
      await tx.telegramLinkToken.update({
        where: { tokenHash: hash },
        data: { usedAt: now },
      });
      // После привязки прежние ссылки становятся недействительными.
      await tx.telegramLinkToken.deleteMany({ where: { userId: record.userId } });
      // Сообщения старому чату больше не отправляем.
      await tx.telegramDelivery.deleteMany({ where: { userId: record.userId, status: { not: 'SENT' } } });
      return { ok: true };
    });
  }

  @Post('login/confirm')
  @HttpCode(200)
  async confirmLogin(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() body: unknown) {
    this.guard(internal);
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const rawToken =
      typeof input.token === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(input.token) ? input.token : '';
    if (!rawToken) throw new BadRequestException();
    const telegramId = digits(input.telegramId);
    const hash = tokenHash(rawToken);
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      const [request] = await tx.$queryRaw<{ status: string; expiresAt: Date }[]>`
        SELECT status, "expiresAt" FROM "TelegramLoginRequest"
        WHERE "tokenHash" = ${hash}
        FOR UPDATE
      `;
      if (!request || request.status !== 'PENDING' || request.expiresAt <= now)
        return { ok: false, code: 'expired' };
      const account = await tx.telegramAccount.findUnique({ where: { telegramId } });
      if (!account) return { ok: false, code: 'not_linked' };
      await tx.telegramAccount.update({ where: { telegramId }, data: { lastSeenAt: now } });
      await tx.telegramLoginRequest.update({
        where: { tokenHash: hash },
        data: { status: 'APPROVED', userId: account.userId, approvedAt: now },
      });
      return { ok: true };
    });
  }

  @Post('status')
  @HttpCode(200)
  async status(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() body: unknown) {
    this.guard(internal);
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const telegramId = digits(input.telegramId);
    const account = await this.db.telegramAccount.findUnique({
      where: { telegramId },
      include: { user: { select: { email: true, telegramSettings: true } } },
    });
    if (!account) return { linked: false };
    await this.db.telegramAccount.update({
      where: { telegramId },
      data: { lastSeenAt: new Date() },
    });
    return {
      linked: true,
      label: account.user.email ?? (account.username ? `@${account.username}` : 'Telegram'),
      notificationsEnabled: account.user.telegramSettings?.enabled ?? false,
    };
  }
}
