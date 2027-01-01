import { z } from 'zod';
import { confirmBodySchema } from './auth.js';
import {
  accountBaseSchema,
  creditModeSchema,
  dateSchema,
  idSchema,
  isoDateTimeSchema,
  moneySchema,
  operationKindSchema,
  roleSchema,
} from './primitives.js';
import { accountTypeColorSchema, archiveColorReferenceSchema } from './icon-colors.js';

export const dataArchiveFormat = 'mintyflow-data-archive';
export const dataArchiveFormatVersion = 1;

export const dataArchivePolicySchema = z.enum(['KEEP', 'REPLACE']);
export type DataArchivePolicy = z.infer<typeof dataArchivePolicySchema>;
export const dataArchivePortfolioDecisionSchema = z.enum(['KEEP', 'REPLACE', 'EXCLUDE']);
export type DataArchivePortfolioDecision = z.infer<typeof dataArchivePortfolioDecisionSchema>;

export const dataArchiveRecordDecisionSchema = z.object({
  portfolioId: idSchema,
  entity: z.string().min(1).max(80),
  id: idSchema,
  policy: dataArchivePolicySchema,
});
export type DataArchiveRecordDecision = z.infer<typeof dataArchiveRecordDecisionSchema>;

export const dataArchiveDecisionsSchema = z.object({
  defaultPolicy: dataArchivePolicySchema.optional(),
  portfolios: z.record(z.string(), dataArchivePortfolioDecisionSchema).optional(),
  records: z.array(dataArchiveRecordDecisionSchema).max(100000).optional(),
  profile: z.enum(['APPLY', 'SKIP']).optional(),
});
export type DataArchiveDecisionsInput = z.infer<typeof dataArchiveDecisionsSchema>;

export const dataArchiveDecisionsParsedSchema = z.object({
  defaultPolicy: dataArchivePolicySchema,
  portfolios: z.record(z.string(), dataArchivePortfolioDecisionSchema),
  records: z.array(dataArchiveRecordDecisionSchema),
  profile: z.enum(['APPLY', 'SKIP']),
});
export type DataArchiveDecisions = z.infer<typeof dataArchiveDecisionsParsedSchema>;

export const dataArchiveJobStatuses = [
  'QUEUED',
  'RUNNING',
  'READY',
  'AWAITING_CONFIRM',
  'APPLYING',
  'SUCCEEDED',
  'PARTIAL',
  'CONFLICT',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
  'INTERRUPTED',
] as const;
export const dataArchiveJobStatusSchema = z.enum(dataArchiveJobStatuses);
export type DataArchiveJobStatus = z.infer<typeof dataArchiveJobStatusSchema>;

export const dataArchiveItemStates = ['PENDING', 'RUNNING', 'APPLIED', 'SKIPPED', 'CONFLICT', 'FAILED'] as const;
export const dataArchiveItemStateSchema = z.enum(dataArchiveItemStates);
export type DataArchiveItemState = z.infer<typeof dataArchiveItemStateSchema>;

export const dataArchiveCountsSchema = z.object({
  created: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  replaced: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  excluded: z.number().int().nonnegative(),
});
export type DataArchiveCounts = z.infer<typeof dataArchiveCountsSchema>;

const emptyCounts = (): DataArchiveCounts => ({ created: 0, unchanged: 0, replaced: 0, skipped: 0, excluded: 0 });

export const dataArchiveUniqueCollisionSchema = z.object({
  entity: z.string(),
  incomingId: idSchema,
  existingId: idSchema,
  field: z.string(),
});
export type DataArchiveUniqueCollision = z.infer<typeof dataArchiveUniqueCollisionSchema>;

export const dataArchivePreviewPortfolioSchema = z.object({
  portfolioId: idSchema,
  name: z.string(),
  archived: z.boolean(),
  inTrash: z.boolean(),
  ownership: z.enum(['OWNER', 'SHARED', 'UNAVAILABLE']),
  state: z.enum(['READY', 'BLOCKED', 'UNAVAILABLE']),
  reason: z.string().nullable(),
  counts: dataArchiveCountsSchema,
  byEntity: z.record(z.string(), dataArchiveCountsSchema),
  conflicts: z.record(z.string(), z.number().int().nonnegative()),
  uniqueCollisions: z.array(dataArchiveUniqueCollisionSchema),
  warnings: z.array(z.string()),
  omitted: z.record(z.string(), z.number().int().nonnegative()),
});
export type DataArchivePreviewPortfolio = z.infer<typeof dataArchivePreviewPortfolioSchema>;

