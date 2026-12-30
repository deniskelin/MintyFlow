import { auditSecurity } from './security-notifications.js';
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
import type { Device, User } from './generated/prisma/client.js';
import { setAuditDevice, setDemoContext, type AuditClient, type AuditInput } from './audit.js';
import { demoCookie, type DemoInfo } from './demo/shared.js';
import { Database } from './database.js';
import { detectDevice } from './device-info.js';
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
export const clientCookie = 'mintyflow_client';
export const deviceCookie = 'mintyflow_device';
export const cookieOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.APP_ORIGIN?.startsWith('https://'),
} as const;

// Браузеры ограничивают срок постоянных cookie 400 днями.
export const CLIENT_COOKIE_MAX_AGE_MS = 400 * 86400000;
export const ACTIVITY_THROTTLE_MS = 5 * 60000;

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

export function newToken() {
  return randomBytes(32).toString('base64url');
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
  const token = newToken();
  const expiresAt = new Date(Math.min(Date.now() + minutes * 60_000, until?.getTime() ?? Infinity));
  return { token, data: { tokenHash: tokenHash(token), expiresAt } };
}

export function publicUser(user: Pick<User, 'id' | 'email' | 'isAdmin' | 'timezone'>) {
  return { id: user.id, email: user.email, isAdmin: user.isAdmin, timezone: user.timezone };
}

// Очистка доверия всегда совпадает с завершением доступа, поэтому активное
// присутствие устройства тоже сбрасывается.
export function clearedDeviceTrust() {
  return {
    pinHash: null,
    pinFailures: 0,
    trustedUntil: null,
    trustedHash: null,
    trustedIssuedAt: null,
    presentAt: null,
  };
}

export function clientCookieOptions() {
  return { ...cookieOptions, expires: new Date(Date.now() + CLIENT_COOKIE_MAX_AGE_MS) };
}

export function issueSession(res: Response, session: ReturnType<typeof newSession>, clientToken?: string) {
  res.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
  if (clientToken) res.cookie(clientCookie, clientToken, clientCookieOptions());
}

export function issueTrusted(
  res: Response,
  session: ReturnType<typeof newSession>,
  trustedToken: string,
  trustedUntil: Date,
  clientToken?: string,
) {
  res.cookie(cookieName, session.token, { ...cookieOptions, expires: session.data.expiresAt });
  if (clientToken) res.cookie(clientCookie, clientToken, clientCookieOptions());
  res.cookie(deviceCookie, trustedToken, { ...cookieOptions, expires: trustedUntil });
}

// Если cookie браузера нет или она от другого устройства, выпускаем новую и привязываем к текущему устройству.
export function clientTokenFor(cookie: string | undefined, device: Pick<Device, 'clientHash'>) {
  const presented = cookieToken(cookie, clientCookie);
  if (presented && tokenHash(presented) === device.clientHash) return { token: presented, changed: false };
  return { token: newToken(), changed: true };
}

