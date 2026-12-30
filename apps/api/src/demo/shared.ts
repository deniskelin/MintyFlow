import { createHash } from 'node:crypto';

export const demoCookie = 'mintyflow_demo';
export const demoCookieOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.APP_ORIGIN?.startsWith('https://'),
} as const;

export const demoDebug = () =>
  process.env.MINTYFLOW_DEMO_DEBUG === 'true' || process.env.MINTYFLOW_DEMO_DEBUG === '1';
export const demoEnabled = () => process.env.MINTYFLOW_DEMO_ENABLED !== 'false';

export type DemoInfo = {
  cabinetId: string;
  fixture: string;
  sourceUserId: string | null;
};

export function demoTokenFromCookie(cookie: string | undefined) {
  const token = (cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(demoCookie + '='))
    ?.slice(demoCookie.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function demoTokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
