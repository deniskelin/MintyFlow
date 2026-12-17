import { UnauthorizedException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Secret, TOTP } from 'otpauth';

const key = readFileSync(process.env.TOTP_KEY_FILE!);
if (key.length !== 32) throw new Error('Invalid TOTP key');

export function provision(userId: string, email: string | null) {
  const secret = new Secret({ size: 20 });
  const otp = new TOTP({ issuer: 'MintyFlow', label: email ?? userId, secret });
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const data = Buffer.concat([cipher.update(secret.base32), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
  return { sealed, uri: otp.toString(), secret: secret.base32 };
}

export function checkTotp(userId: string, sealed: string, token: string) {
  const data = Buffer.from(sealed, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(data.subarray(12, 28));
  const secret = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
  const otp = new TOTP({ secret });
  const timestamp = Date.now();
  const delta = otp.validate({ token, timestamp, window: 1 });
  if (delta === null) throw new UnauthorizedException();
  return Math.floor(timestamp / 30000) + delta;
}
