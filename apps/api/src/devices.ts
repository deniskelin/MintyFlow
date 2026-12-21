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
  type ConfirmBody,
  type RevokeDeviceInput,
  type TrustDeviceInput,
  type UnlockInput,
} from '@mintyflow/contracts';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { audit, clientOf } from './audit.js';
import {
  Access,
  AuthGuard,
  cookieName,
  cookieOptions,
  cookieToken,
  deviceCookie,
  issueDevice,
  newSession,
  publicFields,
  sessionHash,
  tokenHash,
} from './access.js';
import { Database } from './database.js';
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

const state = { user: { select: publicFields }, expiresAt: true, trustedUntil: true, idleMinutes: true };

@Controller('api/auth/devices')
@UseGuards(AuthGuard)
export class DevicesController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async list(@Headers('cookie') cookie: string) {
    const current = await this.access.require(cookie);
    const now = new Date();
    const devices = await this.db.session.findMany({
      where: { userId: current.userId, OR: [{ expiresAt: { gt: now } }, { trustedUntil: { gt: now } }] },
      select: { id: true, deviceName: true, createdAt: true, trustedUntil: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return { current: current.id, devices, totp: !!current.user.totpSecret };
  }

  @Post('trust')
  @HttpCode(200)
  async trust(
    @Headers('cookie') cookie: string,
    @Body() body: TrustDeviceInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const name = (body.name ?? '').trim();
    if (!name || name.length > 64 || name.includes('\0')) throw new BadRequestException();
    const days = body.days ?? DEFAULT_TRUST_DAYS;
    const idleMinutes = body.idleMinutes ?? DEFAULT_DEVICE_IDLE_MINUTES;
    const current = await this.access.confirm(cookie, body);
    const pinHash = await hashPassword(pinInput(body, current.id));
    const trustedUntil = new Date(Date.now() + days * 86400000);
    const session = newSession(idleMinutes, trustedUntil);
    const device = randomBytes(32).toString('base64url');
    const result = await this.db.$transaction(async (tx) => {
      const updated = await tx.session.update({
        where: { tokenHash: current.tokenHash, expiresAt: { gt: new Date() } },
        data: {
          ...session.data,
          deviceHash: tokenHash(device),
          deviceIssuedAt: new Date(),
          deviceName: name,
          pinHash,
          pinFailures: 0,
          trustedUntil,
          idleMinutes,
        },
        select: state,
      });
      await audit(tx, {
        actorId: current.userId,
        targetUserId: current.userId,
        category: 'security',
        action: 'security.device.trust',
        entityId: current.id,
        metadata: { deviceName: name, days, idleMinutes },
        client: clientOf(req),
      });
      return updated;
    });
    issueDevice(res, session, device, trustedUntil);
    return result;
  }

  @Post('offline')
  @HttpCode(200)
  async offline(@Headers('cookie') cookie: string, @Body() body: UnlockInput & ConfirmBody) {
    const current = await this.access.requireTrusted(cookie);
    this.access.limitOffline('offline:' + current.id);
    if (current.user.passwordHash) await this.access.verify(current.user, body);
    if (!current.pinHash) throw new UnauthorizedException();
    if (!(await verifyPassword(pinInput(body, current.id), current.pinHash)))
      throw new UnauthorizedException({ code: 'pin' });
    return {
      trustedUntil: current.trustedUntil!.toISOString(),
      idleMinutes: current.idleMinutes,
    };
  }

  @Post('lock')
  @HttpCode(204)
  async lock(@Headers('cookie') cookie: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const current = await this.access.require(cookie);
    if (!current.trustedUntil) throw new BadRequestException();
    await this.db.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { tokenHash: current.tokenHash },
        data: { expiresAt: new Date(), tokenHash: newSession().data.tokenHash },
      });
      await audit(tx, {
        actorId: current.userId,
        targetUserId: current.userId,
        category: 'security',
        action: 'security.device.lock',
        client: clientOf(req),
      });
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
    // Сериализуем попытки на одном устройстве. Ошибку возвращаем после фиксации счётчика.
    const result = await this.db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Session" WHERE "deviceHash" = ${hash} FOR UPDATE
      `;
      if (!row) return null;
      const current = await tx.session.findUnique({ where: { id: row.id } });
      if (!current?.trustedUntil || current.trustedUntil <= new Date() || !current.pinHash) return null;
      if (!(await verifyPassword(pinInput(body, row.id), current.pinHash))) {
        const remaining = 4 - current.pinFailures;
        if (remaining <= 0) await tx.session.delete({ where: { id: row.id } });
        else await tx.session.update({ where: { id: row.id }, data: { pinFailures: { increment: 1 } } });
        return { remaining };
      }
      const session = newSession(current.idleMinutes, current.trustedUntil);
      const device = randomBytes(32).toString('base64url');
      const status = await tx.session.update({
        where: { id: row.id },
        data: { ...session.data, deviceHash: tokenHash(device), deviceIssuedAt: new Date(), pinFailures: 0 },
        select: state,
      });
      await audit(tx, {
        actorId: status.user.id,
        targetUserId: status.user.id,
        category: 'security',
        action: 'security.device.unlock',
        client: clientOf(req),
      });
      return { session, device, status, until: current.trustedUntil };
    });
    if (!result || !result.session) {
      const remaining = result?.remaining ?? 0;
      if (!remaining) res.clearCookie(deviceCookie, cookieOptions);
      throw new UnauthorizedException({ remaining });
    }
    issueDevice(res, result.session, result.device, result.until);
    return result.status;
  }

  @Post('renew')
  @HttpCode(200)
  async renew(@Headers('cookie') cookie: string, @Res({ passthrough: true }) res: Response) {
    const current = await this.access.require(cookie);
    const deviceHash = sessionHash(cookie, deviceCookie);
    if (!deviceHash || current.deviceHash !== deviceHash || !current.trustedUntil)
      throw new UnauthorizedException();
    const now = new Date();
    const expiresAt = new Date(
      Math.min(now.getTime() + current.idleMinutes * 60000, current.trustedUntil.getTime()),
    );
    const refreshDevice = now.getTime() - current.deviceIssuedAt.getTime() > DEVICE_COOKIE_REFRESH_MS;
    const device = refreshDevice ? randomBytes(32).toString('base64url') : null;
    const updated = await this.db.session.updateMany({
      where: { tokenHash: current.tokenHash, deviceHash, expiresAt: { gt: now }, trustedUntil: { gt: now } },
      data: {
        expiresAt,
        ...(device ? { deviceHash: tokenHash(device), deviceIssuedAt: now } : {}),
      },
    });
    if (!updated.count) throw new UnauthorizedException();
    res.cookie(cookieName, cookieToken(cookie)!, { ...cookieOptions, expires: expiresAt });
    if (device) res.cookie(deviceCookie, device, { ...cookieOptions, expires: current.trustedUntil });
    return { expiresAt };
  }

  @Post('revoke')
  @HttpCode(204)
  async revoke(@Headers('cookie') cookie: string, @Body() body: RevokeDeviceInput, @Req() req: Request) {
    const current = await this.access.require(cookie);
    const id = body.id;
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id) || id === current.id) {
      throw new BadRequestException();
    }
    await this.db.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { id, userId: current.userId } });
      await audit(tx, {
        actorId: current.userId,
        targetUserId: current.userId,
        category: 'security',
        action: 'security.device.revoke',
        entityId: id,
        client: clientOf(req),
      });
    });
  }
}
