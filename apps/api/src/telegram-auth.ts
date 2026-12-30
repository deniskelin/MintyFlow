import { notifyParticipants } from './participant-notifications.js';
import { auditSecurity } from './security-notifications.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  GoneException,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { audit, clientOf } from './audit.js';
import { Access, AuthGuard, tokenHash, validatePassword } from './access.js';
import type { CredentialsInput, TelegramStatusInput, TelegramWebAppInput } from '@mintyflow/contracts';
import { Database } from './database.js';
import { hashPassword } from './password.js';
import { join } from './portfolio-access.js';
import { Prisma } from './generated/prisma/client.js';
import { botToken, botUsername, loginRequestTtlMs } from './telegram-config.js';

function telegramUser(initData: unknown) {
  const token = botToken();
  if (!token) throw new ServiceUnavailableException('Telegram не настроен.');
  if (typeof initData !== 'string' || !initData || initData.length > 8192) throw new BadRequestException();
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) throw new UnauthorizedException();
  params.delete('hash');
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', secret).update(check).digest();
  const provided = Buffer.from(hash, 'hex');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected))
    throw new UnauthorizedException();
  const authDate = Number(params.get('auth_date'));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(authDate) || authDate > now + 300 || authDate < now - 86400)
    throw new UnauthorizedException();
  let data: { id?: unknown; username?: unknown; first_name?: unknown; is_bot?: unknown };
  try {
    data = JSON.parse(params.get('user') ?? '') as typeof data;
  } catch {
    throw new UnauthorizedException();
  }
  if (!data || typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.is_bot === true)
    throw new UnauthorizedException();
  const startParam = params.get('start_param') ?? '';
  const inviteMatch = /^invite_([A-Za-z0-9_-]{20,100})$/.exec(startParam);
  return {
    telegramId: String(data.id),
    username:
      typeof data.username === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(data.username) ? data.username : null,
    firstName:
      typeof data.first_name === 'string' && data.first_name.trim() ? data.first_name.trim().slice(0, 128) : null,
    invite: inviteMatch ? inviteMatch[1] : '',
  };
}

