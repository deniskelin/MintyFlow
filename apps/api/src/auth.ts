import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  GoneException,
  Headers,
  HttpCode,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Database } from './database.js';
import { join } from './portfolio-access.js';
import { hashPassword } from './password.js';
import { validTimezone } from './timezone.js';
import {
  Access,
  AuthGuard,
  cookieName,
  cookieOptions,
  deviceCookie,
  field,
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
        select: { user: { select: publicFields }, expiresAt: true, trustedUntil: true, idleMinutes: true },
      }));
    if (session) return session;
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

  @Post('register')
  async register(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const { email, password } = credentials(body);
    const invite = field(body, 'invite');
    validatePassword(password);
    this.access.limit(email);
    const passwordHash = await hashPassword(password);
    const session = newSession();
    const user = await this.db.$transaction(async (tx) => {
      // Блокировка действует до фиксации пользователя и закрытия регистрации.
      const [installation] = await tx.$queryRaw<{ initialized: boolean; registrationOpen: boolean }[]>`
        SELECT "initialized", "registrationOpen" FROM "Installation" WHERE id = 1 FOR UPDATE
      `;
      if (!installation?.registrationOpen && !invite) throw new ConflictException();
      if (
        invite &&
        !(await tx.invitation.count({ where: { tokenHash: tokenHash(invite), expiresAt: { gt: new Date() } } }))
      )
        throw new GoneException();
      if (invite && (await tx.user.findUnique({ where: { email } }))) throw new ConflictException();
      const user = await tx.user.create({
        data: { email, passwordHash, isAdmin: !installation?.initialized, sessions: { create: session.data } },
        select: publicFields,
      });
      if (user.isAdmin) {
        await tx.installation.update({
          where: { id: 1 },
          data: { initialized: true, registrationOpen: false },
        });
      }
      if (invite) await join(tx, user.id, invite);
      return user;
    });
    response.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
    return { user, registrationOpen: !invite && !user.isAdmin, expiresAt: session.data.expiresAt };
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Headers('cookie') cookie: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { email } = credentials(body);
    this.access.limit(email);
    const user = await this.db.user.findUnique({ where: { email } });
    return this.access.grant(await this.access.verify(user, body), response, cookie);
  }

  @Post('timezone')
  @HttpCode(200)
  async timezone(@Headers('cookie') cookie: string, @Body() body: unknown) {
    const { userId } = await this.access.require(cookie);
    const timezone = validTimezone(
      body && typeof body === 'object' ? (body as Record<string, unknown>).timezone : undefined,
    );
    const user = await this.db.user.update({
      where: { id: userId },
      data: { timezone },
      select: publicFields,
    });
    return { user };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Headers('cookie') cookie: string | undefined, @Res({ passthrough: true }) response: Response) {
    const hash = sessionHash(cookie);
    const deviceHash = sessionHash(cookie, deviceCookie);
    const targets = [...(hash ? [{ tokenHash: hash }] : []), ...(deviceHash ? [{ deviceHash }] : [])];
    if (targets.length) await this.db.session.deleteMany({ where: { OR: targets } });
    response.clearCookie(cookieName, cookieOptions);
    response.clearCookie(deviceCookie, cookieOptions);
  }
}