export const dataArchiveImportPreviewSchema = z.object({
  archiveId: idSchema,
  createdAt: isoDateTimeSchema,
  applicationVersion: z.string(),
  sourceTimezone: z.string(),
  operationPeriod: z.object({
    from: dateSchema.nullable(),
    to: dateSchema.nullable(),
  }),
  partialOperations: z.boolean(),
  relatedOperations: z.number().int().nonnegative(),
  relatedByReason: z.record(z.string(), z.number().int().nonnegative()),
  importAdvisories: z.array(z.string()),
  omittedEntityCounts: z.record(z.string(), z.number().int().nonnegative()),
  profilesSkipped: z.object({ pledges: z.number().int().nonnegative(), links: z.number().int().nonnegative() }),
  scenariosExcluded: z.number().int().nonnegative(),
  portfolios: z.array(dataArchivePreviewPortfolioSchema),
  profileChanged: z.boolean(),
});
export type DataArchiveImportPreview = z.infer<typeof dataArchiveImportPreviewSchema>;

export const dataArchiveImportPreviewResponseSchema = z.object({
  jobId: idSchema,
  token: z.string(),
  preview: dataArchiveImportPreviewSchema,
});
export type DataArchiveImportPreviewResponse = z.infer<typeof dataArchiveImportPreviewResponseSchema>;

export const dataArchiveItemSchema = z.object({
  targetKey: z.string(),
  kind: z.enum(['PORTFOLIO', 'PROFILE']),
  portfolioId: idSchema.nullable(),
  state: dataArchiveItemStateSchema,
  attemptNo: z.number().int().nonnegative(),
  errorCode: z.string().nullable(),
  result: z.unknown().nullable(),
});
export type DataArchiveItem = z.infer<typeof dataArchiveItemSchema>;

export const dataArchiveJobSchema = z.object({
  id: idSchema,
  kind: z.enum(['EXPORT', 'IMPORT']),
  status: dataArchiveJobStatusSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema.nullable(),
  fileName: z.string().nullable(),
  fileSize: z.string().nullable(),
  archiveSha256: z.string().nullable(),
  operationPeriod: z.object({ from: dateSchema.nullable(), to: dateSchema.nullable() }).nullable(),
  errorCode: z.string().nullable(),
  result: z.unknown().nullable(),
  preview: dataArchiveImportPreviewSchema.nullable(),
  items: z.array(dataArchiveItemSchema),
});
export type DataArchiveJob = z.infer<typeof dataArchiveJobSchema>;

export const dataArchiveExportInputSchema = z
  .object({
    from: dateSchema.nullable(),
    to: dateSchema.nullable(),
  })
  .refine((value) => (value.from === null) === (value.to === null), { message: 'period' })
  .refine((value) => value.from === null || value.from <= value.to!, { message: 'period' });
export type DataArchiveExportInput = z.infer<typeof dataArchiveExportInputSchema>;

export const dataArchiveConfirmInputSchema = confirmBodySchema.extend({
  jobId: idSchema,
  token: z.string().min(16).max(200),
  decisions: dataArchiveDecisionsSchema,
});
export type DataArchiveConfirmInput = z.infer<typeof dataArchiveConfirmInputSchema>;

// ---------------------------------------------------------------------------
// Archive format (v1)
// ---------------------------------------------------------------------------

const isoDateSchema = isoDateTimeSchema;
const record = z.record(z.string(), z.unknown());

export const dataArchiveParticipantSchema = z.object({
  userId: idSchema,
  role: roleSchema,
  isOwner: z.boolean(),
  isSourceUser: z.boolean(),
});

export const dataArchiveCurrencyRateSchema = z.object({
  currency: z.string().length(3),
  date: dateSchema,
  micros: z.string().regex(/^\d+$/),
});

