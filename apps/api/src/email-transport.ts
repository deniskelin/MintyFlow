import { createTransport } from 'nodemailer';
import { z } from 'zod';

export type EmailResult = 'accepted' | 'temporary' | 'permanent' | 'unknown';
export type EmailTransport = (to: string, text: string) => Promise<EmailResult>;

export function validAddress(address: string | null): address is string {
  return !!address && address.length <= 254 && z.email().safeParse(address).success;
}

export function smtp(env: NodeJS.ProcessEnv): EmailTransport | null {
  const { SMTP_HOST: host, SMTP_FROM: from, SMTP_USER: user, SMTP_PASSWORD: pass } = env;
  const port = Number(env.SMTP_PORT || 465);
  if (
    !host?.trim() ||
    !from ||
    !validAddress(from) ||
    !!user !== !!pass ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    return null;
  const transport = createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: true,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    ...(user && pass ? { auth: { user, pass } } : {}),
  });
  return async (to, text) => {
    if (!validAddress(to)) return 'permanent';
    try {
      await transport.sendMail({ from, to: { name: '', address: to }, subject: 'MintyFlow', text });
      return 'accepted';
    } catch (error) {
      if (error instanceof Error && 'responseCode' in error && typeof error.responseCode === 'number') {
        if (error.responseCode >= 400 && error.responseCode < 500) return 'temporary';
        if (error.responseCode >= 500 && error.responseCode < 600) return 'permanent';
      }
      return 'unknown';
    }
  };
}
