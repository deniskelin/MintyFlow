import { auditSecurity } from './security-notifications.js';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
  DEFAULT_DEVICE_IDLE_MINUTES,
  DEFAULT_TRUST_DAYS,
  DEVICE_PRESENCE_TTL_MS,
  type ConfirmBody,
  type DevicePresenceInput,
  type RevokeDeviceInput,
  type RevokeDeviceSessionsInput,
  type TrustDeviceInput,
  type UnlockInput,
  type UpdateDeviceInput,
} from '@mintyflow/contracts';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { clientOf } from './audit.js';
import {
  Access,
  AuthGuard,
  clearedDeviceTrust,
  clientCookie,
  clientCookieOptions,
  cookieName,
  cookieOptions,
  cookieToken,
  clientTokenFor,
  deviceClientData,
  deviceCookie,
  issueTrusted,
  newSession,
  newToken,
  publicFields,
  publicUser,
  sessionHash,
  tokenHash,
} from './access.js';
import { Database } from './database.js';
import { deviceRole, hasDevicePresence } from './device-status.js';
import { hashPassword, verifyPassword } from './password.js';

const key = readFileSync(process.env.PIN_KEY_FILE!);
if (key.length !== 32) throw new Error('Invalid PIN key');

// Браузеры ограничивают срок постоянных cookie 400 днями, поэтому токен устройства
// периодически перевыпускается в пределах срока доверия.
const DEVICE_COOKIE_REFRESH_MS = 300 * 86400000;

function pinInput(body: { pin?: string }, id: string) {
  const pin = body.pin ?? '';
  if (!/^\d{6}$/.test(pin)) throw new BadRequestException();
  return createHmac('sha256', key)
    .update(id + ':' + pin)
    .digest('hex');
}

function deviceName(value: string | undefined) {
  const name = (value ?? '').trim();
  if (!name || name.length > 64 || name.includes('\0')) throw new BadRequestException();
  return name;
}

