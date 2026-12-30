import { auditSecurity } from './security-notifications.js';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import type { ConfirmBody, ResetPasswordInput, TotpEnableInput } from '@mintyflow/contracts';
import { clientOf } from './audit.js';
import { Access, AuthGuard, clearedDeviceTrust, tokenHash, validatePassword } from './access.js';
import { Database } from './database.js';
import { hashPassword } from './password.js';
import { checkTotp, provision } from './totp.js';

function generateCodes() {
  return Array.from({ length: 10 }, () => randomBytes(16).toString('base64url'));
}

@Controller('api/auth')
@UseGuards(AuthGuard)
export class SecurityController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  private pending = new Map<string, { sealed: string; until: number }>();

  @Get('security')
  async status(@Headers('cookie') cookie: string, @Req() req: Request) {
    const { user } = await this.access.require(cookie, clientOf(req));
    const keys = await this.db.passkey.findMany({
      where: { userId: user.id },
      select: {
        id: true,
        rpId: true,
        label: true,
        aaguid: true,
        backedUp: true,
        deviceType: true,
        transports: true,
        platform: true,
        browser: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    const backups = await this.db.backupCode.count({ where: { userId: user.id } });
    return { keys, backups, totp: !!user.totpSecret };
  }

  @Post('totp/start')
  async start(@Headers('cookie') cookie: string, @Body() body: ConfirmBody, @Req() req: Request) {
    const { user, tokenHash } = await this.access.confirm(cookie, body, clientOf(req));
    if (user.totpSecret) throw new ConflictException();
    const { sealed, uri, secret } = provision(user.id, user.email);
    for (const [id, item] of this.pending) {
      if (item.until <= Date.now()) this.pending.delete(id);
    }
    this.pending.set(tokenHash, { sealed, until: Date.now() + 300_000 });
    return { uri, secret };
  }

  @Post('totp/enable')
  async enable(@Headers('cookie') cookie: string, @Body() body: TotpEnableInput, @Req() req: Request) {
    const session = await this.access.require(cookie, clientOf(req));
    const item = this.pending.get(session.tokenHash);
    if (!item || item.until <= Date.now()) throw new UnauthorizedException();
    this.access.limit('enable:' + session.userId);
    const step = checkTotp(session.userId, item.sealed, body.code);
    this.pending.delete(session.tokenHash);
    const codes = generateCodes();
    await this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: session.userId, totpSecret: null, passwordHash: session.user.passwordHash },
        data: { totpSecret: item.sealed, lastTotpStep: step },
      });
      if (!updated.count) throw new ConflictException();
      await tx.backupCode.createMany({
        data: codes.map((code) => ({ userId: session.userId, tokenHash: tokenHash(code) })),
      });
      await tx.session.deleteMany({ where: { userId: session.userId, tokenHash: { not: session.tokenHash } } });
      await tx.device.updateMany({
        where: { userId: session.userId, id: { not: session.deviceId } },
        data: clearedDeviceTrust(),
      });
      await auditSecurity(tx, {
        actorId: session.userId,
        targetUserId: session.userId,
        category: 'security',
        action: 'security.totp.enable',
        client: clientOf(req),
      });
    });
    return { codes };
  }

  @Post('recovery-codes')
  async rotate(@Headers('cookie') cookie: string, @Body() body: ConfirmBody, @Req() req: Request) {
    const { user } = await this.access.confirm(cookie, body, clientOf(req));
    if (!user.totpSecret) throw new ConflictException();
    const codes = generateCodes();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id, totpSecret: user.totpSecret, passwordHash: user.passwordHash },
        data: { backups: { deleteMany: {}, create: codes.map((code) => ({ tokenHash: tokenHash(code) })) } },
      });
      await auditSecurity(tx, {
        actorId: user.id,
        targetUserId: user.id,
        category: 'security',
        action: 'security.recovery_codes',
        client: clientOf(req),
      });
    });
    return { codes };
  }

  @Post('totp/disable')
  @HttpCode(204)
  async disable(@Headers('cookie') cookie: string, @Body() body: ConfirmBody, @Req() req: Request) {
    const { user } = await this.access.confirm(cookie, body, clientOf(req));
    if (!user.totpSecret) throw new ConflictException();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id, totpSecret: user.totpSecret, passwordHash: user.passwordHash },
        data: { totpSecret: null, lastTotpStep: null, backups: { deleteMany: {} } },
      });
      await auditSecurity(tx, {
        actorId: user.id,
        targetUserId: user.id,
        category: 'security',
        action: 'security.totp.disable',
        client: clientOf(req),
      });
    });
  }

  @Post('reset-password')
  @HttpCode(204)
  async reset(
    @Body() body: ResetPasswordInput,
    @Headers('cookie') cookie: string | undefined,
    @Req() req: Request,
  ) {
    this.access.limit('reset');
    const password = body.newPassword;
    validatePassword(password);
    const hash = tokenHash(body.token.trim());
    const record = await this.db.passwordReset.findUnique({ where: { tokenHash: hash } });
    if (!record || record.expiresAt <= new Date()) throw new UnauthorizedException();
    const passwordHash = await hashPassword(password);
    const deviceId = await this.access.deviceIdForClient(cookie, record.userId);
    await this.db.$transaction(async (tx) => {
      const used = await tx.passwordReset.deleteMany({
        where: { tokenHash: hash, expiresAt: { gt: new Date() } },
      });
      if (!used.count) throw new UnauthorizedException();
      const owner = await tx.user.findUnique({
        where: { id: record.userId },
        select: { status: true, blockReason: true },
      });
      if (owner?.status === 'BLOCKED')
        throw new ForbiddenException({ code: 'blocked', reason: owner.blockReason ?? '' });
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.session.deleteMany({ where: { userId: record.userId } });
      await tx.device.updateMany({ where: { userId: record.userId }, data: clearedDeviceTrust() });
      await auditSecurity(tx, {
        actorId: record.userId,
        targetUserId: record.userId,
        category: 'auth',
        action: 'auth.password_reset',
        client: clientOf(req),
        deviceId,
      });
    });
  }
}