export function deviceClientData(client?: AuditClient) {
  const info = detectDevice(client?.userAgent);
  // Неизвестный User-Agent (например, служебный клиент) не затирает распознанные платформу и браузер.
  const known = !!client?.userAgent?.trim() && info.browser !== 'Other';
  return {
    ...(known ? { platform: info.platform, browser: info.browser } : {}),
    ...(client?.ip ? { lastIp: client.ip.slice(0, 64) } : {}),
  };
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

type GrantTxResult = {
  session: ReturnType<typeof newSession>;
  clientToken: string;
  trustedToken: string | null;
  trustedUntil: Date | null;
  idleMinutes: number | null;
};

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

  async touchDevice(device: Device, client?: AuditClient, force = false) {
    const now = new Date();
    const info = detectDevice(client?.userAgent);
    const ip = client?.ip ? client.ip.slice(0, 64) : null;
    const agent = client?.userAgent?.trim() && info.browser !== 'Other' ? client.userAgent : null;
    const due =
      force ||
      now.getTime() - device.lastSeenAt.getTime() >= ACTIVITY_THROTTLE_MS ||
      (!!ip && ip !== device.lastIp) ||
      (!!agent && (info.platform !== device.platform || info.browser !== device.browser));
    if (!due) return;
    await this.db.device.updateMany({
      where: { id: device.id },
      data: {
        lastSeenAt: now,
        ...(ip ? { lastIp: ip } : {}),
        ...(agent ? { platform: info.platform, browser: info.browser } : {}),
      },
    });
  }

  async require(cookie?: string, client?: AuditClient) {
    const demoHash = sessionHash(cookie, demoCookie);
    if (demoHash) {
      const cabinet = await this.db.demoCabinet.findUnique({
        where: { tokenHash: demoHash },
        include: { user: true },
      });
      if (!cabinet || cabinet.expiresAt.getTime() <= Date.now())
        throw new UnauthorizedException({ code: 'demo_expired', message: 'Демо-сессия завершена.' });
      setAuditDevice(null);
      setDemoContext(true);
      return {
        id: cabinet.id,
        createdAt: cabinet.createdAt,
        tokenHash: demoHash,
        userId: cabinet.userId,
        user: cabinet.user,
        deviceId: null as unknown as string,
        device: null as unknown as Device,
        expiresAt: cabinet.expiresAt,
        demo: { cabinetId: cabinet.id, fixture: cabinet.fixture, sourceUserId: cabinet.sourceUserId },
      };
    }
    setDemoContext(false);
    const hash = sessionHash(cookie);
    const session =
      hash &&
      (await this.db.session.findFirst({
        where: { tokenHash: hash, expiresAt: { gt: new Date() }, user: { kind: 'USER' } },
        include: { user: true, device: true },
      }));
    if (!session) throw new UnauthorizedException();
    if (session.user.status === 'BLOCKED')
      throw new ForbiddenException({ code: 'blocked', reason: session.user.blockReason ?? '' });
    setAuditDevice(session.deviceId);
    await this.touchDevice(session.device, client);
    return { ...session, demo: null as DemoInfo | null };
  }

  async deviceIdForClient(cookie: string | undefined, userId: string) {
    const presented = cookieToken(cookie, clientCookie);
    if (!presented) return null;
    const device = await this.db.device.findFirst({
      where: { clientHash: tokenHash(presented), userId, forgottenAt: null },
      select: { id: true },
    });
    return device?.id ?? null;
  }

  async requireTrusted(cookie?: string, client?: AuditClient) {
    const session = await this.require(cookie, client);
    if (session.demo) throw new UnauthorizedException({ code: 'demo_expired', message: 'Демо-сессия завершена.' });
    const device = session.device;
    const trusted = sessionHash(cookie, deviceCookie);
    if (
      !device ||
      device.forgottenAt ||
      !device.trustedUntil ||
      device.trustedUntil <= new Date() ||
      !device.trustedHash ||
      !trusted ||
      device.trustedHash !== trusted
    )
      throw new UnauthorizedException();
    return session;
  }

  async confirm(cookie: string, body: unknown, client?: AuditClient) {
    const session = await this.require(cookie, client);
    if (session.demo)
      throw new ForbiddenException({ code: 'demo_forbidden', message: 'Действие недоступно в демо-режиме.' });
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
    await this.db.session.deleteMany({ where: { expiresAt: { lte: now } } });
    const client = event?.client;
    const info = deviceClientData(client);
    const presentedClient = cookieToken(cookie, clientCookie);
    const presentedClientHash = presentedClient ? tokenHash(presentedClient) : null;
    const presentedTrustedHash = sessionHash(cookie, deviceCookie);
    const result = await this.db.$transaction(async (tx): Promise<GrantTxResult> => {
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
      let device = presentedClientHash
        ? await tx.device.findFirst({
            where: { clientHash: presentedClientHash, userId: user.id, forgottenAt: null },
          })
        : null;
      let clientToken = presentedClient;
      if (!device) {
        clientToken = newToken();
        device = await tx.device.create({
          data: {
            userId: user.id,
            clientHash: tokenHash(clientToken),
            platform: info.platform ?? 'Other',
            browser: info.browser ?? 'Other',
            lastIp: info.lastIp ?? null,
            lastSeenAt: now,
          },
        });
      } else {
        await tx.device.update({
          where: { id: device.id },
          data: { ...info, lastSeenAt: now },
        });
      }
      const trusted =
        !!device.trustedUntil &&
        device.trustedUntil > now &&
        !!device.trustedHash &&
        !!presentedTrustedHash &&
        device.trustedHash === presentedTrustedHash;
      if (trusted) {
        const trustedToken = newToken();
        const session = newSession(device.idleMinutes, device.trustedUntil!);
        await tx.session.deleteMany({ where: { deviceId: device.id } });
        await tx.session.create({ data: { userId: user.id, deviceId: device.id, ...session.data } });
        await tx.device.update({
          where: { id: device.id },
          data: { trustedHash: tokenHash(trustedToken), trustedIssuedAt: now, pinFailures: 0 },
        });
        if (event)
          await auditSecurity(tx, { actorId: user.id, targetUserId: user.id, ...event, deviceId: device.id });
        return {
          session,
          clientToken: clientToken!,
          trustedToken,
          trustedUntil: device.trustedUntil,
          idleMinutes: device.idleMinutes,
        };
      }
      if (device.trustedUntil || device.trustedHash || device.pinHash || device.pinFailures) {
        await tx.device.update({ where: { id: device.id }, data: clearedDeviceTrust() });
      }
      const session = newSession();
      await tx.session.create({ data: { userId: user.id, deviceId: device.id, ...session.data } });
      if (event)
        await auditSecurity(tx, { actorId: user.id, targetUserId: user.id, ...event, deviceId: device.id });
      return {
        session,
        clientToken: clientToken!,
        trustedToken: null,
        trustedUntil: null,
        idleMinutes: null,
      };
    });
    if (result.trustedToken && result.trustedUntil) {
      issueTrusted(response, result.session, result.trustedToken, result.trustedUntil, result.clientToken);
      return {
        user: publicUser(user),
        expiresAt: result.session.data.expiresAt,
        trustedUntil: result.trustedUntil,
        idleMinutes: result.idleMinutes ?? undefined,
      };
    }
    issueSession(response, result.session, result.clientToken);
    if (presentedTrustedHash) response.clearCookie(deviceCookie, cookieOptions);
    return {
      user: publicUser(user),
      expiresAt: result.session.data.expiresAt,
    };
  }
}
