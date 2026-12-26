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
  appearanceSchema,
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
  gapRepairApplyInputSchema,
  gapRepairPreviewInputSchema,
  gapRepairResultSchema,
  gapRepairApplyResponseSchema,
  historyLifecycleInputSchema,
  historyRowSchema,
  importInputSchema,
  importPreviewRowSchema,
  importRuleInputSchema,
  importRuleListSchema,
  importRuleOrderInputSchema,
  importRuleSchema,
  invitationInputSchema,
  lifecycleInputSchema,
  memberActionInputSchema,
  moveInputSchema,
  moveResponseSchema,
  occurrenceSchema,
  operationPayerInputSchema,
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
  subscriptionAcceptResponseSchema,
  subscriptionKeyInputSchema,
  subscriptionListSchema,
} from './subscriptions.js';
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
  scenarioTemplatePreviewInputSchema,
  scenarioTemplatePreviewSchema,
} from './scenarios.js';
import { envelopeSaveInputSchema, envelopeSchema } from './envelopes.js';
import { purchaseCheckInputSchema, purchaseCheckResponseSchema, purchasePlanInputSchema } from './purchase.js';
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
  ...appearanceSchema.shape,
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
  payerId: idSchema.nullable().optional(),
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
export type OfflinePortfolio = z.infer<typeof offlinePortfolioSchema>;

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
export type OfflineSnapshot = z.infer<typeof offlineSnapshotSchema>;

