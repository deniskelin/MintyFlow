import type { ReadOperation, ReadType } from '@mintyflow/core';
import { debtInputSchema, debtReviewSchema, debtApplySchema } from './debt-strategies.js';
import { prepaymentSchema, prepaymentApplySchema, prepaymentReviewSchema } from './loan-prepayment.js';
import {
  loanPlanSchema,
  loanProposalSchema,
  loanImpactSchema,
  loanApplySchema,
  loanRowSchema,
} from './loan-plan.js';
import { z } from 'zod';
import {
  accountBaseSchema,
  creditModeSchema,
  dateSchema,
  idSchema,
  isoDateTimeSchema,
  moneySchema,
  operationKindSchema,
  transferKindSchema,
} from './primitives.js';
import {
  creditPolicySchema,
  introInputSchema,
  acceptInputSchema,
  accountBalanceQuerySchema,
  accountBalanceResponseSchema,
  accountInputSchema,
  analyticsQuerySchema,
  analyticsReportSchema,
  archiveAccountInputSchema,
  batchInputSchema,
  calendarInputSchema,
  categoryInputSchema,
  confirmOperationInputSchema,
  createOperationInputSchema,
  exportInputSchema,
  exportRowSchema,
  forecastQuerySchema,
  historyLifecycleInputSchema,
  historyRowSchema,
  importInputSchema,
  invitationInputSchema,
  lifecycleInputSchema,
  memberActionInputSchema,
  moveInputSchema,
  moveResponseSchema,
  occurrenceSchema,
  orderInputSchema,
  portfolioPresentSchema,
  portfolioSettingsInputSchema,
  portfolioSpendingResponseSchema,
  productTermsSchema,
  projectionDaySchema,
  reconcileInputSchema,
  refundInputSchema,
  remainderSchema,
  selectionInputSchema,
  seriesChangeInputSchema,
  seriesCreateInputSchema,
  seriesPreviewInputSchema,
  spendingQuerySchema,
  spendingResponseSchema,
  statementSchema,
  transferConfirmInputSchema,
  transferInputSchema,
  typeInputSchema,
  templateInputSchema,
  workspaceDataSchema,
  workspaceQuerySchema,
  healthSchema,
} from './models.js';
import {
  authenticationOptionsSchema,
  confirmBodySchema,
  credentialsInputSchema,
  credentialsResponseSchema,
  deviceListSchema,
  emptyBodySchema,
  grantSchema,
  loginInputSchema,
  passkeyRemoveInputSchema,
  recoveryCodesResponseSchema,
  registerInputSchema,
  registerResponseSchema,
  registrationOptionsSchema,
  renewResponseSchema,
  resetPasswordInputSchema,
  revokeDeviceInputSchema,
  securityResponseSchema,
  sessionSchema,
  telegramStartResponseSchema,
  telegramStatusInputSchema,
  telegramStatusResponseSchema,
  telegramWebAppInputSchema,
  telegramWebAppResponseSchema,
  timezoneInputSchema,
  timezoneResponseSchema,
  totpEnableInputSchema,
  totpStartResponseSchema,
  trustDeviceInputSchema,
  trustedSessionSchema,
  updateDeviceInputSchema,
  updateDeviceResponseSchema,
  unlockInputSchema,
  webAuthnCredentialSchema,
} from './auth.js';
import {
  creditReportSchema,
  creditSaveInputSchema,
  creditPreviewSchema,
  creditSpendInputSchema,
  creditSpendResponseSchema,
  creditStatementInputSchema,
  creditStatementResponseSchema,
} from './credit.js';
import {
  telegramActionInputSchema,
  telegramActionResponseSchema,
  telegramConfigSchema,
  telegramIdentityInputSchema,
  telegramInternalLinkInputSchema,
  telegramInternalLinkResponseSchema,
  telegramInternalStatusInputSchema,
  telegramInternalStatusResponseSchema,
  telegramLinkTokenSchema,
  telegramLoginConfirmInputSchema,
  telegramLoginConfirmResponseSchema,
  telegramPollInputSchema,
  telegramPollResponseSchema,
  telegramPortfolioSettingsInputSchema,
  telegramResultInputSchema,
  telegramSettingsInputSchema,
  telegramSettingsViewSchema,
} from './telegram.js';
import {
  planSnapshotSchema,
  snapshotCompareQuerySchema,
  snapshotCompareSchema,
  snapshotCreateInputSchema,
} from './snapshots.js';
import {
  planScenarioSchema,
  scenarioCompareQuerySchema,
  scenarioCompareSchema,
  scenarioListSchema,
  scenarioSaveInputSchema,
} from './scenarios.js';
import { envelopeSaveInputSchema, envelopeSchema } from './envelopes.js';
import { goalListQuerySchema, goalSaveInputSchema, goalViewListSchema, planGoalSchema } from './goals.js';
import {
  preferencesInputSchema,
  preferencesResponseSchema,
  adminRoleInputSchema,
  adminUsersSchema,
  dangerActionInputSchema,
  dangerOverviewSchema,
} from './settings.js';
import {
  adminBlockInputSchema,
  adminRegistrationInputSchema,
  adminResetPasswordResponseSchema,
  adminRoleChangeInputSchema,
  adminTestTelegramResponseSchema,
  adminUserDetailResponseSchema,
  adminUsersPageSchema,
  adminUsersQuerySchema,
  auditOwnResponseSchema,
  auditPageSchema,
  auditQuerySchema,
} from './admin.js';

