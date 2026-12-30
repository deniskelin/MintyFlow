import { auditSecurity } from './security-notifications.js';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, Response } from 'express';
import type { ConfirmBody, PasskeyRemoveInput, PasskeyRenameInput } from '@mintyflow/contracts';
import { audit, clientOf } from './audit.js';
import { Access, AuthGuard, cookieOptions, sessionHash, tokenHash } from './access.js';
import { Database } from './database.js';
import { detectDevice } from './device-info.js';

const origin = process.env.APP_ORIGIN!;
const host = new URL(origin).hostname;
const rpID = process.env.WEBAUTHN_RP_ID || host;
const flowCookie = 'mintyflow_webauthn';
const verification = { expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true };

type Pending = { challenge: string; until: number; session: string | null };

@Controller('api/auth/passkeys')
@UseGuards(AuthGuard)
export class PasskeysController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  private pending = new Map<string, Pending>();

  private begin(res: Response, challenge: string, session: string | null) {
    if (
      isIP(host) ||
      (host !== rpID && !host.endsWith('.' + rpID)) ||
      (host !== 'localhost' && !origin.startsWith('https://'))
    )
      throw new BadRequestException();
    for (const [id, item] of this.pending) {
      if (item.until <= Date.now()) this.pending.delete(id);
    }
    const token = randomBytes(32).toString('base64url');
    this.pending.set(tokenHash(token), { session, challenge, until: Date.now() + 120_000 });
    res.cookie(flowCookie, token, { ...cookieOptions, maxAge: 120_000 });
  }

  private take(cookie: string, session: string | null) {
    const hash = sessionHash(cookie, flowCookie);
    if (!hash) throw new UnauthorizedException();
    const flow = this.pending.get(hash);
    this.pending.delete(hash);
    if (!flow || flow.session !== session || flow.until <= Date.now()) throw new UnauthorizedException();
    return flow.challenge;
  }

  @Post('enroll')
  async enroll(
    @Headers('cookie') cookie: string,
    @Body() body: ConfirmBody,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.access.confirm(cookie, body);
    const additional = body.mode === 'additional';
    const keys = additional
      ? []
      : await this.db.passkey.findMany({
          where: { userId: session.userId, rpId: rpID },
          select: { id: true },
        });
    const options = await generateRegistrationOptions({
      rpName: 'MintyFlow',
      rpID,
      userName: session.user.email ?? session.userId,
      userID: new TextEncoder().encode(session.userId),
      excludeCredentials: keys,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      extensions: { prf: {} },
    });
    this.begin(res, options.challenge, session.tokenHash);
    return options;
  }

  @Post('register')
  @HttpCode(204)
  async register(@Headers('cookie') cookie: string, @Body() body: RegistrationResponseJSON, @Req() req: Request) {
    const session = await this.access.require(cookie);
    const expectedChallenge = this.take(cookie, session.tokenHash);
    const result = await verifyRegistrationResponse({ ...verification, response: body, expectedChallenge }).catch(
      () => null,
    );
    if (!result?.verified) throw new UnauthorizedException();
    const info = result.registrationInfo;
    const { id, publicKey, counter, transports } = info.credential;
    const client = clientOf(req);
    const device = detectDevice(client.userAgent);
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: {
          id: session.userId,
          sessions: { some: { tokenHash: session.tokenHash, expiresAt: { gt: new Date() } } },
        },
        data: {
          passkeys: {
            create: {
              id,
              rpId: rpID,
              publicKey: Buffer.from(publicKey).toString('base64url'),
              counter,
              aaguid: info.aaguid ?? null,
              backedUp: info.credentialBackedUp,
              deviceType: info.credentialDeviceType,
              transports: transports ?? [],
              platform: device.platform,
              browser: device.browser,
            },
          },
        },
      });
      await auditSecurity(tx, {
        actorId: session.userId,
        targetUserId: session.userId,
        category: 'security',
        action: 'security.passkey.add',
        entityId: id,
        client,
      });
    });
  }

  @Post('options')
  async options(@Res({ passthrough: true }) res: Response) {
    this.access.limit('passkey');
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    this.begin(res, options.challenge, null);
    return options;
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Headers('cookie') cookie: string,
    @Body() body: AuthenticationResponseJSON,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const expectedChallenge = this.take(cookie, null);
    const key = await this.db.passkey.findUnique({ where: { id: body.id }, include: { user: true } });
    const client = clientOf(req);
    if (!key || key.rpId !== rpID || body.response?.userHandle !== Buffer.from(key.userId).toString('base64url')) {
      throw new UnauthorizedException();
    }
    const result = await verifyAuthenticationResponse({
      ...verification,
      response: body,
      expectedChallenge,
      credential: {
        id: key.id,
        publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')),
        counter: Number(key.counter),
      },
    }).catch(() => null);
    if (!result?.verified) {
      await audit(this.db, {
        targetUserId: key.userId,
        category: 'auth',
        action: 'auth.login',
        result: 'FAILED',
        metadata: { method: 'passkey' },
        client,
        deviceId: await this.access.deviceIdForClient(cookie, key.userId),
      });
      throw new UnauthorizedException();
    }
    if (key.user.status === 'BLOCKED') {
      await audit(this.db, {
        targetUserId: key.userId,
        category: 'auth',
        action: 'auth.login',
        result: 'DENIED',
        metadata: { method: 'passkey', blocked: true },
        client,
        deviceId: await this.access.deviceIdForClient(cookie, key.userId),
      });
      throw new ForbiddenException({ code: 'blocked', reason: key.user.blockReason ?? '' });
    }
    const changed = await this.db.passkey.updateMany({
      where: { id: key.id, counter: key.counter },
      data: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() },
    });
    if (!changed.count) throw new UnauthorizedException();
    return this.access.grant(key.user, res, cookie, {
      category: 'auth',
      action: 'auth.login',
      metadata: { method: 'passkey' },
      client,
    });
  }

  @Post('rename')
  @HttpCode(204)
  async rename(@Headers('cookie') cookie: string, @Body() body: PasskeyRenameInput, @Req() req: Request) {
    const session = await this.access.require(cookie, clientOf(req));
    const label = body.label.trim().replace(/\s+/gu, ' ');
    await this.db.passkey.updateMany({
      where: { id: body.id, userId: session.userId },
      data: { label: label || null },
    });
  }

  @Post('remove')
  @HttpCode(204)
  async remove(@Headers('cookie') cookie: string, @Body() body: PasskeyRemoveInput, @Req() req: Request) {
    const { userId } = await this.access.confirm(cookie, body);
    const id = body.id ?? '';
    await this.db.$transaction(async (tx) => {
      const removed = await tx.passkey.deleteMany({ where: { id, userId } });
      await auditSecurity(
        tx,
        {
          actorId: userId,
          targetUserId: userId,
          category: 'security',
          action: 'security.passkey.remove',
          entityId: id,
          client: clientOf(req),
        },
        removed.count > 0,
      );
    });
  }
}
