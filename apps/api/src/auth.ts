import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, Header, Headers, HttpCode, HttpException, HttpStatus, Post, Res, UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { Database } from './database.js';
import { hashPassword, verifyPassword } from './password.js';

const publicFields = { id: true, email: true, isAdmin: true };
const cookieName = 'mintyflow_session';
const cookieOptions = {
  path: '/', httpOnly: true, sameSite: 'strict', secure: process.env.APP_ORIGIN?.startsWith('https://'),
} as const;

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function sessionHash(cookie = '') {
  const token = cookie.split(';').map(c => c.trim())
    .find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? tokenHash(token) : null;
}

function newSession() {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  return { token, data: { tokenHash: tokenHash(token), expiresAt } };
}

function checkOrigin(origin: string) {
  if (!origin || origin !== process.env.APP_ORIGIN) throw new ForbiddenException();
}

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
export class AuthController {
  constructor(private readonly db: Database) {}

  // В локальной установке один процесс API. Ограничиваем и число дорогих вычислений Argon2.
  private attempts: { email: string; time: number }[] = [];

  private limitAttempts(email: string) {
    const time = Date.now();
    this.attempts = this.attempts.filter(attempt => time - attempt.time < 60_000);
    if (this.attempts.length >= 60 || this.attempts.filter(a => a.email === email).length >= 10) {
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.attempts.push({ email, time });
  }

  @Get('session')
  @Header('Cache-Control', 'no-store')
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
  @Header('Cache-Control', 'no-store')
  async register(@Headers('origin') origin: string, @Body() body: unknown,
    @Res({ passthrough: true }) response: Response) {
    checkOrigin(origin);
    const { email, password } = credentials(body);
    if ([...password].length < 15) throw new BadRequestException();
    this.limitAttempts(email);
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
  @Header('Cache-Control', 'no-store')
  async login(@Headers('origin') origin: string, @Body() body: unknown,
    @Res({ passthrough: true }) response: Response) {
    checkOrigin(origin);
    const { email, password } = credentials(body);
    this.limitAttempts(email);
    const user = await this.db.user.findUnique({ where: { email } });
    const valid = await verifyPassword(password, user?.passwordHash);
    if (!valid || !user) throw new UnauthorizedException();
    const session = newSession();
    await this.db.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await this.db.session.create({ data: { userId: user.id, ...session.data } });
    response.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
    return { user: { id: user.id, email: user.email, isAdmin: user.isAdmin }, expiresAt: session.data.expiresAt };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Headers('origin') origin: string, @Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) response: Response) {
    checkOrigin(origin);
    const hash = sessionHash(cookie);
    if (hash) await this.db.session.deleteMany({ where: { tokenHash: hash } });
    response.clearCookie(cookieName, cookieOptions);
  }
}