const offlineRuleSchema = z.object({
  since: dateSchema,
  free: z.boolean().nullable(),
  savings: z.boolean().nullable(),
  net: z.boolean().nullable(),
  creditMode: creditModeSchema.optional(),
});

const offlineAccountSchema = z.object({
  id: idSchema,
  typeId: idSchema,
  name: z.string(),
  currency: z.string(),
  opening: dateSchema,
  balance: moneySchema,
  limit: moneySchema,
  overdueIncome: z.boolean(),
  overdueExpense: z.boolean(),
  forbidNegative: z.boolean(),
  archivedOn: dateSchema.nullable(),
  rules: z.array(offlineRuleSchema),
  productTerms: productTermsSchema.nullish(),
  credit: creditPolicySchema.nullable(),
  creditRevision: z.number(),
  statements: z.array(statementSchema),
  createdAt: isoDateTimeSchema,
});

const offlineTypeSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  base: accountBaseSchema,
  color: z.string().nullable(),
  icon: z.string().nullable(),
  rules: z.array(offlineRuleSchema),
  accounts: z.array(offlineAccountSchema),
});

const offlineOperationSchema = z.object({
  id: idSchema,
  portfolioId: idSchema,
  authorId: idSchema.nullable(),
  kind: operationKindSchema,
  group: idSchema.nullable(),
  transfer: transferKindSchema.nullable(),
  loanPenalty: z.string().nullable(),
  detached: z.boolean(),
  cancelled: z.boolean(),
  sourceId: idSchema.nullable(),
  name: z.string(),
  comment: z.string(),
  categoryId: idSchema.nullable(),
  accountId: idSchema.nullable(),
  planned: dateSchema,
  due: dateSchema,
  amount: moneySchema,
  position: moneySchema,
  revision: z.number(),
  closed: z.boolean(),
  tags: z.array(z.string()),
  initialPlan: z.unknown().nullable(),
  creditKey: z.string().nullable(),
  creditTransfer: z.boolean(),
  seriesId: idSchema.nullable(),
  slot: z.string().nullable(),
  scheduled: dateSchema.nullable(),
  manualDate: z.boolean(),
  provisional: z.boolean(),
  exception: z.boolean(),
  suspended: z.boolean(),
  payments: z.array(
    z.object({
      id: idSchema,
      operationId: idSchema,
      accountId: idSchema,
      authorId: idSchema.nullable(),
      date: dateSchema,
      amount: moneySchema,
      batch: idSchema.nullable(),
      createdAt: isoDateTimeSchema,
    }),
  ),
  splits: z.array(
    z.object({
      operationId: idSchema,
      categoryId: idSchema,
      amount: moneySchema,
    }),
  ),
});

const offlineLoanPlanSchema = z.object({
  revision: loanPlanSchema.shape.revision,
  sourceId: loanPlanSchema.shape.sourceId,
  terms: loanPlanSchema.shape.terms,
  rows: loanRowSchema.extend({ group: idSchema, prepaymentSource: idSchema.optional() }).array(),
});

export const offlinePortfolioSchema = portfolioPresentSchema
  .omit({
    types: true,
    accounts: true,
    rows: true,
    totals: true,
    cancelledTransfers: true,
  })
  .extend({
    types: z.array(offlineTypeSchema),
    operations: z.array(offlineOperationSchema),
    loanPlans: z.record(idSchema, offlineLoanPlanSchema).optional(),
  });
