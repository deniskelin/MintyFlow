import { z } from 'zod';
import { confirmBodySchema } from './auth.js';
import { idSchema } from './primitives.js';
import { creditPolicySchema, interestLimitSchema } from './models.js';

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

const widget = z.enum([
  'gap',
  'free',
  'end',
  'next',
  'chart',
  'room',
  'net',
  'savings',
  'debt',
  'limit',
  'attention',
]);
const widgets = z
  .array(widget)
  .max(widget.options.length)
  .refine((v) => new Set(v).size === v.length);
const layout = z.strictObject({
  order: widgets.refine((v) => v.length === widget.options.length),
  wide: widgets,
});
const name = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
export const loanConditionsSchema = z.strictObject({
  method: z.enum(['ANNUITY', 'DIFFERENTIAL', 'BULLET']),
  annual: z.string().regex(/^(?:[0-9]{1,6}(?:[,.][0-9]{1,2})?)?$/),
  basis: z.enum(['360', '365', 'ACTUAL']),
  weekend: z.enum(['KEEP', 'NEXT', 'PREVIOUS', 'NEAREST']),
  rounding: z.enum(['HALF_UP', 'DOWN']),
});
export const loanTemplateSchema = loanConditionsSchema.extend({ name: z.string().trim().min(1).max(64) });
export type LoanConditions = z.infer<typeof loanConditionsSchema>;
export type LoanTemplate = z.infer<typeof loanTemplateSchema>;
export const loanDraftSchema = loanConditionsSchema.extend({
  mode: z.enum(['quick', 'detail', 'import']),
  start: z.string(),
  amount: z.string(),
  firstDue: z.string(),
  months: z.string(),
  payment: z.string(),
  original: z.string(),
  issued: z.string(),
  history: z.string().max(80000),
  rates: z.string().max(20000),
  priority: z.enum(['FEE', 'INTEREST', 'PRINCIPAL']).optional(),
  flatPenalty: z
    .string()
    .regex(/^(?:[0-9]{1,12}(?:[,.][0-9]{1,2})?)?$/)
    .optional(),
  dailyPenalty: z
    .string()
    .regex(/^(?:[0-9]{1,12}(?:[,.][0-9]{1,2})?)?$/)
    .optional(),
});
export type LoanDraft = z.infer<typeof loanDraftSchema>;
// В личные настройки попадают только условия продукта, без счётчиков и ссылок на портфель.
export const cardTemplateSchema = creditPolicySchema
  .pick({
    annual: true,
    period: true,
    days: true,
    monthDay: true,
    cap: true,
    paidCap: true,
    feeRate: true,
    low: true,
    high: true,
    basis: true,
    applies: true,
    mode: true,
    cycle: true,
    grace: true,
    closingDay: true,
    paymentDay: true,
    eligible: true,
    strategy: true,
    minimum: true,
    rate: true,
    minimumCap: true,
    minimumStep: true,
    percent: true,
    leadDays: true,
    fixed: true,
  })
  .extend({
    name: z.string().trim().min(1).max(64),
    interestLimit: z
      .union([
        z.literal('LINKED'),
        interestLimitSchema.options[1].pick({
          period: true,
          days: true,
          cycle: true,
          monthDay: true,
          cap: true,
          applies: true,
        }),
      ])
      .optional(),
  });
export type CardTemplate = z.infer<typeof cardTemplateSchema>;
export const paletteIdSchema = z.enum([
  'ruby',
  'terracotta',
  'amber',
  'olive',
  'pine',
  'mint',
  'lagoon',
  'ocean',
  'indigo',
  'iris',
  'plum',
  'berry',
  'rose',
  'sand',
  'graphite',
]);
export type PaletteId = z.infer<typeof paletteIdSchema>;
export const desktopBlockSchema = z.enum(['portfolio', 'quickActions', 'planning', 'reports']);
export type DesktopBlock = z.infer<typeof desktopBlockSchema>;
export const preferencesSchema = z.strictObject({
  cardTemplates: z.array(cardTemplateSchema).max(64).optional(),
  accountViews: z
    .record(
      idSchema,
      z.object({
        order: z.array(idSchema),
        pinned: z.array(idSchema),
        hidden: z.array(z.enum(['everyday', 'savings', 'debts', 'other', 'future', 'archive'])),
        grouped: z.boolean(),
      }),
    )
    .optional(),
  compactAccounts: z.boolean().optional(),
  cardLimits: z.boolean().optional(),
  paletteId: paletteIdSchema.optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  density: z.enum(['normal', 'compact', 'roomy']).optional(),
  start: z.enum(['overview', 'analytics', 'operations', 'forecast', 'accounts']).optional(),
  hidden: widgets.optional(),
  period: z.partialRecord(widget, z.number().int().min(1).max(36)).optional(),
  mobile: layout.optional(),
  desktop: layout.optional(),
  mobileShortcuts: z.union([z.array(name).length(3), z.array(name).min(6).max(64)]).optional(),
  desktopShortcuts: z.array(name).min(6).max(64).optional(),
  desktopShortcutCount: z.number().int().min(0).max(64).optional(),
  desktopBlocks: z.array(desktopBlockSchema).max(16).optional(),
  favorites: z.array(name).max(64).optional(),
  visibility: z.record(name, z.enum(['auto', 'show', 'hide'])).optional(),
  dismissedHints: z.array(name).max(256).optional(),
  loanTemplates: z.array(loanTemplateSchema).max(64).optional(),
});
export const preferencesInputSchema = z.strictObject({
  userId: idSchema,
  revision: z.number().int().nonnegative(),
  preferences: preferencesSchema,
});
export const storedPreferencesSchema = preferencesSchema.extend({
  paletteId: paletteIdSchema.catch('mint').optional(),
});
export const preferencesResponseSchema = preferencesInputSchema.extend({
  preferences: storedPreferencesSchema.nullable(),
});
export type Preferences = z.infer<typeof preferencesSchema>;
export type PreferencesInput = z.infer<typeof preferencesInputSchema>;
export type PreferencesResponse = z.infer<typeof preferencesResponseSchema>;