export const dataArchivePortfolioFileSchema = z.object({
  portfolio: z.object({
    id: idSchema,
    name: z.string().min(1),
    color: archiveColorReferenceSchema,
    icon: z.string(),
    minimum: moneySchema,
    createdAt: isoDateSchema,
    archived: z.boolean(),
    inTrash: z.boolean(),
    envelopeTemplate: z.unknown(),
    currencyRates: z.array(dataArchiveCurrencyRateSchema),
    participants: z.array(dataArchiveParticipantSchema),
  }),
});
export type DataArchivePortfolioFile = z.infer<typeof dataArchivePortfolioFileSchema>;

const archiveTypeRuleSchema = z.object({
  since: dateSchema,
  free: z.boolean(),
  savings: z.boolean(),
  net: z.boolean(),
});

export const dataArchiveAccountTypeSchema = z.object({
  id: idSchema,
  base: accountBaseSchema,
  name: z.string().nullable(),
  icon: z.string().nullable(),
  color: accountTypeColorSchema,
  rules: z.array(archiveTypeRuleSchema),
});

const archiveAccountRuleSchema = z.object({
  since: dateSchema,
  free: z.boolean().nullable(),
  savings: z.boolean().nullable(),
  net: z.boolean().nullable(),
  creditMode: creditModeSchema,
});

export const dataArchiveBankSchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  normalized: z.string().min(1),
  createdAt: isoDateSchema,
});

export const dataArchiveAccountSchema = z.object({
  id: idSchema,
  typeId: idSchema,
  name: z.string().min(1),
  bankId: idSchema.nullable().optional(),
  currency: z.string().length(3),
  opening: dateSchema,
  balance: moneySchema,
  limit: moneySchema,
  overdueIncome: z.boolean(),
  overdueExpense: z.boolean(),
  forbidNegative: z.boolean(),
  archivedOn: dateSchema.nullable(),
  createdAt: isoDateSchema,
  icon: z.string().nullable(),
  color: archiveColorReferenceSchema.nullable(),
  productTerms: z.unknown().nullable(),
  credit: z.unknown().nullable(),
  creditRevision: z.number().int().nonnegative(),
  statements: z.array(z.unknown()),
  fx: z.unknown().nullable(),
  rules: z.array(archiveAccountRuleSchema),
});

export const dataArchiveLoanRevisionSchema = z.object({
  accountId: idSchema,
  revision: z.number().int(),
  createdAt: isoDateSchema,
  sourceId: idSchema,
  rows: z.unknown(),
  terms: z.unknown(),
  reason: z.string(),
  amendment: z.unknown().nullable(),
  refinancing: z.unknown().nullable(),
});

export const dataArchiveLoanPlanSchema = z.object({
  accountId: idSchema,
  sourceId: idSchema,
  through: dateSchema,
  revision: z.number().int(),
  rows: z.unknown(),
  terms: z.unknown(),
  history: z.array(dataArchiveLoanRevisionSchema),
});

export const dataArchiveAccountsFileSchema = z.object({
  banks: z.array(dataArchiveBankSchema).default([]),
  types: z.array(dataArchiveAccountTypeSchema),
  accounts: z.array(dataArchiveAccountSchema),
  loanPlans: z.array(dataArchiveLoanPlanSchema),
});
export type DataArchiveAccountsFile = z.infer<typeof dataArchiveAccountsFileSchema>;

export const dataArchiveCategorySchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  normalized: z.string().min(1),
  archived: z.boolean(),
  createdAt: isoDateSchema,
  icon: z.string().nullable(),
  color: archiveColorReferenceSchema.nullable(),
});

export const dataArchiveImportProfileSchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  accountId: idSchema.nullable(),
  settings: z.unknown(),
});