type OfflineWirePortfolio = z.infer<typeof offlinePortfolioSchema>;
export type OfflinePortfolio = Omit<OfflineWirePortfolio, 'types' | 'operations'> & {
  types: ReadType[];
  operations: ReadOperation[];
};

export const offlineSnapshotSchema = z.object({
  userId: idSchema,
  version: z.string(),
  today: dateSchema,
  onboarded: z.boolean(),
  allSelected: z.boolean(),
  selection: z.array(idSchema),
  trash: z.array(z.object({ id: idSchema, name: z.string(), purgeAt: isoDateTimeSchema })),
  portfolios: z.array(offlinePortfolioSchema),
});
type OfflineWireSnapshot = z.infer<typeof offlineSnapshotSchema>;
export type OfflineSnapshot = Omit<OfflineWireSnapshot, 'portfolios'> & {
  portfolios: OfflinePortfolio[];
};

export type ApiContract = {
  method: 'GET' | 'POST';
  path: string;
  /** Маршрут не требует сессионной cookie и проверяется без предварительной аутентификации. */
  public: boolean;
  body?: z.ZodType;
  query?: z.ZodType;
  response?: z.ZodType;
};

export const idResponse = z.object({ id: z.string() });
export const groupResponse = z.object({ group: z.string() });
export const revisionResponse = z.object({ revision: z.number() });
export const invitationResponse = z.object({ token: z.string(), expiresAt: z.string() });
export const acceptResponse = z.object({ portfolioId: z.string() });
export const okResponse = z.object({ ok: z.boolean() });
export const importPreviewResponseSchema = z.object({ token: z.string(), duplicates: z.array(z.number()) });
export const importConfirmResponseSchema = z.object({ created: z.number() });
export const importResponse = z.union([importPreviewResponseSchema, importConfirmResponseSchema]);

const memberInput = memberActionInputSchema.extend({
  password: z.string().optional(),
  code: z.string().optional(),
});
const archiveLifecycleInput = lifecycleInputSchema.extend({
  password: z.string().optional(),
  code: z.string().optional(),
});

