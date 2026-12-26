import { z } from 'zod';
export const emailKinds = ['upcoming', 'overdue', 'cashGap', 'credit'] as const;
export type EmailKind = (typeof emailKinds)[number];
export const emailLabels: Record<EmailKind, string> = {
  upcoming: 'Скоро платёж',
  overdue: 'Просрочен платёж',
  cashGap: 'Кассовый разрыв',
  credit: 'Кредитный счёт',
};
const events = z.array(z.enum(emailKinds)).max(emailKinds.length);
export const emailViewSchema = z.object({ available: z.boolean(), verified: z.boolean(), events });
export const emailInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request') }).strict(),
  z.object({ action: z.literal('save'), events, code: z.string().max(8).optional() }).strict(),
]);
export type EmailView = z.infer<typeof emailViewSchema>;
