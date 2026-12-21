import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { DEFAULT_SESSION_MINUTES } from '@mintyflow/contracts';
import type { User } from './generated/prisma/client.js';
import { audit, type AuditInput } from './audit.js';
import { Database } from './database.js';
import { verifyPassword } from './password.js';
import { checkTotp } from './totp.js';

export type AuthSession = Awaited<ReturnType<Access['require']>>;
const requestSessions = new WeakMap<Request, AuthSession>();

// Сессия, уже проверенная на HTTP-шве, переиспользуется следующими интерцепторами без второго запроса.
export function rememberSession(request: Request, session: AuthSession) {
  requestSessions.set(request, session);
}

export function rememberedSession(request: Request) {
  return requestSessions.get(request);
}

export const publicFields = { id: true, email: true, isAdmin: true, timezone: true };
export const cookieName = 'mintyflow_session';
export const deviceCookie = 'mintyflow_device';
export const cookieOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.APP_ORIGIN?.startsWith('https://'),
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

export function cookieToken(cookie = '', name = cookieName) {
  const token = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(name + '='))
    ?.slice(name.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function sessionHash(cookie = '', name = cookieName) {
  const token = cookieToken(cookie, name);
  return token ? tokenHash(token) : null;
}

export function newSession(minutes = DEFAULT_SESSION_MINUTES, until?: Date) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Math.min(Date.now() + minutes * 60_000, until?.getTime() ?? Infinity));
  return { token, data: { tokenHash: tokenHash(token), expiresAt } };
}

export function issueDevice(
  res: Response,
  session: ReturnType<typeof newSession>,
  device: string,
  trustedUntil: Date,
) {
  res.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
  res.cookie(deviceCookie, device, { ...cookieOptions, expires: trustedUntil });
}

export function field(body: unknown, key: string) {
  if (!body || typeof body !== 'object' || !(key in body)) return '';
  const value = (body as { [key: string]: unknown })[key];
  return typeof value === 'string' ? value : '';
}

export function nameOf(body: unknown, max = 80) {
  const name = field(body, 'name').normalize().trim().replace(/\s+/gu, ' ');
  if (!name || name.length > max || /\p{Cc}/u.test(name)) throw new BadRequestException();
  return name;
}

export function validatePassword(password: string) {
  const length = [...password].length;
  if (length < 15 || length > 128) throw new BadRequestException();
}

@Injectable()
export class Access {
  constructor(private readonly db: Database) {}

  private attempts: { key: string; time: number }[] = [];
  private offlineAttempts: { key: string; time: number }[] = [];
  limit(key: string, perKey = 10) {
    const time = Date.now();
    this.attempts = this.attempts.filter((attempt) => time - attempt.time < 60_000);
    const total = Number(process.env.TEST_RATE_LIMIT_TOTAL ?? 60) || 60;
    if (this.attempts.length >= total || this.attempts.filter((a) => a.key === key).length >= perKey) {
      throw new HttpException('Too many requests', 429);
    }
    this.attempts.push({ key, time });
  }
  limitOffline(key: string) {
    const time = Date.now();
    this.offlineAttempts = this.offlineAttempts.filter((attempt) => time - attempt.time < 60_000);
    if (this.offlineAttempts.filter((a) => a.key === key).length >= 10) {
      throw new HttpException('Too many requests', 429);
    }
    this.offlineAttempts.push({ key, time });
  }

  async require(cookie?: string) {
    const hash = sessionHash(cookie);
    const session =
      hash &&
      (await this.db.session.findFirst({
        where: { tokenHash: hash, expiresAt: { gt: new Date() } },
        include: { user: true },
      }));
    if (!session) throw new UnauthorizedException();
    if (session.user.status === 'BLOCKED')
      throw new ForbiddenException({ code: 'blocked', reason: session.user.blockReason ?? '' });
    return session;
  }

  async requireTrusted(cookie?: string) {
    const session = await this.require(cookie);
    const device = sessionHash(cookie, deviceCookie);
    if (
      !session.trustedUntil ||
      session.trustedUntil <= new Date() ||
      !session.deviceHash ||
      session.deviceHash !== device
    )
      throw new UnauthorizedException();
    return session;
  }

