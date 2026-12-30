import { notifyParticipants } from './participant-notifications.js';
import { auditSecurity } from './security-notifications.js';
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
  storedPreferencesSchema,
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
  clearedDeviceTrust,
  clientCookie,
  clientCookieOptions,
  cookieName,
  cookieOptions,
  cookieToken,
  deviceClientData,
  deviceCookie,
  issueSession,
  newSession,
  newToken,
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
  async current(@Headers('cookie') cookie: string | undefined, @Req() req: Request) {
    const hash = sessionHash(cookie);
    const session =
      hash &&
      (await this.db.session.findFirst({
        where: { tokenHash: hash, expiresAt: { gt: new Date() } },
        select: {
          user: { select: { ...publicFields, status: true, blockReason: true } },
          device: true,
          expiresAt: true,
        },
      }));
    if (session) {
      if (session.user.status === 'BLOCKED')
        return {
          user: null,
          blocked: true,
          reason: session.user.blockReason ?? '',
        };
      await this.access.touchDevice(session.device, clientOf(req));
      const user = {
        id: session.user.id,
        email: session.user.email,
        isAdmin: session.user.isAdmin,
        timezone: session.user.timezone,
      };
      return {
        user,
        expiresAt: session.expiresAt,
        trustedUntil: session.device.trustedUntil,
        idleMinutes: session.device.idleMinutes,
      };
    }
    const deviceHash = sessionHash(cookie, deviceCookie);
    if (
      deviceHash &&
      (await this.db.device.findFirst({
        where: {
          trustedHash: deviceHash,
          trustedUntil: { gt: new Date() },
          forgottenAt: null,
          pinHash: { not: null },
        },
        select: { id: true },
      }))
    )
      return { user: null, locked: true, registrationOpen: false };
    const { registrationOpen } = await this.db.installation.findUniqueOrThrow({ where: { id: 1 } });
    return { user: null, registrationOpen };
  }

  @Post('session/renew')
  @HttpCode(200)
  async renew(
    @Headers('cookie') cookie: string,
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const current = await this.access.require(cookie, clientOf(req));
    // Доверенное устройство продлевает сессию только парой cookie через devices/renew.
    if (current.device.trustedUntil) throw new UnauthorizedException();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + DEFAULT_SESSION_MINUTES * 60_000);
    const updated = await this.db.session.updateMany({
      where: { tokenHash: current.tokenHash, expiresAt: { gt: now } },
      data: { expiresAt },
    });
    if (!updated.count) throw new UnauthorizedException();
    await this.access.touchDevice(current.device, clientOf(req), true);
    response.cookie(cookieName, cookieToken(cookie)!, { ...cookieOptions, expires: expiresAt });
    const clientToken = cookieToken(cookie, clientCookie);
    if (clientToken && tokenHash(clientToken) === current.device.clientHash)
      response.cookie(clientCookie, clientToken, clientCookieOptions());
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
    const clientToken = newToken();
    const client = clientOf(req);
    const identity = deviceClientData(client);
    const user = await this.db.$transaction(async (tx) => {
      // Блокировка действует до фиксации пользователя и закрытия регистрации.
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
      if (invite && (await tx.user.findUnique({ where: { email } }))) throw new ConflictException();
      const user = await tx.user.create({
        data: { email, passwordHash, isAdmin: !installation.initialized },
        select: publicFields,
      });
      const device = await tx.device.create({
        data: {
          userId: user.id,
          clientHash: tokenHash(clientToken),
          platform: identity.platform ?? 'Other',
          browser: identity.browser ?? 'Other',
          lastIp: identity.lastIp ?? null,
          lastSeenAt: new Date(),
        },
      });
      await tx.session.create({ data: { userId: user.id, deviceId: device.id, ...session.data } });
      if (user.isAdmin) {
        await tx.installation.update({
          where: { id: 1 },
          data: { initialized: true, registrationOpen: false },
        });
      }
      const joined = invite ? await join(tx, user.id, invite) : null;
      const registrationId = await audit(tx, {
        actorId: user.id,
        targetUserId: user.id,
        category: 'auth',
        action: 'auth.register',
        metadata: { method: 'password', invited: !!invite, admin: user.isAdmin },
        client,
        deviceId: device.id,
      });
      if (joined)
        await notifyParticipants(tx, registrationId, user.id, [joined.portfolioId], {
          category: 'sharing',
          action: 'invitation.accept',
        });
      return user;
    });
    issueSession(response, session, clientToken);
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
          deviceId: await this.access.deviceIdForClient(cookie, user.id),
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
        deviceId: await this.access.deviceIdForClient(cookie, verified.id),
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
  async preferences(@Headers('cookie') cookie: string, @Headers('x-minty-palette') supportsPalette?: string) {
    const { userId, user } = await this.access.require(cookie);
    const preferences = storedPreferencesSchema.nullable().parse(user.preferences);
    // Старые PWA отвергают неизвестные поля в строгой схеме.
    if (preferences && supportsPalette !== '1') delete preferences.paletteId;
    return { userId, revision: user.preferencesRevision, preferences };
  }

  @Post('preferences')
  @HttpCode(200)
  async updatePreferences(@Headers('cookie') cookie: string, @Body() body: PreferencesInput) {
    const { userId, user } = await this.access.require(cookie);
    if (!body) throw new BadRequestException();
    if (body.userId !== userId) throw new ForbiddenException();
    const previous = storedPreferencesSchema.nullable().parse(user.preferences);
    const preferences = previous?.paletteId
      ? { paletteId: previous.paletteId, ...body.preferences }
      : body.preferences;
    const { count } = await this.db.user.updateMany({
      where: { id: userId, preferencesRevision: body.revision },
      data: { preferences, preferencesRevision: { increment: 1 } },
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
    const trustedHash = sessionHash(cookie, deviceCookie);
    await this.db.$transaction(async (tx) => {
      const session = hash
        ? await tx.session.findFirst({ where: { tokenHash: hash }, select: { userId: true, deviceId: true } })
        : null;
      const deviceIds = new Set<string>();
      if (session) deviceIds.add(session.deviceId);
      if (trustedHash) {
        const trusted = await tx.device.findUnique({ where: { trustedHash }, select: { id: true } });
        if (trusted) deviceIds.add(trusted.id);
      }
      let ended = false;
      if (deviceIds.size) {
        const ids = [...deviceIds];
        const removed = await tx.session.deleteMany({ where: { deviceId: { in: ids } } });
        ended = removed.count > 0;
        await tx.device.updateMany({ where: { id: { in: ids } }, data: clearedDeviceTrust() });
      } else if (hash) {
        await tx.session.deleteMany({ where: { tokenHash: hash } });
      }
      if (session)
        await auditSecurity(
          tx,
          {
            actorId: session.userId,
            targetUserId: session.userId,
            category: 'auth',
            action: 'auth.logout',
            client: clientOf(req),
            deviceId: session.deviceId,
          },
          ended,
        );
    });
    response.clearCookie(cookieName, cookieOptions);
    response.clearCookie(deviceCookie, cookieOptions);
  }
}
