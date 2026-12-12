import {
  BadRequestException, Body, ConflictException, Controller, Get,
  Headers, HttpCode, Post, Res, UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Database } from './database.js';
import { hashPassword } from './password.js';
import {
  Access, AuthGuard, cookieName, cookieOptions, newSession, publicFields, sessionHash, validatePassword,
} from './access.js';
function credentials(body: unknown) {
  if (!body || typeof body !== 'object' || !('email' in body) || !('password' in body)
    || typeof body.email !== 'string' || typeof body.password !== 'string') {
    throw new BadRequestException();
  }
  const email = body.email.trim().toLowerCase();
  const password = body.password;
  if (email.length > 254 || email.includes('\0') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !password || [...password].length > 128) {
    throw new BadRequestException();
  }
  return { email, password };
}

@Controller('api/auth')
@UseGuards(AuthGuard)
export class AuthController {
  constructor(private readonly db: Database, private readonly access: Access) {}

  @Get('session')
  async current(@Headers('cookie') cookie?: string) {
    const hash = sessionHash(cookie);
    const session = hash && await this.db.session.findFirst({
      where: { tokenHash: hash, expiresAt: { gt: new Date() } },
      select: { user: { select: publicFields }, expiresAt: true },
    });
    if (session) return session;
    const { registrationOpen } = await this.db.installation.findUniqueOrThrow({ where: { id: 1 } });
    return { user: null, registrationOpen };
  }

  @Post('register')
  async register(@Body() body: unknown,
    @Res({ passthrough: true }) response: Response) {
    const { email, password } = credentials(body);
    validatePassword(password);
    this.access.limit(email);
    const passwordHash = await hashPassword(password);
    const session = newSession();
    const user = await this.db.$transaction(async tx => {
      // Блокировка действует до фиксации пользователя и закрытия регистрации.
      const [installation] = await tx.$queryRaw<{ initialized: boolean; registrationOpen: boolean }[]>`
        SELECT "initialized", "registrationOpen" FROM "Installation" WHERE id = 1 FOR UPDATE
      `;
      if (!installation?.registrationOpen) throw new ConflictException();
      const user = await tx.user.create({
        data: { email, passwordHash, isAdmin: !installation.initialized, sessions: { create: session.data } },
        select: publicFields,
      });
      if (user.isAdmin) {
        await tx.installation.update({
          where: { id: 1 }, data: { initialized: true, registrationOpen: false },
        });
      }
      return user;
    });
    response.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
    return { user, registrationOpen: !user.isAdmin, expiresAt: session.data.expiresAt };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown,
    @Res({ passthrough: true }) response: Response) {
    const { email } = credentials(body);
    this.access.limit(email);
    const user = await this.db.user.findUnique({ where: { email } });
    return this.access.grant(await this.access.verify(user, body), response);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) response: Response) {
    const hash = sessionHash(cookie);
    if (hash) await this.db.session.deleteMany({ where: { tokenHash: hash } });
    response.clearCookie(cookieName, cookieOptions);
  }
}