export type ApiContract = {
  /** Стабильное имя маршрута для построения адресов и поиска контракта. */
  id: string;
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
export const importPreviewResponseSchema = z.object({
  token: z.string(),
  duplicates: z.array(z.number()),
  rows: z.array(importPreviewRowSchema),
});
export const importConfirmResponseSchema = z.object({ created: z.number(), confirmed: z.number() });
export const importResponse = z.union([importPreviewResponseSchema, importConfirmResponseSchema]);
export type ImportPreviewResponse = z.infer<typeof importPreviewResponseSchema>;
export type ImportConfirmResponse = z.infer<typeof importConfirmResponseSchema>;
export type ImportResponse = z.infer<typeof importResponse>;

const memberInput = memberActionInputSchema.extend({
  password: z.string().optional(),
  code: z.string().optional(),
});
const archiveLifecycleInput = lifecycleInputSchema.extend({
  password: z.string().optional(),
  code: z.string().optional(),
});

const declaredContracts = [
  { id: 'health.get', method: 'GET', path: '/api/health', response: healthSchema },

  { id: 'auth.preferences.get', method: 'GET', path: '/api/auth/preferences', response: preferencesResponseSchema },
  {
    id: 'auth.preferences.save',
    method: 'POST',
    path: '/api/auth/preferences',
    body: preferencesInputSchema,
    response: preferencesResponseSchema,
  },
  { id: 'auth.session.get', method: 'GET', path: '/api/auth/session', response: sessionSchema },
  {
    id: 'auth.session.renew',
    method: 'POST',
    path: '/api/auth/session/renew',
    body: emptyBodySchema,
    response: renewResponseSchema,
  },
  {
    id: 'auth.register',
    method: 'POST',
    path: '/api/auth/register',
    body: registerInputSchema,
    response: registerResponseSchema,
  },
  { id: 'auth.login', method: 'POST', path: '/api/auth/login', body: loginInputSchema, response: grantSchema },
  {
    id: 'auth.timezone.save',
    method: 'POST',
    path: '/api/auth/timezone',
    body: timezoneInputSchema,
    response: timezoneResponseSchema,
  },
  { id: 'auth.logout', method: 'POST', path: '/api/auth/logout' },

  { id: 'auth.security.get', method: 'GET', path: '/api/auth/security', response: securityResponseSchema },
  {
    id: 'auth.totp.start',
    method: 'POST',
    path: '/api/auth/totp/start',
    body: confirmBodySchema,
    response: totpStartResponseSchema,
  },
  {
    id: 'auth.totp.enable',
    method: 'POST',
    path: '/api/auth/totp/enable',
    body: totpEnableInputSchema,
    response: recoveryCodesResponseSchema,
  },
  {
    id: 'auth.recoveryCodes.create',
    method: 'POST',
    path: '/api/auth/recovery-codes',
    body: confirmBodySchema,
    response: recoveryCodesResponseSchema,
  },
  { id: 'auth.totp.disable', method: 'POST', path: '/api/auth/totp/disable', body: confirmBodySchema },
  { id: 'auth.resetPassword', method: 'POST', path: '/api/auth/reset-password', body: resetPasswordInputSchema },

  {
    id: 'auth.passkeys.enroll',
    method: 'POST',
    path: '/api/auth/passkeys/enroll',
    body: confirmBodySchema,
    response: registrationOptionsSchema,
  },
  {
    id: 'auth.passkeys.register',
    method: 'POST',
    path: '/api/auth/passkeys/register',
    body: webAuthnCredentialSchema,
  },
  {
    id: 'auth.passkeys.options',
    method: 'POST',
    path: '/api/auth/passkeys/options',
    body: emptyBodySchema,
    response: authenticationOptionsSchema,
  },
  {
    id: 'auth.passkeys.login',
    method: 'POST',
    path: '/api/auth/passkeys/login',
    body: webAuthnCredentialSchema,
    response: grantSchema,
  },
  { id: 'auth.passkeys.remove', method: 'POST', path: '/api/auth/passkeys/remove', body: passkeyRemoveInputSchema },

  { id: 'auth.devices.list', method: 'GET', path: '/api/auth/devices', response: deviceListSchema },
  {
    id: 'auth.devices.trust',
    method: 'POST',
    path: '/api/auth/devices/trust',
    body: trustDeviceInputSchema,
    response: trustedSessionSchema,
  },
  {
    id: 'auth.devices.update',
    method: 'POST',
    path: '/api/auth/devices/update',
    body: updateDeviceInputSchema,
    response: updateDeviceResponseSchema,
  },
  { id: 'auth.devices.lock', method: 'POST', path: '/api/auth/devices/lock', body: emptyBodySchema },
  {
    id: 'auth.devices.unlock',
    method: 'POST',
    path: '/api/auth/devices/unlock',
    body: unlockInputSchema,
    response: trustedSessionSchema,
  },
  {
    id: 'auth.devices.renew',
    method: 'POST',
    path: '/api/auth/devices/renew',
    body: emptyBodySchema,
    response: renewResponseSchema,
  },
  { id: 'auth.devices.revoke', method: 'POST', path: '/api/auth/devices/revoke', body: revokeDeviceInputSchema },

  { id: 'auth.danger.get', method: 'GET', path: '/api/auth/danger', response: dangerOverviewSchema },
  { id: 'auth.danger.reset', method: 'POST', path: '/api/auth/danger/reset', body: dangerActionInputSchema },
  {
    id: 'auth.danger.deleteAccount',
    method: 'POST',
    path: '/api/auth/danger/delete-account',
    body: dangerActionInputSchema,
  },
  { id: 'auth.admin.users.list', method: 'GET', path: '/api/auth/admin/users', response: adminUsersSchema },
  {
    id: 'auth.admin.users.role',
    method: 'POST',
    path: '/api/auth/admin/users/:id/role',
    body: adminRoleInputSchema,
  },

  {
    id: 'audit.list',
    method: 'GET',
    path: '/api/audit',
    query: auditQuerySchema,
    response: auditOwnResponseSchema,
  },
  {
    id: 'admin.users.list',
    method: 'GET',
    path: '/api/admin/users',
    query: adminUsersQuerySchema,
    response: adminUsersPageSchema,
  },
  {
    id: 'admin.users.get',
    method: 'GET',
    path: '/api/admin/users/:id',
    response: adminUserDetailResponseSchema,
  },
  {
    id: 'admin.users.audit',
    method: 'GET',
    path: '/api/admin/users/:id/audit',
    query: auditQuerySchema,
    response: auditPageSchema,
  },
  { id: 'admin.users.block', method: 'POST', path: '/api/admin/users/:id/block', body: adminBlockInputSchema },
  { id: 'admin.users.unblock', method: 'POST', path: '/api/admin/users/:id/unblock', body: confirmBodySchema },
  {
    id: 'admin.users.revokeSessions',
    method: 'POST',
    path: '/api/admin/users/:id/revoke-sessions',
    body: confirmBodySchema,
  },
  {
    id: 'admin.users.resetPassword',
    method: 'POST',
    path: '/api/admin/users/:id/reset-password',
    body: confirmBodySchema,
    response: adminResetPasswordResponseSchema,
  },
  {
    id: 'admin.users.unlinkTelegram',
    method: 'POST',
    path: '/api/admin/users/:id/unlink-telegram',
    body: confirmBodySchema,
  },
  {
    id: 'admin.users.testTelegram',
    method: 'POST',
    path: '/api/admin/users/:id/test-telegram',
    body: confirmBodySchema,
    response: adminTestTelegramResponseSchema,
  },
  {
    id: 'admin.users.setAdmin',
    method: 'POST',
    path: '/api/admin/users/:id/admin',
    body: adminRoleChangeInputSchema,
  },
  {
    id: 'admin.registration.save',
    method: 'POST',
    path: '/api/admin/registration',
    body: adminRegistrationInputSchema,
  },

  {
    id: 'portfolios.workspace',
    method: 'GET',
    path: '/api/portfolios',
    query: workspaceQuerySchema,
    response: workspaceDataSchema,
  },
  {
    id: 'portfolios.forecast',
    method: 'GET',
    path: '/api/portfolios/forecast',
    query: forecastQuerySchema,
    response: z.array(projectionDaySchema),
  },
  {
    id: 'portfolios.spending',
    method: 'GET',
    path: '/api/portfolios/spending',
    query: spendingQuerySchema,
    response: spendingResponseSchema,
  },
  {
    id: 'portfolios.spending.byId',
    method: 'GET',
    path: '/api/portfolios/:id/spending',
    query: spendingQuerySchema,
    response: portfolioSpendingResponseSchema,
  },
  {
    id: 'portfolios.purchaseCheck',
    method: 'POST',
    path: '/api/portfolios/:id/purchase-check',
    body: purchaseCheckInputSchema,
    response: purchaseCheckResponseSchema,
  },
  {
    id: 'operations.purchasePlan',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/purchase-plan',
    body: purchasePlanInputSchema,
    response: idResponse,
  },
  {
    id: 'portfolios.projection',
    method: 'GET',
    path: '/api/portfolios/:id/projection',
    query: workspaceQuerySchema,
    response: portfolioPresentSchema,
  },
  {
    id: 'portfolios.accounts.balance',
    method: 'GET',
    path: '/api/portfolios/:id/accounts/:accountId/balance',
    query: accountBalanceQuerySchema,
    response: accountBalanceResponseSchema,
  },
  { id: 'portfolios.intro', method: 'POST', path: '/api/portfolios/intro', body: introInputSchema },
  { id: 'portfolios.skip', method: 'POST', path: '/api/portfolios/skip', body: emptyBodySchema },
  {
    id: 'portfolios.create',
    method: 'POST',
    path: '/api/portfolios',
    body: portfolioSettingsInputSchema,
    response: portfolioPresentSchema,
  },
  {
    id: 'portfolios.settings.save',
    method: 'POST',
    path: '/api/portfolios/:id/settings',
    body: portfolioSettingsInputSchema,
  },
  {
    id: 'portfolios.categories.save',
    method: 'POST',
    path: '/api/portfolios/:id/categories',
    body: categoryInputSchema,
  },
  {
    id: 'portfolios.categories.item.save',
    method: 'POST',
    path: '/api/portfolios/:id/categories/:category',
    body: categoryInputSchema,
  },

  {
    id: 'portfolios.invitations.create',
    method: 'POST',
    path: '/api/portfolios/:id/invitations',
    body: invitationInputSchema,
    response: invitationResponse,
  },
  { id: 'portfolios.invitations.revoke', method: 'POST', path: '/api/portfolios/:id/revoke-invitations' },
  {
    id: 'portfolios.accept',
    method: 'POST',
    path: '/api/portfolios/accept',
    body: acceptInputSchema,
    response: acceptResponse,
  },
  {
    id: 'portfolios.members.change',
    method: 'POST',
    path: '/api/portfolios/:id/members/:member',
    body: memberInput,
  },
  { id: 'portfolios.leave', method: 'POST', path: '/api/portfolios/:id/leave' },

  {
    id: 'portfolios.types.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/types',
    body: typeInputSchema,
  },
  {
    id: 'portfolios.types.item.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/types/:id',
    body: typeInputSchema,
  },
  {
    id: 'portfolios.accounts.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/accounts',
    body: accountInputSchema,
  },
  {
    id: 'portfolios.accounts.item.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/accounts/:id',
    body: accountInputSchema,
  },

  {
    id: 'portfolios.selection.save',
    method: 'POST',
    path: '/api/portfolios/selection',
    body: selectionInputSchema,
  },
  {
    id: 'portfolios.lifecycle',
    method: 'POST',
    path: '/api/portfolios/:id/lifecycle',
    body: archiveLifecycleInput,
  },

  {
    id: 'operations.create',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations',
    body: createOperationInputSchema,
    response: idResponse,
  },
  {
    id: 'operations.order',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/order',
    body: orderInputSchema,
  },
  {
    id: 'operations.confirm',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/confirm',
    body: confirmOperationInputSchema,
  },
  {
    id: 'operations.payer',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/payer',
    body: operationPayerInputSchema,
  },
  {
    id: 'operations.cancel',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/cancel',
    body: remainderSchema,
  },
  {
    id: 'operations.refund',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/refund',
    body: refundInputSchema,
    response: idResponse,
  },

  {
    id: 'transfers.create',
    method: 'POST',
    path: '/api/portfolios/transfers',
    body: transferInputSchema,
    response: groupResponse,
  },
  {
    id: 'transfers.confirm',
    method: 'POST',
    path: '/api/portfolios/transfers/:group/confirm',
    body: transferConfirmInputSchema,
  },

  {
    id: 'operations.templates.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/:id/template',
    body: templateInputSchema,
    response: idResponse,
  },
  {
    id: 'operations.templates.remove',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/templates/:id/remove',
    body: emptyBodySchema,
  },
  {
    id: 'operations.batch',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/batch',
    body: batchInputSchema,
  },
  {
    id: 'operations.lifecycle',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/operations/lifecycle',
    body: historyLifecycleInputSchema,
  },
  {
    id: 'operations.history',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/operations/history',
    response: z.array(historyRowSchema),
  },

  {
    id: 'credit.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id',
    body: creditSaveInputSchema,
    response: creditReportSchema,
  },
  {
    id: 'credit.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id/preview',
    body: creditSaveInputSchema,
    response: creditPreviewSchema,
  },
  {
    id: 'credit.statement',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id/statement',
    body: creditStatementInputSchema,
    response: creditStatementResponseSchema,
  },
  {
    id: 'credit.spend',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/credit/:id/spend',
    body: creditSpendInputSchema,
    response: creditSpendResponseSchema,
  },

  {
    id: 'calendar.apply',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/calendar',
    body: calendarInputSchema,
    response: okResponse,
  },
  {
    id: 'calendar.move',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/calendar/move',
    body: moveInputSchema,
    response: moveResponseSchema,
  },
  {
    id: 'calendar.gapRepair.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/gap-repair/preview',
    body: gapRepairPreviewInputSchema,
    response: gapRepairResultSchema,
  },
  {
    id: 'calendar.gapRepair.apply',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/gap-repair/apply',
    body: gapRepairApplyInputSchema,
    response: gapRepairApplyResponseSchema,
  },
  {
    id: 'series.create',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/series',
    body: seriesCreateInputSchema,
    response: idResponse,
  },
  {
    id: 'series.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/series/preview',
    body: seriesPreviewInputSchema,
    response: z.array(occurrenceSchema),
  },
  {
    id: 'series.change',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/series/:id/change',
    body: seriesChangeInputSchema,
    response: revisionResponse,
  },
  {
    id: 'subscriptions.list',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/subscriptions',
    response: subscriptionListSchema,
  },
  {
    id: 'subscriptions.accept',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/subscriptions/accept',
    body: subscriptionKeyInputSchema,
    response: subscriptionAcceptResponseSchema,
  },
  {
    id: 'subscriptions.dismiss',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/subscriptions/dismiss',
    body: subscriptionKeyInputSchema,
  },
  {
    id: 'subscriptions.restore',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/subscriptions/restore',
    body: subscriptionKeyInputSchema,
  },

  {
    id: 'portfolios.operations.import',
    method: 'POST',
    path: '/api/portfolios/:id/operations/import',
    body: importInputSchema,
    response: importResponse,
  },
  {
    id: 'portfolios.exchange.export',
    method: 'POST',
    path: '/api/portfolios/exchange/export',
    body: exportInputSchema,
    response: z.array(exportRowSchema),
  },
  {
    id: 'importRules.list',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/import-rules',
    response: importRuleListSchema,
  },
  {
    id: 'importRules.create',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/import-rules',
    body: importRuleInputSchema,
    response: importRuleSchema,
  },
  {
    id: 'importRules.order',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/import-rules/order',
    body: importRuleOrderInputSchema,
    response: importRuleListSchema,
  },
  {
    id: 'importRules.update',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/import-rules/:id',
    body: importRuleInputSchema,
    response: importRuleSchema,
  },
  {
    id: 'importRules.remove',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/import-rules/:id/remove',
    body: emptyBodySchema,
  },

  {
    id: 'portfolios.analytics',
    method: 'GET',
    path: '/api/portfolios/analytics',
    query: analyticsQuerySchema,
    response: analyticsReportSchema,
  },
  {
    id: 'loans.prepayment.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/loans/:id/prepayment/preview',
    body: prepaymentSchema,
    response: prepaymentReviewSchema,
  },
  {
    id: 'debtStrategies.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/debt-strategies/preview',
    body: debtInputSchema,
    response: debtReviewSchema,
  },
  {
    id: 'debtStrategies.apply',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/debt-strategies/apply',
    body: debtApplySchema,
  },
  {
    id: 'loans.prepayment.apply',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/loans/:id/prepayment/apply',
    body: prepaymentApplySchema,
  },
  { id: 'loans.get', method: 'GET', path: '/api/portfolios/:portfolioId/loans/:id', response: loanPlanSchema },
  {
    id: 'loans.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/loans/:id/preview',
    body: loanProposalSchema,
    response: loanImpactSchema,
  },
  {
    id: 'loans.apply',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/loans/:id/apply',
    body: loanApplySchema,
  },
  {
    id: 'scenarios.list',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/scenarios',
    response: scenarioListSchema,
  },
  {
    id: 'scenarios.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios',
    body: scenarioSaveInputSchema,
    response: planScenarioSchema,
  },
  {
    id: 'scenarios.item.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios/:id',
    body: scenarioSaveInputSchema,
    response: planScenarioSchema,
  },
  {
    id: 'scenarios.remove',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios/:id/remove',
    body: emptyBodySchema,
  },
  {
    id: 'scenarios.compare',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/scenarios/:id/compare',
    query: scenarioCompareQuerySchema,
    response: scenarioCompareSchema,
  },
  {
    id: 'scenarios.template.preview',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/scenarios/template/preview',
    body: scenarioTemplatePreviewInputSchema,
    response: scenarioTemplatePreviewSchema,
  },

  {
    id: 'snapshots.list',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/snapshots',
    response: z.array(planSnapshotSchema),
  },
  {
    id: 'snapshots.create',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/snapshots',
    body: snapshotCreateInputSchema,
    response: planSnapshotSchema,
  },
  {
    id: 'snapshots.compare',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/snapshots/:id/compare',
    query: snapshotCompareQuerySchema,
    response: snapshotCompareSchema,
  },
  {
    id: 'snapshots.remove',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/snapshots/:id/remove',
    body: emptyBodySchema,
  },
  {
    id: 'envelopes.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/envelopes',
    body: envelopeSaveInputSchema,
    response: envelopeSchema,
  },
  {
    id: 'envelopes.remove',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/envelopes/:id/remove',
    body: emptyBodySchema,
  },
  {
    id: 'goals.list',
    method: 'GET',
    path: '/api/portfolios/:portfolioId/goals',
    query: goalListQuerySchema,
    response: goalViewListSchema,
  },
  {
    id: 'goals.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/goals',
    body: goalSaveInputSchema,
    response: planGoalSchema,
  },
  {
    id: 'goals.item.save',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/goals/:id',
    body: goalSaveInputSchema,
    response: planGoalSchema,
  },
  {
    id: 'goals.remove',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/goals/:id/remove',
    body: emptyBodySchema,
  },

  {
    id: 'accounts.reconcile',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/accounts/:id/reconcile',
    body: reconcileInputSchema,
    response: idResponse,
  },
  {
    id: 'accounts.archive',
    method: 'POST',
    path: '/api/portfolios/:portfolioId/accounts/:id/archive',
    body: archiveAccountInputSchema,
  },

  { id: 'telegram.config.get', method: 'GET', path: '/api/telegram/config', response: telegramConfigSchema },
  { id: 'telegram.settings.get', method: 'GET', path: '/api/telegram', response: telegramSettingsViewSchema },
  {
    id: 'telegram.linkToken.create',
    method: 'POST',
    path: '/api/telegram/link-token',
    body: emptyBodySchema,
    response: telegramLinkTokenSchema,
  },
  { id: 'telegram.unlink', method: 'POST', path: '/api/telegram/unlink', body: confirmBodySchema },
  {
    id: 'telegram.settings.save',
    method: 'POST',
    path: '/api/telegram/settings',
    body: telegramSettingsInputSchema,
  },
  {
    id: 'telegram.portfolios.save',
    method: 'POST',
    path: '/api/telegram/portfolios/:id',
    body: telegramPortfolioSettingsInputSchema,
  },

  {
    id: 'internal.telegram.identity',
    method: 'POST',
    path: '/api/internal/telegram/identity',
    body: telegramIdentityInputSchema,
  },
  {
    id: 'internal.telegram.poll',
    method: 'POST',
    path: '/api/internal/telegram/poll',
    body: telegramPollInputSchema,
    response: telegramPollResponseSchema,
  },
  {
    id: 'internal.telegram.result',
    method: 'POST',
    path: '/api/internal/telegram/result',
    body: telegramResultInputSchema,
  },
  {
    id: 'internal.telegram.link',
    method: 'POST',
    path: '/api/internal/telegram/link',
    body: telegramInternalLinkInputSchema,
    response: telegramInternalLinkResponseSchema,
  },
  {
    id: 'internal.telegram.loginConfirm',
    method: 'POST',
    path: '/api/internal/telegram/login/confirm',
    body: telegramLoginConfirmInputSchema,
    response: telegramLoginConfirmResponseSchema,
  },
  {
    id: 'internal.telegram.status',
    method: 'POST',
    path: '/api/internal/telegram/status',
    body: telegramInternalStatusInputSchema,
    response: telegramInternalStatusResponseSchema,
  },
  {
    id: 'internal.telegram.action',
    method: 'POST',
    path: '/api/internal/telegram/action',
    body: telegramActionInputSchema,
    response: telegramActionResponseSchema,
  },

  {
    id: 'auth.telegram.start',
    method: 'POST',
    path: '/api/auth/telegram/start',
    body: emptyBodySchema,
    response: telegramStartResponseSchema,
  },
  {
    id: 'auth.telegram.status',
    method: 'POST',
    path: '/api/auth/telegram/status',
    body: telegramStatusInputSchema,
    response: telegramStatusResponseSchema,
  },
  {
    id: 'auth.telegram.webapp',
    method: 'POST',
    path: '/api/auth/telegram/webapp',
    body: telegramWebAppInputSchema,
    response: telegramWebAppResponseSchema,
  },
  {
    id: 'auth.credentials.save',
    method: 'POST',
    path: '/api/auth/credentials',
    body: credentialsInputSchema,
    response: credentialsResponseSchema,
  },
] as const satisfies readonly Omit<ApiContract, 'public'>[];

export type DeclaredApiContract = (typeof declaredContracts)[number];
export type ApiRouteId = DeclaredApiContract['id'];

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
