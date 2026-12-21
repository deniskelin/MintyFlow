import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  GoneException,
  Header,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  DEFAULT_SESSION_MINUTES,
  type PreferencesInput,
  type LoginInput,
  type RegisterInput,
  type TimezoneInput,
} from '@mintyflow/contracts';
import { audit, clientOf } from './audit.js';
import { Database } from './database.js';
import { join } from './portfolio-access.js';
import { hashPassword } from './password.js';
import { validTimezone } from './timezone.js';
import {
  Access,
  AuthGuard,
  cookieName,
  cookieOptions,
  cookieToken,
  deviceCookie,
  newSession,
  publicFields,
  sessionHash,
  tokenHash,
  validatePassword,
} from './access.js';

function credentials(body: unknown) {
  if (
    !body ||
    typeof body !== 'object' ||
    !('email' in body) ||
    !('password' in body) ||
    typeof body.email !== 'string' ||
    typeof body.password !== 'string'
  ) {
    throw new BadRequestException();
  }
  const email = body.email.trim().toLowerCase();
  const password = body.password;
  if (
    email.length > 254 ||
    email.includes('\0') ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !password ||
    [...password].length > 128
  ) {
    throw new BadRequestException();
  }
  return { email, password };
}

@Controller('api/auth')
@UseGuards(AuthGuard)
export class AuthController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get('session')
  async current(@Headers('cookie') cookie?: string) {
    const hash = sessionHash(cookie);
    const session =
      hash &&
      (await this.db.session.findFirst({
        where: { tokenHash: hash, expiresAt: { gt: new Date() } },
        select: {
          user: { select: { ...publicFields, status: true, blockReason: true } },
          expiresAt: true,
          trustedUntil: true,
          idleMinutes: true,
        },
      }));
    if (session) {
      if (session.user.status === 'BLOCKED')
        return { user: null, blocked: true, reason: session.user.blockReason ?? '' };
      const user = {
        id: session.user.id,
        email: session.user.email,
        isAdmin: session.user.isAdmin,
        timezone: session.user.timezone,
      };
      return { ...session, user };
    }
    const deviceHash = sessionHash(cookie, deviceCookie);
    if (
      deviceHash &&
      (await this.db.session.findFirst({
        where: { deviceHash, trustedUntil: { gt: new Date() } },
        select: { id: true },
      }))
    )
      return { user: null, locked: true, registrationOpen: false };
    const { registrationOpen } = await this.db.installation.findUniqueOrThrow({ where: { id: 1 } });
    return { user: null, registrationOpen };
  }

  @Post('session/renew')
  @HttpCode(200)
  async renew(@Headers('cookie') cookie: string, @Res({ passthrough: true }) response: Response) {
    const current = await this.access.require(cookie);
    // Доверенное устройство продлевает сессию только парой cookie через devices/renew.
    if (current.trustedUntil || current.deviceHash) throw new UnauthorizedException();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + DEFAULT_SESSION_MINUTES * 60_000);
    const updated = await this.db.session.updateMany({
      where: { tokenHash: current.tokenHash, expiresAt: { gt: now } },
      data: { expiresAt },
    });
    if (!updated.count) throw new UnauthorizedException();
    response.cookie(cookieName, cookieToken(cookie)!, { ...cookieOptions, expires: expiresAt });
    return { expiresAt };
  }

  @Post('register')
  async register(@Body() body: RegisterInput, @Req() req: Request, @Res({ passthrough: true }) response: Response) {
    const { email, password } = credentials(body);
    const invite = body.invite ?? '';
    validatePassword(password);
    this.access.limit(email);
    const passwordHash = await hashPassword(password);
    const session = newSession();
    const client = clientOf(req);
    const user = await this.db.$transaction(async (tx) => {
      // Блокировка действует до фиксации пользователя и закрытия регистрации.
      const [installation] = await tx.$queryRaw<{ initialized: boolean; registrationOpen: boolean }[]>`
        SELECT "initialized", "registrationOpen" FROM "Installation" WHERE id = 1 FOR UPDATE
      `;
      if (!installation) throw new ConflictException();
      if (!installation.registrationOpen && !invite) throw new ConflictException();
      if (
        invite &&
        !(await tx.invitation.count({ where: { tokenHash: tokenHash(invite), expiresAt: { gt: new Date() } } }))
      )
        throw new GoneException();
      if (invite && (await tx.user.findUnique({ where: { email } }))) throw new ConflictException();
      const user = await tx.user.create({
        data: { email, passwordHash, isAdmin: !installation.initialized, sessions: { create: session.data } },
        select: publicFields,
      });
      if (user.isAdmin) {
        await tx.installation.update({
          where: { id: 1 },
          data: { initialized: true, registrationOpen: false },
        });
      }
      if (invite) await join(tx, user.id, invite);
      await audit(tx, {
        actorId: user.id,
        targetUserId: user.id,
        category: 'auth',
        action: 'auth.register',
        metadata: { method: 'password', invited: !!invite, admin: user.isAdmin },
        client,
      });
      return user;
    });
    response.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
    return { user, registrationOpen: !invite && !user.isAdmin, expiresAt: session.data.expiresAt };
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: LoginInput,
    @Headers('cookie') cookie: string,
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { email } = credentials(body);
    this.access.limit(email);
    const user = await this.db.user.findUnique({ where: { email } });
    const client = clientOf(req);
    let verified;
    try {
      verified = await this.access.verify(user, body);
    } catch (error) {
      if (user)
        await audit(this.db, {
          targetUserId: user.id,
          category: 'auth',
          action: 'auth.login',
          result: 'FAILED',
          metadata: { method: 'password' },
          client,
        });
      throw error;
    }
    if (verified.status === 'BLOCKED') {
      await audit(this.db, {
        targetUserId: verified.id,
        category: 'auth',
        action: 'auth.login',
        result: 'DENIED',
        metadata: { method: 'password', blocked: true },
        client,
      });
      throw new ForbiddenException({ code: 'blocked', reason: verified.blockReason ?? '' });
    }
    return this.access.grant(verified, response, cookie, {
      category: 'auth',
      action: 'auth.login',
      metadata: { method: 'password' },
      client,
    });
  }

  @Get('preferences')
  @Header('Cache-Control', 'no-store')
  async preferences(@Headers('cookie') cookie: string) {
    const { userId, user } = await this.access.require(cookie);
    return { userId, revision: user.preferencesRevision, preferences: user.preferences };
  }

  @Post('preferences')
  @HttpCode(200)
  async updatePreferences(@Headers('cookie') cookie: string, @Body() body: PreferencesInput) {
    const { userId } = await this.access.require(cookie);
    if (!body) throw new BadRequestException();
    if (body.userId !== userId) throw new ForbiddenException();
    const { count } = await this.db.user.updateMany({
      where: { id: userId, preferencesRevision: body.revision },
      data: { preferences: body.preferences, preferencesRevision: { increment: 1 } },
    });
    if (!count) throw new ConflictException();
    return { ...body, revision: body.revision + 1 };
  }

  @Post('timezone')
  @HttpCode(200)
  async timezone(@Headers('cookie') cookie: string, @Body() body: TimezoneInput) {
    const { userId } = await this.access.require(cookie);
    const timezone = validTimezone(body.timezone);
    const user = await this.db.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: userId },
        data: { timezone },
        select: publicFields,
      });
      await audit(tx, {
        actorId: userId,
        targetUserId: userId,
        category: 'profile',
        action: 'profile.timezone',
        metadata: { timezone },
      });
      return user;
    });
    return { user };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Headers('cookie') cookie: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const hash = sessionHash(cookie);
    const deviceHash = sessionHash(cookie, deviceCookie);
    const targets = [...(hash ? [{ tokenHash: hash }] : []), ...(deviceHash ? [{ deviceHash }] : [])];
    await this.db.$transaction(async (tx) => {
      const session = hash
        ? await tx.session.findFirst({ where: { tokenHash: hash }, select: { userId: true } })
        : null;
      if (targets.length) await tx.session.deleteMany({ where: { OR: targets } });
      if (session)
        await audit(tx, {
          actorId: session.userId,
          targetUserId: session.userId,
          category: 'auth',
          action: 'auth.logout',
          client: clientOf(req),
        });
    });
    response.clearCookie(cookieName, cookieOptions);
    response.clearCookie(deviceCookie, cookieOptions);
  }
}