export const dataArchiveImportRuleSchema = z.object({
  id: idSchema,
  position: z.number().int(),
  enabled: z.boolean(),
  kind: z.enum(['INCOME', 'EXPENSE']),
  accountId: idSchema.nullable(),
  description: z.string(),
  normalized: z.string(),
  categoryId: idSchema.nullable(),
  tags: z.array(z.string()),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const dataArchiveCategoriesFileSchema = z.object({
  categories: z.array(dataArchiveCategorySchema),
  importProfiles: z.array(dataArchiveImportProfileSchema),
  importRules: z.array(dataArchiveImportRuleSchema),
});
export type DataArchiveCategoriesFile = z.infer<typeof dataArchiveCategoriesFileSchema>;

export const dataArchiveEnvelopeSchema = z.object({
  id: idSchema,
  categoryId: idSchema,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  amount: moneySchema,
  rollover: z.enum(['RETURN', 'CARRY', 'CAP']),
  cap: moneySchema.nullable(),
  deadline: z.string().nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const dataArchiveGoalSchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  targetAmount: moneySchema,
  targetDate: dateSchema,
  contributions: z.unknown(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
  accountIds: z.array(idSchema),
});

export const dataArchiveFamilyPledgeSchema = z.object({
  id: idSchema,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  userId: idSchema.nullable(),
  promisedAmount: moneySchema,
  dueDate: dateSchema.nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const dataArchiveFamilyLinkSchema = z.object({
  id: idSchema,
  pledgeId: idSchema,
  operationId: idSchema,
  beneficiaryId: idSchema.nullable(),
  createdAt: isoDateSchema,
});

export const dataArchiveBudgetFileSchema = z.object({
  envelopes: z.array(dataArchiveEnvelopeSchema),
  goals: z.array(dataArchiveGoalSchema),
  familyPledges: z.array(dataArchiveFamilyPledgeSchema),
  familyLinks: z.array(dataArchiveFamilyLinkSchema),
});
export type DataArchiveBudgetFile = z.infer<typeof dataArchiveBudgetFileSchema>;

export const dataArchiveTemplateSchema = z.object({
  id: idSchema,
  name: z.string(),
  data: z.unknown(),
});

export const dataArchiveScenarioSchema = z.object({
  id: idSchema,
  authorId: idSchema.nullable(),
  name: z.string(),
  changes: z.unknown(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const dataArchiveSnapshotSchema = z.object({
  id: idSchema,
  authorId: idSchema.nullable(),
  name: z.string(),
  asOf: dateSchema,
  through: dateSchema,
  plan: z.unknown(),
  forecast: z.unknown(),
  createdAt: isoDateSchema,
});

export const dataArchiveSubscriptionDecisionSchema = z.object({
  fingerprint: z.string(),
  action: z.string(),
  createdBy: idSchema.nullable(),
  createdAt: isoDateSchema,
});

export const dataArchivePlanningFileSchema = z.object({
  templates: z.array(dataArchiveTemplateSchema),
  scenarios: z.array(dataArchiveScenarioSchema),
  snapshots: z.array(dataArchiveSnapshotSchema),
  subscriptionDecisions: z.array(dataArchiveSubscriptionDecisionSchema),
});
export type DataArchivePlanningFile = z.infer<typeof dataArchivePlanningFileSchema>;

export const dataArchiveSeriesSchema = z.object({
  id: idSchema,
  authorId: idSchema.nullable(),
  schedule: z.unknown(),
  versions: z.unknown(),
  pauses: z.unknown(),
  issued: z.array(z.string()),
  through: dateSchema,
  revision: z.number().int(),
  createdAt: isoDateSchema,
});

export const dataArchiveSeriesFileSchema = z.object({
  series: z.array(dataArchiveSeriesSchema),
});
export type DataArchiveSeriesFile = z.infer<typeof dataArchiveSeriesFileSchema>;

export const dataArchivePaymentSchema = z.object({
  id: idSchema,
  batch: idSchema.nullable(),
  accountId: idSchema,
  authorId: idSchema.nullable(),
  date: dateSchema,
  amount: moneySchema,
  createdAt: isoDateSchema,
});

export const dataArchiveSplitSchema = z.object({
  categoryId: idSchema,
  amount: moneySchema,
});

export const dataArchiveChangeSchema = z.object({
  authorId: idSchema.nullable(),
  previous: z.unknown(),
  current: z.unknown(),
  createdAt: isoDateSchema,
});

export const dataArchiveOperationSchema = z.object({
  id: idSchema,
  revision: z.number().int(),
  initialPlan: z.unknown().nullable(),
  creditKey: z.string().nullable(),
  creditTransfer: z.boolean(),
  loanPenalty: z.string().nullable(),
  seriesId: idSchema.nullable(),
  slot: z.string().nullable(),
  scheduled: dateSchema.nullable(),
  manualDate: z.boolean(),
  provisional: z.boolean(),
  exception: z.boolean(),
  suspended: z.boolean(),
  purgeAt: isoDateSchema.nullable(),
  trashId: idSchema.nullable(),
  tags: z.array(z.string()),
  authorId: idSchema.nullable(),
  payerId: idSchema.nullable(),
  kind: operationKindSchema,
  group: idSchema.nullable(),
  transfer: z.string().nullable(),
  detached: z.boolean(),
  cancelled: z.boolean(),
  sourceId: idSchema.nullable(),
  goalId: idSchema.nullable(),
  name: z.string(),
  comment: z.string(),
  categoryId: idSchema.nullable(),
  accountId: idSchema.nullable(),
  planned: dateSchema,
  due: dateSchema,
  amount: moneySchema,
  closed: z.boolean(),
  createdAt: isoDateSchema,
  splits: z.array(dataArchiveSplitSchema),
  payments: z.array(dataArchivePaymentSchema),
  changes: z.array(dataArchiveChangeSchema),
});
export type DataArchiveOperation = z.infer<typeof dataArchiveOperationSchema>;

export const dataArchiveAuditSchema = z.object({
  eventId: z.string(),
  createdAt: isoDateSchema,
  category: z.string(),
  action: z.string(),
  result: z.enum(['SUCCESS', 'FAILED', 'DENIED']),
  portfolioIds: z.array(idSchema),
  entityId: idSchema.nullable(),
  actorKind: z.enum(['SOURCE_USER', 'OTHER_USER', 'SYSTEM', 'UNKNOWN']),
  targetKind: z.enum(['SOURCE_USER', 'OTHER_USER', 'SYSTEM', 'UNKNOWN']),
  metadata: record,
});
export type DataArchiveAudit = z.infer<typeof dataArchiveAuditSchema>;

export const dataArchiveProfileSchema = z.object({
  sourceUserId: idSchema,
  email: z.string().nullable(),
  timezone: z.string(),
  preferences: z.unknown().nullable(),
  intro: z.unknown(),
  seenHints: z.array(z.string()),
  onboarded: z.boolean(),
  calendarVersion: z.number().int().nonnegative().optional(),
  selection: z.array(idSchema),
  telegramSettings: z
    .object({
      enabled: z.boolean(),
      quietStart: z.string().nullable(),
      quietEnd: z.string().nullable(),
      events: z.unknown(),
    })
    .nullable(),
  telegramPortfolios: z.array(
    z.object({
      portfolioId: idSchema,
      enabled: z.boolean(),
      events: z.unknown(),
    }),
  ),
});
export type DataArchiveProfileFile = z.infer<typeof dataArchiveProfileSchema>;

export const dataArchiveManifestFileSchema = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

export const dataArchiveManifestSchema = z.object({
  format: z.literal(dataArchiveFormat),
  formatVersion: z.literal(dataArchiveFormatVersion),
  archiveId: idSchema,
  createdAt: isoDateSchema,
  sourceUserId: idSchema,
  sourceTimezone: z.string(),
  applicationVersion: z.string(),
  databaseSchemaVersion: z.string(),
  operationPeriod: z.object({
    from: dateSchema.nullable(),
    to: dateSchema.nullable(),
  }),
  partialOperations: z.boolean(),
  relatedOperationCounts: z.record(z.string(), z.number().int().nonnegative()),
  omittedEntityCounts: z.record(z.string(), z.number().int().nonnegative()),
  importAdvisories: z.array(z.string()),
  entityCounts: z.record(z.string(), z.number().int().nonnegative()),
  files: z.array(dataArchiveManifestFileSchema),
});
export type DataArchiveManifest = z.infer<typeof dataArchiveManifestSchema>;

export const dataArchiveChecksumSchema = z.string().regex(/^[a-f0-9]{64} {2}.+$/);

export const dataArchiveStagePortfolioSchema = dataArchivePortfolioFileSchema.extend({
  accounts: dataArchiveAccountsFileSchema,
  categories: dataArchiveCategoriesFileSchema,
  budget: dataArchiveBudgetFileSchema,
  planning: dataArchivePlanningFileSchema,
  series: dataArchiveSeriesFileSchema,
  operations: z.array(dataArchiveOperationSchema),
});
export type DataArchiveStagePortfolio = z.infer<typeof dataArchiveStagePortfolioSchema>;

export { emptyCounts as emptyDataArchiveCounts };
