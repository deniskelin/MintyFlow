import {
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Access, AuthGuard, tokenHash, validatePassword } from './access.js';
import type { ConfirmBody, ResetPasswordInput, TotpEnableInput } from '@mintyflow/contracts';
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
  async status(@Headers('cookie') cookie: string) {
    const { user } = await this.access.require(cookie);
    const keys = await this.db.passkey.findMany({
      where: { userId: user.id },
      select: { id: true, rpId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const backups = await this.db.backupCode.count({ where: { userId: user.id } });
    return { keys, backups, totp: !!user.totpSecret };
  }

  @Post('totp/start')
  async start(@Headers('cookie') cookie: string, @Body() body: ConfirmBody) {
    const { user, tokenHash } = await this.access.confirm(cookie, body);
    if (user.totpSecret) throw new ConflictException();
    const { sealed, uri, secret } = provision(user.id, user.email);
    for (const [id, item] of this.pending) {
      if (item.until <= Date.now()) this.pending.delete(id);
    }
    this.pending.set(tokenHash, { sealed, until: Date.now() + 300_000 });
    return { uri, secret };
  }

  @Post('totp/enable')
  async enable(@Headers('cookie') cookie: string, @Body() body: TotpEnableInput) {
    const session = await this.access.require(cookie);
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
    });
    return { codes };
  }

  @Post('recovery-codes')
  async rotate(@Headers('cookie') cookie: string, @Body() body: ConfirmBody) {
    const { user } = await this.access.confirm(cookie, body);
    if (!user.totpSecret) throw new ConflictException();
    const codes = generateCodes();
    await this.db.user.update({
      where: { id: user.id, totpSecret: user.totpSecret, passwordHash: user.passwordHash },
      data: { backups: { deleteMany: {}, create: codes.map((code) => ({ tokenHash: tokenHash(code) })) } },
    });
    return { codes };
  }

  @Post('totp/disable')
  @HttpCode(204)
  async disable(@Headers('cookie') cookie: string, @Body() body: ConfirmBody) {
    const { user } = await this.access.confirm(cookie, body);
    if (!user.totpSecret) throw new ConflictException();
    await this.db.user.update({
      where: { id: user.id, totpSecret: user.totpSecret, passwordHash: user.passwordHash },
      data: { totpSecret: null, lastTotpStep: null, backups: { deleteMany: {} } },
    });
  }

  @Post('reset-password')
  @HttpCode(204)
  async reset(@Body() body: ResetPasswordInput) {
    this.access.limit('reset');
    const password = body.newPassword;
    validatePassword(password);
    const hash = tokenHash(body.token.trim());
    const record = await this.db.passwordReset.findUnique({ where: { tokenHash: hash } });
    if (!record || record.expiresAt <= new Date()) throw new UnauthorizedException();
    const passwordHash = await hashPassword(password);
    await this.db.$transaction(async (tx) => {
      const used = await tx.passwordReset.deleteMany({
        where: { tokenHash: hash, expiresAt: { gt: new Date() } },
      });
      if (!used.count) throw new UnauthorizedException();
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.session.deleteMany({ where: { userId: record.userId } });
    });
  }
}