@Controller('api/auth')
@UseGuards(AuthGuard)
export class TelegramAuthController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post('telegram/start')
  @HttpCode(200)
  async start() {
    if (!botToken()) throw new ServiceUnavailableException('Telegram не настроен.');
    this.access.limit('telegram-login');
    const raw = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + loginRequestTtlMs());
    await this.db.$transaction([
      this.db.telegramLoginRequest.deleteMany({ where: { expiresAt: { lte: new Date() } } }),
      this.db.telegramLoginRequest.create({
        data: { tokenHash: tokenHash(raw), expiresAt },
      }),
    ]);
    const username = await botUsername(this.db);
    return {
      token: raw,
      expiresAt,
      botUsername: username,
      deepLink: username ? `https://t.me/${username}?start=login_${raw}` : null,
    };
  }

  @Post('telegram/status')
  @HttpCode(200)
  async status(
    @Body() body: TelegramStatusInput,
    @Headers('cookie') cookie: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const raw = body.token;
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(raw)) throw new BadRequestException();
    const hash = tokenHash(raw);
    const now = new Date();
    const request = await this.db.telegramLoginRequest.findUnique({ where: { tokenHash: hash } });
    if (!request || request.expiresAt <= now) return { status: 'expired' };
    if (request.status === 'PENDING') return { status: 'pending' };
    if (request.status === 'BLOCKED') {
      const owner = request.userId
        ? await this.db.user.findUnique({ where: { id: request.userId }, select: { blockReason: true } })
        : null;
      return { status: 'blocked', reason: owner?.blockReason ?? '' };
    }
    if (request.status !== 'APPROVED') return { status: 'expired' };
    const consumed = await this.db.telegramLoginRequest.updateMany({
      where: { tokenHash: hash, status: 'APPROVED', consumedAt: null, expiresAt: { gt: now } },
      data: { status: 'CONSUMED', consumedAt: now },
    });
    if (!consumed.count) return { status: 'expired' };
    const user = request.userId ? await this.db.user.findUnique({ where: { id: request.userId } }) : null;
    if (!user) throw new UnauthorizedException();
    const client = clientOf(req);
    if (user.status === 'BLOCKED') {
      await audit(this.db, {
        targetUserId: user.id,
        category: 'auth',
        action: 'auth.login',
        result: 'DENIED',
        metadata: { method: 'telegram_bot', blocked: true },
        client,
        deviceId: await this.access.deviceIdForClient(cookie, user.id),
      });
      throw new ForbiddenException({ code: 'blocked', reason: user.blockReason ?? '' });
    }
    const granted = await this.access.grant(user, response, cookie, {
      category: 'auth',
      action: 'auth.login',
      metadata: { method: 'telegram_bot' },
      client,
    });
    return { status: 'approved', ...granted };
  }

  @Post('telegram/webapp')
  @HttpCode(200)
  async webapp(
    @Body() body: TelegramWebAppInput,
    @Headers('cookie') cookie: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const who = telegramUser(body.initData);
    const input = body;
    const account = await this.db.telegramAccount.findUnique({ where: { telegramId: who.telegramId } });
    const client = clientOf(req);
    if (account) {
      const user = await this.db.user.findUnique({ where: { id: account.userId } });
      if (!user) throw new UnauthorizedException();
      const now = new Date();
      await this.db.telegramAccount.update({
        where: { telegramId: who.telegramId },
        data: { lastSeenAt: now, botState: 'OK', lastBotError: null, lastBotCheckAt: now },
      });
      if (user.status === 'BLOCKED') {
        await audit(this.db, {
          targetUserId: user.id,
          category: 'auth',
          action: 'auth.login',
          result: 'DENIED',
          metadata: { method: 'telegram_webapp', blocked: true },
          client,
          deviceId: await this.access.deviceIdForClient(cookie, user.id),
        });
        throw new ForbiddenException({ code: 'blocked', reason: user.blockReason ?? '' });
      }
      return this.access.grant(user, response, cookie, {
        category: 'auth',
        action: 'auth.login',
        metadata: { method: 'telegram_webapp' },
        client,
      });
    }
    if (input.create !== true) {
      const installation = await this.db.installation.findUnique({ where: { id: 1 } });
      return {
        status: 'unlinked',
        telegram: { username: who.username, firstName: who.firstName },
        registrationOpen: installation?.registrationOpen ?? false,
      };
    }
    const invite = typeof input.invite === 'string' && input.invite ? input.invite : who.invite;
    this.access.limit('telegram-register:' + who.telegramId);
    const user = await this.db.$transaction(async (tx) => {
      const [installation] = await tx.$queryRaw<{ initialized: boolean; registrationOpen: boolean }[]>`
        SELECT "initialized", "registrationOpen" FROM "Installation" WHERE id = 1 FOR UPDATE
      `;
      if (!installation) throw new ConflictException();
      if (!installation.registrationOpen && !invite) throw new ConflictException();
      if (
        invite &&
        !(await tx.invitation.count({
          where: { tokenHash: tokenHash(invite), recipientId: null, expiresAt: { gt: new Date() } },
        }))
      )
        throw new GoneException();
      const created = await tx.user.create({
        data: { email: null, passwordHash: null, isAdmin: !installation.initialized },
      });
      if (created.isAdmin) {
        await tx.installation.update({
          where: { id: 1 },
          data: { initialized: true, registrationOpen: false },
        });
      }
      await tx.telegramAccount.create({
        data: {
          userId: created.id,
          telegramId: who.telegramId,
          chatId: who.telegramId,
          username: who.username,
          firstName: who.firstName,
        },
      });
      await tx.telegramSettings.create({ data: { userId: created.id, enabled: false } });
      const joined = invite ? await join(tx, created.id, invite) : null;
      const registrationId = await audit(tx, {
        actorId: created.id,
        targetUserId: created.id,
        category: 'auth',
        action: 'auth.register',
        metadata: { method: 'telegram', invited: !!invite, admin: created.isAdmin },
        client,
        deviceId: null,
      });
      if (joined)
        await notifyParticipants(tx, registrationId, created.id, [joined.portfolioId], {
          category: 'sharing',
          action: 'invitation.accept',
        });
      return created;
    });
    return this.access.grant(user, response, cookie, {
      category: 'auth',
      action: 'auth.login',
      metadata: { method: 'telegram_webapp' },
      client,
    });
  }

  @Post('credentials')
  @HttpCode(200)
  async credentials(@Headers('cookie') cookie: string, @Body() body: CredentialsInput, @Req() req: Request) {
    const session = await this.access.require(cookie);
    if (session.user.email || session.user.passwordHash)
      throw new ConflictException('У аккаунта уже есть email и пароль.');
    const email = body.email.trim().toLowerCase();
    const password = body.password;
    validatePassword(password);
    this.access.limit('credentials:' + session.userId);
    const passwordHash = await hashPassword(password);
    try {
      return await this.db.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({
          where: { id: session.userId, email: null, passwordHash: null },
          data: { email, passwordHash },
        });
        if (!updated.count) throw new ConflictException('У аккаунта уже есть email и пароль.');
        await auditSecurity(tx, {
          actorId: session.userId,
          targetUserId: session.userId,
          category: 'security',
          action: 'account.credentials',
          client: clientOf(req),
        });
        const user = await tx.user.findUniqueOrThrow({
          where: { id: session.userId },
          select: { id: true, email: true, isAdmin: true, timezone: true },
        });
        return { user };
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('Этот email уже занят.');
      throw error;
    }
  }
}
