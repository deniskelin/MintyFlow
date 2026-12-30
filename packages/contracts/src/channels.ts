import { z } from 'zod';
import { idSchema } from './primitives.js';

const target = { id: idSchema, version: z.int().positive() };
const name = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const pushInputSchema = z.strictObject({
  endpoint: z
    .string()
    .max(4096)
    .regex(
      /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm|wp)\/send|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[A-Za-z0-9_:-]+$/,
    ),
  keys: z.strictObject({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^B[ABCDEFGHIJKLMNOP][\w-]{85}$/),
  }),
});
export const channelCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('requestEmail') }),
  z.strictObject({ action: z.literal('confirmEmail'), code: z.string().regex(/^\d{8}$/) }),
  z.strictObject({ action: z.literal('disableEmail') }),
  z.strictObject({ action: z.literal('testEmail') }),
  z.strictObject({ action: z.literal('connectPush'), subscription: pushInputSchema }),
  z.strictObject({ action: z.literal('renamePush'), ...target, name }),
  z.strictObject({ action: z.literal('disablePush'), ...target }),
  z.strictObject({ action: z.literal('testPush'), ...target }),
]);
export const channelResultSchema = z.strictObject({ status: z.enum(['accepted', 'failed', 'unknown']) });
export const channelConnectionsSchema = z.strictObject({
  email: z.strictObject({ available: z.boolean(), verified: z.boolean() }),
  publicKey: z.string().nullable(),
  devices: z.array(
    z.strictObject({ ...target, name, current: z.boolean(), state: z.enum(['active', 'expired', 'disabled']) }),
  ),
});
export type ChannelConnections = z.infer<typeof channelConnectionsSchema>;
export type ChannelCommand = z.infer<typeof channelCommandSchema>;
export type ChannelResult = z.infer<typeof channelResultSchema>;