@Controller('api/auth/devices')
@UseGuards(AuthGuard)
export class DevicesController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async list(@Headers('cookie') cookie: string, @Req() req: Request) {
    const current = await this.access.require(cookie, clientOf(req));
    const now = new Date();
    const rows = await this.db.device.findMany({
      where: { userId: current.userId, forgottenAt: null },
      select: {
        id: true,
        name: true,
        platform: true,
        browser: true,
        lastIp: true,
        lastSeenAt: true,
        presentAt: true,
        createdAt: true,
        trustedUntil: true,
        idleMinutes: true,
        pinHash: true,
        sessions: {
          where: { expiresAt: { gt: now } },
          orderBy: { expiresAt: 'desc' },
          take: 1,
          select: { expiresAt: true },
        },
      },
      orderBy: [{ lastSeenAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });
    const devices = rows.map((device) => {
      const active = device.sessions[0];
      const authorized = !!active;
      const hasPin = !!device.pinHash;
      const trusted = !!device.trustedUntil && device.trustedUntil > now;
      const online = hasDevicePresence(device.presentAt, now, DEVICE_PRESENCE_TTL_MS) && authorized;
      const status = deviceRole({ connected: online, authorized, trusted, hasPin });
      return {
        id: device.id,
        name: device.name,
        deviceName: device.name,
        platform: device.platform,
        browser: device.browser,
        ip: device.lastIp,
        lastSeenAt: device.lastSeenAt,
        createdAt: device.createdAt,
        trustedUntil: device.trustedUntil,
        idleMinutes: device.idleMinutes,
        isCurrent: device.id === current.deviceId,
        status,
        online,
        authorized,
        hasPin,
        trusted,
        expiresAt: active?.expiresAt ?? null,
      };
    });
    return { current: current.deviceId, devices, totp: !!current.user.totpSecret };
  }

  @Post('trust')
  @HttpCode(200)
  async trust(
    @Headers('cookie') cookie: string,
    @Body() body: TrustDeviceInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const name = deviceName(body.name);
    const clientInfo = clientOf(req);
    const current = await this.access.confirm(cookie, body, clientInfo);
    const device = current.device;
    const now = new Date();
    const alreadyTrusted = !!device.trustedUntil && device.trustedUntil > now;
    const days = body.days ?? (alreadyTrusted ? undefined : DEFAULT_TRUST_DAYS);
    const idleMinutes = body.idleMinutes ?? (alreadyTrusted ? device.idleMinutes : DEFAULT_DEVICE_IDLE_MINUTES);
    const pinHash = await hashPassword(pinInput(body, device.id));
    const trustedUntil = days === undefined ? device.trustedUntil! : new Date(now.getTime() + days * 86400000);
    const session = newSession(idleMinutes, trustedUntil);
    const trustedToken = newToken();
    const clientToken = clientTokenFor(cookie, device);
    const result = await this.db.$transaction(async (tx) => {
      await tx.session.update({
        where: { id: current.id },
        data: { ...session.data },
      });
      const updated = await tx.device.update({
        where: { id: device.id },
        data: {
          pinHash,
          pinFailures: 0,
          name,
          idleMinutes,
          trustedUntil,
          trustedHash: tokenHash(trustedToken),
          trustedIssuedAt: now,
          ...(clientToken.changed ? { clientHash: tokenHash(clientToken.token) } : {}),
          ...deviceClientData(clientInfo),
          lastSeenAt: now,
        },
        select: { user: { select: publicFields } },
      });
      await auditSecurity(tx, {
        actorId: current.userId,
        targetUserId: current.userId,
        category: 'security',
        action: 'security.device.trust',
        entityId: device.id,
        metadata: {
          deviceName: name,
          days: days ?? Math.max(1, Math.round((trustedUntil.getTime() - now.getTime()) / 86400000)),
          idleMinutes,
        },
        client: clientInfo,
        deviceId: device.id,
      });
      return updated;
    });
    issueTrusted(res, session, trustedToken, trustedUntil, clientToken.token);
    return {
      user: publicUser(result.user),
      expiresAt: session.data.expiresAt,
      trustedUntil,
      idleMinutes,
    };
  }

  @Post('update')
  @HttpCode(200)
  async update(
    @Headers('cookie') cookie: string,
    @Body() body: UpdateDeviceInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const name = deviceName(body.name);
    const clientInfo = clientOf(req);
    const current = await this.access.confirm(cookie, body, clientInfo);
    const device = current.device;
    const now = new Date();
    const trusted = !!device.pinHash && !!device.trustedHash && !!device.trustedUntil && device.trustedUntil > now;
    const idleMinutes = body.idleMinutes ?? device.idleMinutes;
    const trustedUntil =
      trusted && body.days !== undefined ? new Date(now.getTime() + body.days * 86400000) : device.trustedUntil;
    const expiresAt =
      trusted && trustedUntil
        ? new Date(Math.min(now.getTime() + idleMinutes * 60000, trustedUntil.getTime()))
        : current.expiresAt;
    await this.db.$transaction(async (tx) => {
      await tx.device.update({
        where: { id: device.id },
        data: {
          name,
          idleMinutes,
          ...(trusted && body.days !== undefined ? { trustedUntil: trustedUntil! } : {}),
          lastSeenAt: now,
          ...deviceClientData(clientInfo),
        },
      });
      if (trusted) {
        await tx.session.update({ where: { id: current.id }, data: { expiresAt } });
      }
      await auditSecurity(tx, {
        actorId: current.userId,
        targetUserId: current.userId,
        category: 'security',
        action: 'security.device.update',
        entityId: device.id,
        metadata: { deviceName: name, days: body.days, idleMinutes },
        client: clientInfo,
        deviceId: device.id,
      });
    });
    if (trusted && trustedUntil) {
      const sessionToken = cookieToken(cookie, cookieName);
      const trustedToken = cookieToken(cookie, deviceCookie);
      if (sessionToken) res.cookie(cookieName, sessionToken, { ...cookieOptions, expires: expiresAt });
      if (trustedToken) res.cookie(deviceCookie, trustedToken, { ...cookieOptions, expires: trustedUntil });
    }
    return { trustedUntil: trusted ? trustedUntil : null, idleMinutes, expiresAt };
  }

  @Post('sessions/revoke')
  @HttpCode(204)
  async revokeSessions(
    @Headers('cookie') cookie: string,
    @Body() body: RevokeDeviceSessionsInput,
    @Req() req: Request,
  ) {
    const clientInfo = clientOf(req);
    const current = await this.access.require(cookie, clientInfo);
    const now = new Date();
    if ('id' in body) {
      if (body.id === current.deviceId) throw new BadRequestException();
      await this.db.$transaction(async (tx) => {
        const active = await tx.session.findMany({
          where: { userId: current.userId, deviceId: body.id, expiresAt: { gt: now } },
          select: { id: true },
        });
        await tx.session.deleteMany({ where: { userId: current.userId, deviceId: body.id } });
        await tx.device.updateMany({
          where: { id: body.id, userId: current.userId },
          data: { presentAt: null },
        });
        if (active.length) {
          await auditSecurity(tx, {
            actorId: current.userId,
            targetUserId: current.userId,
            category: 'security',
            action: 'security.session.revoke',
            entityId: body.id,
            client: clientInfo,
            deviceId: current.deviceId,
          });
        }
      });
      return;
    }
    await this.db.$transaction(async (tx) => {
      const active = await tx.session.findMany({
        where: { userId: current.userId, deviceId: { not: current.deviceId }, expiresAt: { gt: now } },
        select: { deviceId: true },
        distinct: ['deviceId'],
      });
      if (!active.length) return;
      await tx.session.deleteMany({
        where: { userId: current.userId, deviceId: { not: current.deviceId } },
      });
      await tx.device.updateMany({
        where: { userId: current.userId, id: { not: current.deviceId } },
        data: { presentAt: null },
      });
      await auditSecurity(tx, {
        actorId: current.userId,
        targetUserId: current.userId,
        category: 'security',
        action: 'security.session.revoke',
        metadata: { count: active.length },
        client: clientInfo,
        deviceId: current.deviceId,
      });
    });
  }

  @Post('presence')
  @HttpCode(204)
  async presence(@Headers('cookie') cookie: string, @Body() body: DevicePresenceInput, @Req() req: Request) {
    const current = await this.access.require(cookie, clientOf(req));
    if (current.demo) return;
    await this.db.device.updateMany({
      where: { id: current.deviceId, userId: current.userId, forgottenAt: null },
      data: { presentAt: body.online ? new Date() : null },
    });
  }

  @Post('offline')
  @HttpCode(200)
  async offline(@Headers('cookie') cookie: string, @Body() body: UnlockInput & ConfirmBody, @Req() req: Request) {
    const clientInfo = clientOf(req);
    const current = await this.access.requireTrusted(cookie, clientInfo);
    const device = current.device;
    this.access.limitOffline('offline:' + device.id);
    if (current.user.passwordHash) await this.access.verify(current.user, body);
    if (!device.pinHash) throw new UnauthorizedException();
    if (!(await verifyPassword(pinInput(body, device.id), device.pinHash)))
      throw new UnauthorizedException({ code: 'pin' });
    await this.access.touchDevice(device, clientInfo, true);
    return {
      trustedUntil: device.trustedUntil!.toISOString(),
      idleMinutes: device.idleMinutes,
    };
  }

  @Post('lock')
  @HttpCode(204)
  async lock(@Headers('cookie') cookie: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const clientInfo = clientOf(req);
    const current = await this.access.require(cookie, clientInfo);
    if (!current.device.trustedUntil) throw new BadRequestException();
    await this.db.$transaction(async (tx) => {
      const removed = await tx.session.deleteMany({ where: { deviceId: current.deviceId } });
      await tx.device.update({ where: { id: current.deviceId }, data: { presentAt: null } });
      await auditSecurity(
        tx,
        {
          actorId: current.userId,
          targetUserId: current.userId,
          category: 'security',
          action: 'security.device.lock',
          entityId: current.deviceId,
          client: clientInfo,
          deviceId: current.deviceId,
        },
        removed.count > 0,
      );
    });
    res.clearCookie(cookieName, cookieOptions);
  }

  @Post('unlock')
  @HttpCode(200)
  async unlock(
    @Headers('cookie') cookie: string,
    @Body() body: UnlockInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const hash = sessionHash(cookie, deviceCookie);
    if (!hash) throw new UnauthorizedException();
    const clientInfo = clientOf(req);
    // Сериализуем попытки на одном устройстве. Ошибку возвращаем после фиксации счётчика.
    const result = await this.db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Device" WHERE "trustedHash" = ${hash} FOR UPDATE
      `;
      if (!row) return null;
      const device = await tx.device.findUnique({ where: { id: row.id } });
      if (
        !device ||
        device.forgottenAt ||
        !device.trustedUntil ||
        device.trustedUntil <= new Date() ||
        !device.pinHash
      )
        return null;
      if (!(await verifyPassword(pinInput(body, device.id), device.pinHash))) {
        const remaining = 4 - device.pinFailures;
        if (remaining <= 0) {
          await tx.session.deleteMany({ where: { deviceId: device.id } });
          await tx.device.update({ where: { id: device.id }, data: clearedDeviceTrust() });
          await auditSecurity(tx, {
            category: 'security',
            action: 'security.device.revoke',
            targetUserId: device.userId,
            entityId: device.id,
            deviceId: device.id,
          });
        } else {
          await tx.device.update({ where: { id: device.id }, data: { pinFailures: { increment: 1 } } });
        }
        return { remaining };
      }
      const session = newSession(device.idleMinutes, device.trustedUntil);
      const trustedToken = newToken();
      const clientToken = clientTokenFor(cookie, device);
      const now = new Date();
      const user = await tx.user.findUniqueOrThrow({
        where: { id: device.userId },
        select: publicFields,
      });
      await tx.session.deleteMany({ where: { deviceId: device.id } });
      await tx.session.create({ data: { userId: device.userId, deviceId: device.id, ...session.data } });
      const updated = await tx.device.update({
        where: { id: device.id },
        data: {
          trustedHash: tokenHash(trustedToken),
          trustedIssuedAt: now,
          pinFailures: 0,
          ...(clientToken.changed ? { clientHash: tokenHash(clientToken.token) } : {}),
          ...deviceClientData(clientInfo),
          lastSeenAt: now,
        },
      });
      await auditSecurity(tx, {
        actorId: device.userId,
        targetUserId: device.userId,
        category: 'security',
        action: 'security.device.unlock',
        entityId: device.id,
        client: clientInfo,
        deviceId: device.id,
      });
      return {
        session,
        trustedToken,
        clientToken: clientToken.token,
        user,
        until: updated.trustedUntil!,
        idleMinutes: updated.idleMinutes,
      };
    });
    if (!result) {
      res.clearCookie(deviceCookie, cookieOptions);
      throw new UnauthorizedException({ remaining: 0 });
    }
    if ('remaining' in result) {
      if (!result.remaining) res.clearCookie(deviceCookie, cookieOptions);
      throw new UnauthorizedException({ remaining: result.remaining });
    }
    issueTrusted(res, result.session, result.trustedToken, result.until, result.clientToken);
    return {
      user: publicUser(result.user),
      expiresAt: result.session.data.expiresAt,
      trustedUntil: result.until,
      idleMinutes: result.idleMinutes,
    };
  }

  @Post('renew')
  @HttpCode(200)
  async renew(@Headers('cookie') cookie: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const clientInfo = clientOf(req);
    const current = await this.access.require(cookie, clientInfo);
    const device = current.device;
    const deviceHash = sessionHash(cookie, deviceCookie);
    if (!deviceHash || !device.trustedHash || device.trustedHash !== deviceHash || !device.trustedUntil)
      throw new UnauthorizedException();
    const now = new Date();
    if (device.trustedUntil <= now) throw new UnauthorizedException();
    const expiresAt = new Date(Math.min(now.getTime() + device.idleMinutes * 60000, device.trustedUntil.getTime()));
    const refreshDevice =
      now.getTime() - (device.trustedIssuedAt ?? device.createdAt).getTime() > DEVICE_COOKIE_REFRESH_MS;
    const trustedToken = refreshDevice ? newToken() : null;
    const clientToken = clientTokenFor(cookie, device);
    await this.db.$transaction(async (tx) => {
      const sessions = await tx.session.updateMany({
        where: { tokenHash: current.tokenHash, deviceId: device.id, expiresAt: { gt: now } },
        data: { expiresAt },
      });
      if (!sessions.count) throw new UnauthorizedException();
      const updated = await tx.device.updateMany({
        where: { id: device.id, trustedHash: deviceHash, trustedUntil: { gt: now }, forgottenAt: null },
        data: {
          ...deviceClientData(clientInfo),
          lastSeenAt: now,
          ...(clientToken.changed ? { clientHash: tokenHash(clientToken.token) } : {}),
          ...(trustedToken ? { trustedHash: tokenHash(trustedToken), trustedIssuedAt: now } : {}),
        },
      });
      if (!updated.count) throw new UnauthorizedException();
    });
    res.cookie(cookieName, cookieToken(cookie)!, { ...cookieOptions, expires: expiresAt });
    res.cookie(clientCookie, clientToken.token, clientCookieOptions());
    if (trustedToken) res.cookie(deviceCookie, trustedToken, { ...cookieOptions, expires: device.trustedUntil });
    return { expiresAt };
  }

  @Post('revoke')
  @HttpCode(204)
  async revoke(
    @Headers('cookie') cookie: string,
    @Body() body: RevokeDeviceInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const clientInfo = clientOf(req);
    const current = await this.access.require(cookie, clientInfo);
    const id = body.id;
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)) {
      throw new BadRequestException();
    }
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      // Забытое устройство остаётся обезличенной записью для журнала:
      // платформа и браузер сохраняются, IP, название, PIN и доверие стираются.
      const forgotten = await tx.device.updateMany({
        where: { id, userId: current.userId, forgottenAt: null },
        data: { ...clearedDeviceTrust(), forgottenAt: now, name: null, lastIp: null },
      });
      await tx.session.deleteMany({ where: { deviceId: id, userId: current.userId } });
      if (forgotten.count) {
        await auditSecurity(tx, {
          actorId: current.userId,
          targetUserId: current.userId,
          category: 'security',
          action: 'security.device.revoke',
          entityId: id,
          client: clientInfo,
          deviceId: current.deviceId,
        });
      }
    });
    if (id === current.deviceId) {
      res.clearCookie(cookieName, cookieOptions);
      res.clearCookie(deviceCookie, cookieOptions);
    }
  }
}