  async confirm(cookie: string, body: unknown) {
    const session = await this.require(cookie);
    const confirmLimit = Number(process.env.TEST_CONFIRM_LIMIT ?? 10) || 10;
    this.limit('confirm:' + session.user.id, confirmLimit);
    // Аккаунт без пароля подтверждает действие активной сессией Telegram.
    if (session.user.passwordHash) await this.verify(session.user, body);
    return session;
  }

  async verify(user: User | null, body: unknown) {
    const password = field(body, 'password');
    if (!password || [...password].length > 128) throw new UnauthorizedException();
    const valid = await verifyPassword(password, user?.passwordHash);
    if (!valid || !user) throw new UnauthorizedException();
    // Заблокированный аккаунт отклоняется до расходования кода второго фактора.
    if (user.status === 'BLOCKED') return user;
    if (!user.totpSecret) return user;
    const code = field(body, 'code').trim();
    if (!code) throw new UnauthorizedException({ code: 'factor_required' });
    if (/^\d{6}$/.test(code)) {
      const step = checkTotp(user.id, user.totpSecret, code);
      // Даже одновременные запросы не могут дважды принять код одного интервала.
      const changed = await this.db.user.updateMany({
        where: {
          id: user.id,
          totpSecret: user.totpSecret,
          OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }],
        },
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

  async grant(
    user: User,
    response: Response,
    cookie?: string,
    event?: Omit<AuditInput, 'actorId' | 'targetUserId'>,
  ) {
    if (user.status === 'BLOCKED')
      throw new ForbiddenException({ code: 'blocked', reason: user.blockReason ?? '' });
    const now = new Date();
    const deviceHash = sessionHash(cookie, deviceCookie);
    await this.db.session.deleteMany({
      where: { expiresAt: { lte: now }, OR: [{ trustedUntil: null }, { trustedUntil: { lte: now } }] },
    });
    const result = await this.db.$transaction(async (tx) => {
      // Сброс пароля мог произойти, пока проверялись учётные данные.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${user.id}::uuid AND "passwordHash" IS NOT DISTINCT FROM ${user.passwordHash}::text
        AND "totpSecret" IS NOT DISTINCT FROM ${user.totpSecret} AND "status" = 'ACTIVE' FOR UPDATE
      `;
      if (!locked.length) {
        const fresh = await tx.user.findUnique({
          where: { id: user.id },
          select: { status: true, blockReason: true },
        });
        if (fresh?.status === 'BLOCKED')
          throw new ForbiddenException({ code: 'blocked', reason: fresh.blockReason ?? '' });
        throw new UnauthorizedException();
      }
      const current =
        deviceHash &&
        (await tx.session.findFirst({
          where: { deviceHash, userId: user.id, trustedUntil: { gt: now } },
        }));
      if (current && current.trustedUntil && deviceHash) {
        const session = newSession(current.idleMinutes, current.trustedUntil);
        const device = randomBytes(32).toString('base64url');
        await tx.session.update({
          where: { id: current.id, deviceHash },
          data: { ...session.data, deviceHash: tokenHash(device), deviceIssuedAt: new Date(), pinFailures: 0 },
        });
        if (event) await audit(tx, { actorId: user.id, targetUserId: user.id, ...event });
        return { session, device, trustedUntil: current.trustedUntil, idleMinutes: current.idleMinutes };
      }
      const session = newSession();
      await tx.session.create({ data: { userId: user.id, ...session.data } });
      if (event) await audit(tx, { actorId: user.id, targetUserId: user.id, ...event });
      return { session };
    });
    const { session, device, trustedUntil, idleMinutes } = result;
    if (device && trustedUntil) issueDevice(response, session, device, trustedUntil);
    else {
      response.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
      if (deviceHash) response.clearCookie(deviceCookie, cookieOptions);
    }
    return {
      user: { id: user.id, email: user.email, isAdmin: user.isAdmin, timezone: user.timezone },
      expiresAt: session.data.expiresAt,
      trustedUntil,
      idleMinutes,
    };
  }
}
