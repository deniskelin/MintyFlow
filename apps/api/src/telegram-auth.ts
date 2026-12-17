import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  GoneException,
  Headers,
  HttpCode,
  Post,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Access, AuthGuard, field, tokenHash, validatePassword } from './access.js';
import { Database } from './database.js';
import { hashPassword } from './password.js';
import { join } from './portfolio-access.js';
import { Prisma } from './generated/prisma/client.js';
import { botToken } from './telegram-config.js';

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
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(params.get('user') ?? '') as Record<string, unknown>;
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

async function botUsername(db: Database) {
  const info = await db.telegramBotInfo.findUnique({ where: { id: 1 } });
  return info?.username ?? process.env.TELEGRAM_BOT_USERNAME?.trim() ?? null;
}

function cleanCredential(body: unknown) {
  if (!body || typeof body !== 'object') throw new BadRequestException();
  const input = body as Record<string, unknown>;
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  if (
    !email ||
    email.length > 254 ||
    email.includes('\0') ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !password ||
    [...password].length > 128
  )
    throw new BadRequestException();
  validatePassword(password);
  return { email, password };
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
    const expiresAt = new Date(Date.now() + 5 * 60_000);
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
    @Body() body: unknown,
    @Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const raw = field(body, 'token');
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(raw)) throw new BadRequestException();
    const hash = tokenHash(raw);
    const now = new Date();
    const request = await this.db.telegramLoginRequest.findUnique({ where: { tokenHash: hash } });
    if (!request || request.expiresAt <= now)
      return { status: request?.status === 'CONSUMED' ? 'expired' : 'pending' };
    if (request.status === 'PENDING') return { status: 'pending' };
    if (request.status !== 'APPROVED') return { status: 'expired' };
    const consumed = await this.db.telegramLoginRequest.updateMany({
      where: { tokenHash: hash, status: 'APPROVED', consumedAt: null, expiresAt: { gt: now } },
      data: { status: 'CONSUMED', consumedAt: now },
    });
    if (!consumed.count) return { status: 'expired' };
    const user = request.userId ? await this.db.user.findUnique({ where: { id: request.userId } }) : null;
    if (!user) throw new UnauthorizedException();
    return { status: 'approved', ...(await this.access.grant(user, response, cookie)) };
  }

  @Post('telegram/webapp')
  @HttpCode(200)
  async webapp(
    @Body() body: unknown,
    @Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const who = telegramUser(
      body && typeof body === 'object' ? (body as Record<string, unknown>).initData : undefined,
    );
    const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const account = await this.db.telegramAccount.findUnique({ where: { telegramId: who.telegramId } });
    if (account) {
      const user = await this.db.user.findUnique({ where: { id: account.userId } });
      if (!user) throw new UnauthorizedException();
      await this.db.telegramAccount.update({
        where: { telegramId: who.telegramId },
        data: { lastSeenAt: new Date() },
      });
      return await this.access.grant(user, response, cookie);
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
      if (!installation?.registrationOpen && !invite) throw new ConflictException();
      if (
        invite &&
        !(await tx.invitation.count({ where: { tokenHash: tokenHash(invite), expiresAt: { gt: new Date() } } }))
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
      if (invite) await join(tx, created.id, invite);
      return created;
    });
    return await this.access.grant(user, response, cookie);
  }

  @Post('credentials')
  @HttpCode(200)
  async credentials(@Headers('cookie') cookie: string, @Body() body: unknown) {
    const session = await this.access.require(cookie);
    if (session.user.email || session.user.passwordHash)
      throw new ConflictException('У аккаунта уже есть email и пароль.');
    const { email, password } = cleanCredential(body);
    this.access.limit('credentials:' + session.userId);
    const passwordHash = await hashPassword(password);
    try {
      const user = await this.db.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({
          where: { id: session.userId, email: null, passwordHash: null },
          data: { email, passwordHash },
        });
        if (!updated.count) throw new ConflictException('У аккаунта уже есть email и пароль.');
        return tx.user.findUniqueOrThrow({
          where: { id: session.userId },
          select: { id: true, email: true, isAdmin: true },
        });
      });
      return { user };
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('Этот email уже занят.');
      throw error;
    }
  }
}
