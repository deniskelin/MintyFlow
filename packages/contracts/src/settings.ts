import { z } from 'zod';
import { confirmBodySchema } from './auth.js';
import { idSchema } from './primitives.js';

export const dangerTransferSchema = z.object({
  portfolioId: idSchema,
  recipientId: idSchema,
});
export type DangerTransfer = z.infer<typeof dangerTransferSchema>;

export const dangerMemberSchema = z.object({
  id: idSchema,
  email: z.string(),
});

export const dangerPortfolioSchema = z.object({
  id: idSchema,
  name: z.string(),
  archived: z.boolean(),
  members: z.array(dangerMemberSchema),
});
export type DangerPortfolio = z.infer<typeof dangerPortfolioSchema>;

export const dangerSummarySchema = z.object({
  portfolios: z.number(),
  active: z.number(),
  archived: z.number(),
  trashed: z.number(),
  accounts: z.number(),
  operations: z.number(),
});

export const dangerOverviewSchema = z.object({
  isLastAdmin: z.boolean(),
  requiresPassword: z.boolean(),
  totp: z.boolean(),
  phrases: z.object({ reset: z.string(), deleteAccount: z.string() }),
  summary: dangerSummarySchema,
  shared: z.array(dangerPortfolioSchema),
});
export type DangerOverview = z.infer<typeof dangerOverviewSchema>;
export type DangerSummary = z.infer<typeof dangerSummarySchema>;
export type DangerMember = z.infer<typeof dangerMemberSchema>;

export const dangerActionInputSchema = confirmBodySchema.extend({
  phrase: z.string(),
  transfers: z.array(dangerTransferSchema),
});
export type DangerActionInput = z.infer<typeof dangerActionInputSchema>;

export const adminUserSchema = z.object({
  id: idSchema,
  email: z.string().nullable(),
  telegramUsername: z.string().nullable(),
  isAdmin: z.boolean(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminUsersSchema = z.object({
  users: z.array(adminUserSchema),
  requiresPassword: z.boolean(),
  totp: z.boolean(),
});
export type AdminUsers = z.infer<typeof adminUsersSchema>;

export const adminRoleInputSchema = confirmBodySchema.extend({
  isAdmin: z.boolean(),
});
export type AdminRoleInput = z.infer<typeof adminRoleInputSchema>;