const declaredContracts: readonly Omit<ApiContract, 'public'>[] = [
  { method: 'GET', path: '/api/health', response: healthSchema },

  { method: 'GET', path: '/api/auth/preferences', response: preferencesResponseSchema },
  {
    method: 'POST',
    path: '/api/auth/preferences',
    body: preferencesInputSchema,
    response: preferencesResponseSchema,
  },
  { method: 'GET', path: '/api/auth/session', response: sessionSchema },
  { method: 'POST', path: '/api/auth/session/renew', body: emptyBodySchema, response: renewResponseSchema },
  { method: 'POST', path: '/api/auth/register', body: registerInputSchema, response: registerResponseSchema },
  { method: 'POST', path: '/api/auth/login', body: loginInputSchema, response: grantSchema },
  { method: 'POST', path: '/api/auth/timezone', body: timezoneInputSchema, response: timezoneResponseSchema },
  { method: 'POST', path: '/api/auth/logout' },

  { method: 'GET', path: '/api/auth/security', response: securityResponseSchema },
  { method: 'POST', path: '/api/auth/totp/start', body: confirmBodySchema, response: totpStartResponseSchema },
  {
    method: 'POST',
    path: '/api/auth/totp/enable',
    body: totpEnableInputSchema,
    response: recoveryCodesResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/auth/recovery-codes',
    body: confirmBodySchema,
    response: recoveryCodesResponseSchema,
  },
  { method: 'POST', path: '/api/auth/totp/disable', body: confirmBodySchema },
  { method: 'POST', path: '/api/auth/reset-password', body: resetPasswordInputSchema },

  {
    method: 'POST',
    path: '/api/auth/passkeys/enroll',
    body: confirmBodySchema,
    response: registrationOptionsSchema,
  },
  { method: 'POST', path: '/api/auth/passkeys/register', body: webAuthnCredentialSchema },
  {
    method: 'POST',
    path: '/api/auth/passkeys/options',
    body: emptyBodySchema,
    response: authenticationOptionsSchema,
  },
  { method: 'POST', path: '/api/auth/passkeys/login', body: webAuthnCredentialSchema, response: grantSchema },
  { method: 'POST', path: '/api/auth/passkeys/remove', body: passkeyRemoveInputSchema },

  { method: 'GET', path: '/api/auth/devices', response: deviceListSchema },
  { method: 'POST', path: '/api/auth/devices/trust', body: trustDeviceInputSchema, response: trustedSessionSchema },
  {
    method: 'POST',
    path: '/api/auth/devices/update',
    body: updateDeviceInputSchema,
    response: updateDeviceResponseSchema,
  },
  { method: 'POST', path: '/api/auth/devices/lock', body: emptyBodySchema },
  { method: 'POST', path: '/api/auth/devices/unlock', body: unlockInputSchema, response: trustedSessionSchema },
  { method: 'POST', path: '/api/auth/devices/renew', body: emptyBodySchema, response: renewResponseSchema },
  { method: 'POST', path: '/api/auth/devices/revoke', body: revokeDeviceInputSchema },

  { method: 'GET', path: '/api/auth/danger', response: dangerOverviewSchema },
  { method: 'POST', path: '/api/auth/danger/reset', body: dangerActionInputSchema },
  { method: 'POST', path: '/api/auth/danger/delete-account', body: dangerActionInputSchema },
  { method: 'GET', path: '/api/auth/admin/users', response: adminUsersSchema },
  { method: 'POST', path: '/api/auth/admin/users/:id/role', body: adminRoleInputSchema },

  { method: 'GET', path: '/api/audit', query: auditQuerySchema, response: auditOwnResponseSchema },
  { method: 'GET', path: '/api/admin/users', query: adminUsersQuerySchema, response: adminUsersPageSchema },
  {
    method: 'GET',
    path: '/api/admin/users/:id',
    response: adminUserDetailResponseSchema,
  },
  { method: 'GET', path: '/api/admin/users/:id/audit', query: auditQuerySchema, response: auditPageSchema },
  { method: 'POST', path: '/api/admin/users/:id/block', body: adminBlockInputSchema },
  { method: 'POST', path: '/api/admin/users/:id/unblock', body: confirmBodySchema },
  { method: 'POST', path: '/api/admin/users/:id/revoke-sessions', body: confirmBodySchema },
  {
    method: 'POST',
    path: '/api/admin/users/:id/reset-password',
    body: confirmBodySchema,
    response: adminResetPasswordResponseSchema,
  },
  { method: 'POST', path: '/api/admin/users/:id/unlink-telegram', body: confirmBodySchema },
  {
    method: 'POST',
    path: '/api/admin/users/:id/test-telegram',
    body: confirmBodySchema,
    response: adminTestTelegramResponseSchema,
  },
  { method: 'POST', path: '/api/admin/users/:id/admin', body: adminRoleChangeInputSchema },
  { method: 'POST', path: '/api/admin/registration', body: adminRegistrationInputSchema },

  { method: 'GET', path: '/api/portfolios', query: workspaceQuerySchema, response: workspaceDataSchema },
  {
    method: 'GET',
    path: '/api/portfolios/forecast',
    query: forecastQuerySchema,
    response: z.array(projectionDaySchema),
  },
  {
    method: 'GET',
    path: '/api/portfolios/spending',
    query: spendingQuerySchema,
    response: spendingResponseSchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:id/spending',
    query: spendingQuerySchema,
    response: portfolioSpendingResponseSchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:id/projection',
    query: workspaceQuerySchema,
    response: portfolioPresentSchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:id/accounts/:accountId/balance',
    query: accountBalanceQuerySchema,
    response: accountBalanceResponseSchema,
  },
  { method: 'POST', path: '/api/portfolios/intro', body: introInputSchema },
  { method: 'POST', path: '/api/portfolios/skip', body: emptyBodySchema },
  { method: 'POST', path: '/api/portfolios', body: portfolioSettingsInputSchema, response: portfolioPresentSchema },
  { method: 'POST', path: '/api/portfolios/:id/settings', body: portfolioSettingsInputSchema },
  { method: 'POST', path: '/api/portfolios/:id/categories', body: categoryInputSchema },
  { method: 'POST', path: '/api/portfolios/:id/categories/:category', body: categoryInputSchema },

  {
    method: 'POST',
    path: '/api/portfolios/:id/invitations',
    body: invitationInputSchema,
    response: invitationResponse,
  },
  { method: 'POST', path: '/api/portfolios/:id/revoke-invitations' },
  { method: 'POST', path: '/api/portfolios/accept', body: acceptInputSchema, response: acceptResponse },
  { method: 'POST', path: '/api/portfolios/:id/members/:member', body: memberInput },
  { method: 'POST', path: '/api/portfolios/:id/leave' },

  { method: 'POST', path: '/api/portfolios/:portfolioId/types', body: typeInputSchema },
  { method: 'POST', path: '/api/portfolios/:portfolioId/types/:id', body: typeInputSchema },
  { method: 'POST', path: '/api/portfolios/:portfolioId/accounts', body: accountInputSchema },
  { method: 'POST', path: '/api/portfolios/:portfolioId/accounts/:id', body: accountInputSchema },

  { method: 'POST', path: '/api/portfolios/selection', body: selectionInputSchema },
  {
    method: 'POST',
    path: '/api/portfolios/:id/lifecycle',
    body: archiveLifecycleInput,
  },

  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations',
    body: createOperationInputSchema,
    response: idResponse,
  },
  { method: 'POST', path: '/api/portfolios/:portfolioId/operations/order', body: orderInputSchema },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/confirm',
    body: confirmOperationInputSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/cancel',
    body: remainderSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/refund',
    body: refundInputSchema,
    response: idResponse,
  },

  { method: 'POST', path: '/api/portfolios/transfers', body: transferInputSchema, response: groupResponse },
  { method: 'POST', path: '/api/portfolios/transfers/:group/confirm', body: transferConfirmInputSchema },

  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/template',
    body: templateInputSchema,
    response: idResponse,
  },
  { method: 'POST', path: '/api/portfolios/:portfolioId/operations/templates/:id/remove', body: emptyBodySchema },
  { method: 'POST', path: '/api/portfolios/:portfolioId/operations/batch', body: batchInputSchema },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/lifecycle',
    body: historyLifecycleInputSchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:portfolioId/operations/history',
    response: z.array(historyRowSchema),
  },

  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id',
    body: creditSaveInputSchema,
    response: creditReportSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id/preview',
    body: creditSaveInputSchema,
    response: creditPreviewSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id/statement',
    body: creditStatementInputSchema,
    response: creditStatementResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id/spend',
    body: creditSpendInputSchema,
    response: creditSpendResponseSchema,
  },

  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/calendar',
    body: calendarInputSchema,
    response: okResponse,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/calendar/move',
    body: moveInputSchema,
    response: moveResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/series',
    body: seriesCreateInputSchema,
    response: idResponse,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/series/preview',
    body: seriesPreviewInputSchema,
    response: z.array(occurrenceSchema),
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/series/:id/change',
    body: seriesChangeInputSchema,
    response: revisionResponse,
  },

  {
    method: 'POST',
    path: '/api/portfolios/:id/operations/import',
    body: importInputSchema,
    response: importResponse,
  },
  {
    method: 'POST',
    path: '/api/portfolios/exchange/export',
    body: exportInputSchema,
    response: z.array(exportRowSchema),
  },

  {
    method: 'GET',
    path: '/api/portfolios/analytics',
    query: analyticsQuerySchema,
    response: analyticsReportSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/loans/:id/prepayment/preview',
    body: prepaymentSchema,
    response: prepaymentReviewSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/debt-strategies/preview',
    body: debtInputSchema,
    response: debtReviewSchema,
  },
  { method: 'POST', path: '/api/portfolios/:portfolioId/debt-strategies/apply', body: debtApplySchema },
  { method: 'POST', path: '/api/portfolios/:portfolioId/loans/:id/prepayment/apply', body: prepaymentApplySchema },
  { method: 'GET', path: '/api/portfolios/:portfolioId/loans/:id', response: loanPlanSchema },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/loans/:id/preview',
    body: loanProposalSchema,
    response: loanImpactSchema,
  },
  { method: 'POST', path: '/api/portfolios/:portfolioId/loans/:id/apply', body: loanApplySchema },
  {
    method: 'GET',
    path: '/api/portfolios/:portfolioId/scenarios',
    response: scenarioListSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios',
    body: scenarioSaveInputSchema,
    response: planScenarioSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios/:id',
    body: scenarioSaveInputSchema,
    response: planScenarioSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios/:id/remove',
    body: emptyBodySchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:portfolioId/scenarios/:id/compare',
    query: scenarioCompareQuerySchema,
    response: scenarioCompareSchema,
  },

  {
    method: 'GET',
    path: '/api/portfolios/:portfolioId/snapshots',
    response: z.array(planSnapshotSchema),
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/snapshots',
    body: snapshotCreateInputSchema,
    response: planSnapshotSchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:portfolioId/snapshots/:id/compare',
    query: snapshotCompareQuerySchema,
    response: snapshotCompareSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/snapshots/:id/remove',
    body: emptyBodySchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/envelopes',
    body: envelopeSaveInputSchema,
    response: envelopeSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/envelopes/:id/remove',
    body: emptyBodySchema,
  },
  {
    method: 'GET',
    path: '/api/portfolios/:portfolioId/goals',
    query: goalListQuerySchema,
    response: goalViewListSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/goals',
    body: goalSaveInputSchema,
    response: planGoalSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/goals/:id',
    body: goalSaveInputSchema,
    response: planGoalSchema,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/goals/:id/remove',
    body: emptyBodySchema,
  },

  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/accounts/:id/reconcile',
    body: reconcileInputSchema,
    response: idResponse,
  },
  {
    method: 'POST',
    path: '/api/portfolios/:portfolioId/accounts/:id/archive',
    body: archiveAccountInputSchema,
  },

  { method: 'GET', path: '/api/telegram/config', response: telegramConfigSchema },
  { method: 'GET', path: '/api/telegram', response: telegramSettingsViewSchema },
  { method: 'POST', path: '/api/telegram/link-token', body: emptyBodySchema, response: telegramLinkTokenSchema },
  { method: 'POST', path: '/api/telegram/unlink', body: confirmBodySchema },
  { method: 'POST', path: '/api/telegram/settings', body: telegramSettingsInputSchema },
  { method: 'POST', path: '/api/telegram/portfolios/:id', body: telegramPortfolioSettingsInputSchema },

  { method: 'POST', path: '/api/internal/telegram/identity', body: telegramIdentityInputSchema },
  {
    method: 'POST',
    path: '/api/internal/telegram/poll',
    body: telegramPollInputSchema,
    response: telegramPollResponseSchema,
  },
  { method: 'POST', path: '/api/internal/telegram/result', body: telegramResultInputSchema },
  {
    method: 'POST',
    path: '/api/internal/telegram/link',
    body: telegramInternalLinkInputSchema,
    response: telegramInternalLinkResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/internal/telegram/login/confirm',
    body: telegramLoginConfirmInputSchema,
    response: telegramLoginConfirmResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/internal/telegram/status',
    body: telegramInternalStatusInputSchema,
    response: telegramInternalStatusResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/internal/telegram/action',
    body: telegramActionInputSchema,
    response: telegramActionResponseSchema,
  },

  {
    method: 'POST',
    path: '/api/auth/telegram/start',
    body: emptyBodySchema,
    response: telegramStartResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/auth/telegram/status',
    body: telegramStatusInputSchema,
    response: telegramStatusResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/auth/telegram/webapp',
    body: telegramWebAppInputSchema,
    response: telegramWebAppResponseSchema,
  },
  {
    method: 'POST',
    path: '/api/auth/credentials',
    body: credentialsInputSchema,
    response: credentialsResponseSchema,
  },
];

const publicRoutes = new Set([
  'GET /api/health',
  'GET /api/auth/session',
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/reset-password',
  'POST /api/auth/passkeys/options',
  'POST /api/auth/passkeys/login',
  'POST /api/auth/devices/unlock',
  'GET /api/telegram/config',
  'POST /api/auth/telegram/start',
  'POST /api/auth/telegram/status',
  'POST /api/auth/telegram/webapp',
  'POST /api/internal/telegram/identity',
  'POST /api/internal/telegram/poll',
  'POST /api/internal/telegram/result',
  'POST /api/internal/telegram/link',
  'POST /api/internal/telegram/login/confirm',
  'POST /api/internal/telegram/status',
  'POST /api/internal/telegram/action',
]);

export const apiContracts: readonly ApiContract[] = declaredContracts.map((contract) => ({
  ...contract,
  public: publicRoutes.has(`${contract.method} ${contract.path}`),
}));

export function findContract(method: string, path: string) {
  return apiContracts.find((contract) => contract.method === method && contract.path === path);
}
