import {
  BadRequestException, CanActivate, ExecutionContext, HttpException, Injectable, UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import type { User } from './generated/prisma/client.js';
import { Database } from './database.js';
import { verifyPassword } from './password.js';
import { checkTotp } from './totp.js';

export const publicFields = { id: true, email: true, isAdmin: true };
export const cookieName = 'mintyflow_session';
export const cookieOptions = {
  path: '/', httpOnly: true, sameSite: 'strict', secure: process.env.APP_ORIGIN?.startsWith('https://'),
} as const;

export class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    http.getResponse<Response>().set('Cache-Control', 'no-store');
    const req = http.getRequest<Request>();
    return req.method === 'GET' || (!!req.headers.origin && req.headers.origin === process.env.APP_ORIGIN);
  }
}

export function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionHash(cookie = '', name = cookieName) {
  const token = cookie.split(';').map(c => c.trim())
    .find(c => c.startsWith(name + '='))?.slice(name.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? tokenHash(token) : null;
}

export function newSession() {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  return { token, data: { tokenHash: tokenHash(token), expiresAt } };
}

export function field(body: unknown, key: string) {
  if (!body || typeof body !== 'object') return '';
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

export function validatePassword(password: string) {
  const length = [...password].length;
  if (length < 15 || length > 128) throw new BadRequestException();
}

@Injectable()
export class Access {
  constructor(private readonly db: Database) {}

  private attempts: { key: string; time: number }[] = [];
  limit(key: string) {
    const time = Date.now();
    this.attempts = this.attempts.filter(attempt => time - attempt.time < 60_000);
    if (this.attempts.length >= 60 || this.attempts.filter(a => a.key === key).length >= 10) {
      throw new HttpException('Too many requests', 429);
    }
    this.attempts.push({ key, time });
  }

  async require(cookie?: string) {
    const hash = sessionHash(cookie);
    const session = hash && await this.db.session.findFirst({
      where: { tokenHash: hash, expiresAt: { gt: new Date() } },
      include: { user: true },
    });
    if (!session) throw new UnauthorizedException();
    return session;
  }

  async confirm(cookie: string, body: unknown) {
    const session = await this.require(cookie);
    this.limit('confirm:' + session.user.id);
    await this.verify(session.user, body);
    return session;
  }

  async verify(user: User | null, body: unknown) {
    const password = field(body, 'password');
    if (!password || [...password].length > 128) throw new UnauthorizedException();
    const valid = await verifyPassword(password, user?.passwordHash);
    if (!valid || !user) throw new UnauthorizedException();
    if (!user.totpSecret) return user;
    const code = field(body, 'code').trim();
    if (!code) throw new UnauthorizedException({ code: 'factor_required' });
    if (/^\d{6}$/.test(code)) {
      const step = checkTotp(user.id, user.totpSecret, code);
      // Даже одновременные запросы не могут дважды принять код одного интервала.
      const changed = await this.db.user.updateMany({
        where: { id: user.id, totpSecret: user.totpSecret, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] },
        data: { lastTotpStep: step },
      });
      if (!changed.count) throw new UnauthorizedException();
    } else {
      const used = await this.db.backupCode.deleteMany({
        where: { userId: user.id, tokenHash: tokenHash(code) },
      });
      if (!used.count) throw new UnauthorizedException();
    }
    return user;
  }

  async grant(user: User, response: Response) {
    const session = newSession();
    await this.db.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await this.db.$transaction(async tx => {
      // Сброс пароля мог произойти, пока проверялись учётные данные.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${user.id}::uuid AND "passwordHash" = ${user.passwordHash}
        AND "totpSecret" IS NOT DISTINCT FROM ${user.totpSecret} FOR UPDATE
      `;
      if (!locked.length) throw new UnauthorizedException();
      await tx.session.create({ data: { userId: user.id, ...session.data } });
    });
    response.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
    return { user: { id: user.id, email: user.email, isAdmin: user.isAdmin }, expiresAt: session.data.expiresAt };
  }
}
