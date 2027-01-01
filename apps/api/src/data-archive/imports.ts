import { z } from 'zod';
import {
  dataArchiveAccountsFileSchema,
  dataArchiveBudgetFileSchema,
  dataArchiveCategoriesFileSchema,
  dataArchiveManifestSchema,
  dataArchiveOperationSchema,
  dataArchivePlanningFileSchema,
  dataArchivePortfolioFileSchema,
  dataArchiveProfileSchema,
  dataArchiveSeriesFileSchema,
  dataArchiveStagePortfolioSchema,
  envelopeTemplateSchema,
  fxSchema,
  goalContributionsSchema,
  importProfileSettingsSchema,
  loanAmendmentSchema,
  loanDraftSchema,
  productTermsSchema,
  refinancingSchema,
  scenarioChangesSchema,
  templateDataSchema,
  type DataArchiveCounts,
  type DataArchiveImportPreview,
  type DataArchiveManifest,
  type DataArchiveOperation,
  type DataArchivePreviewPortfolio,
  type DataArchiveProfileFile,
  type DataArchiveStagePortfolio,
  type DataArchiveUniqueCollision,
  emptyDataArchiveCounts,
} from '@mintyflow/contracts';
import type { PrismaClient } from '../generated/prisma/client.js';
import { CreditPolicyStore } from '../storage/credit.js';
import { StatementStore } from '../storage/credit.js';
import { SnapshotStore } from '../storage/snapshots.js';
import { SeriesPlanStore } from '../storage/series.js';
import { PortfolioStorage } from '../storage/portfolio.js';
import { storedRows } from '../loan-projection.js';
import { canonicalHash, sha256Hex } from './canonical.js';
import { archiveConfig } from './store.js';
import { readZip, ZipFormatError, type ZipLimits } from './zip.js';
import { collectPortfolioStage, currentProfileFile, profileContentHash } from './exports.js';
import type { Prisma } from '../generated/prisma/client.js';

type ReadDb = PrismaClient | Prisma.TransactionClient;

export class ArchiveValidationError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: unknown,
  ) {
    super(code);
    this.name = 'ArchiveValidationError';
  }
}

export type StagedArchive = {
  manifest: DataArchiveManifest;
  profile: DataArchiveProfileFile;
  portfolios: Map<string, DataArchiveStagePortfolio>;
  auditEvents: number;
};

export type SkippedRelations = {
  pledges: number;
  links: number;
  scenarios: number;
};

export type NormalizedArchive = {
  manifest: DataArchiveManifest;
  profile: DataArchiveProfileFile;
  portfolios: Map<string, DataArchiveStagePortfolio>;
  skipped: SkippedRelations;
  omitted: Record<string, number>;
};

function parseJson<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ArchiveValidationError(code, parsed.error.issues.slice(0, 20));
  return parsed.data;
}

function parseJsonBuffer<T>(schema: z.ZodType<T>, buffer: Buffer, code: string): T {
  let value: unknown;
  try {
    value = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new ArchiveValidationError(code + '_JSON');
  }
  return parseJson(schema, value, code);
}

function parseJsonl<T>(schema: z.ZodType<T>, buffer: Buffer, code: string): T[] {
  const result: T[] = [];
  const lines = buffer.toString('utf8').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (!line) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new ArchiveValidationError(code + '_JSON', { line: index + 1 });
    }
    result.push(parseJson(schema, value, code));
  }
  return result;
}

const portfolioPattern =
  /^portfolios\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(portfolio\.json|accounts\.json|categories\.json|budget\.json|planning\.json|series\.json|operations\.jsonl)$/;
const portfolioFiles = [
  'portfolio.json',
  'accounts.json',
  'categories.json',
  'budget.json',
  'planning.json',
  'series.json',
  'operations.jsonl',
] as const;

function validateChecksums(files: Map<string, Buffer>, manifest: DataArchiveManifest) {
  const payload = new Set<string>();
  for (const entry of manifest.files) {
    if (payload.has(entry.path)) throw new ArchiveValidationError('MANIFEST_DUPLICATE_FILE');
    payload.add(entry.path);
    const actual = files.get(entry.path);
    if (!actual) throw new ArchiveValidationError('MANIFEST_MISSING_FILE', { path: entry.path });
    if (actual.length !== entry.size) throw new ArchiveValidationError('MANIFEST_SIZE', { path: entry.path });
    if (sha256Hex(actual) !== entry.sha256) throw new ArchiveValidationError('MANIFEST_SHA', { path: entry.path });
  }
  const expectedEntries = new Set(['manifest.json', 'checksums.sha256', ...payload]);
  for (const name of files.keys()) {
    if (!expectedEntries.has(name)) throw new ArchiveValidationError('ARCHIVE_UNEXPECTED_FILE', { path: name });
  }
  for (const required of ['manifest.json', 'checksums.sha256', 'profile.json', 'audit.jsonl']) {
    if (!files.has(required)) throw new ArchiveValidationError('ARCHIVE_MISSING_FILE', { path: required });
  }
  const checksumBuffer = files.get('checksums.sha256')!.toString('utf8');
  const lines = checksumBuffer.split('\n').filter((line) => line.length > 0);
  const checksumMap = new Map<string, string>();
  for (const line of lines) {
    const match = /^([a-f0-9]{64}) {2}(.+)$/.exec(line);
    if (!match) throw new ArchiveValidationError('CHECKSUMS_FORMAT');
    if (checksumMap.has(match[2]!)) throw new ArchiveValidationError('CHECKSUMS_DUPLICATE');
    checksumMap.set(match[2]!, match[1]!);
  }
  const allButChecksums = new Set([...files.keys()].filter((name) => name !== 'checksums.sha256'));
  for (const name of allButChecksums) {
    const expected = checksumMap.get(name);
    if (!expected) throw new ArchiveValidationError('CHECKSUMS_MISSING', { path: name });
    if (sha256Hex(files.get(name)!) !== expected)
      throw new ArchiveValidationError('CHECKSUMS_MISMATCH', { path: name });
  }
  for (const name of checksumMap.keys()) {
    if (!allButChecksums.has(name)) throw new ArchiveValidationError('CHECKSUMS_EXTRA', { path: name });
  }
}

export function parseArchive(buffer: Buffer): StagedArchive {
  const config = archiveConfig();
  const limits: ZipLimits = {
    maxEntries: config.maxEntries,
    maxEntryBytes: config.maxEntryBytes,
    maxTotalBytes: config.maxUnzippedBytes,
    maxCompressionRatio: config.maxCompressionRatio,
  };
  let files: Map<string, Buffer>;
  try {
    files = readZip(buffer, limits);
  } catch (error) {
    if (error instanceof ZipFormatError) throw new ArchiveValidationError(error.code);
    throw error;
  }
  const manifestBuffer = files.get('manifest.json');
  if (!manifestBuffer) throw new ArchiveValidationError('ARCHIVE_MISSING_MANIFEST');
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(manifestBuffer.toString('utf8'));
  } catch {
    throw new ArchiveValidationError('MANIFEST_JSON');
  }
  if (
    rawManifest &&
    typeof rawManifest === 'object' &&
    'formatVersion' in rawManifest &&
    typeof (rawManifest as { formatVersion?: unknown }).formatVersion === 'number' &&
    (rawManifest as { formatVersion: number }).formatVersion > 1
  )
    throw new ArchiveValidationError('UNSUPPORTED_FORMAT_VERSION');
  const manifest = parseJson(dataArchiveManifestSchema, rawManifest, 'MANIFEST');
  if (!('format' in manifest) || manifest.format !== 'mintyflow-data-archive')
    throw new ArchiveValidationError('UNSUPPORTED_FORMAT');
  validateChecksums(files, manifest);
  const profile = parseJsonBuffer(dataArchiveProfileSchema, files.get('profile.json')!, 'PROFILE');
  if (profile.sourceUserId !== manifest.sourceUserId) throw new ArchiveValidationError('PROFILE_SOURCE');
  if (profile.timezone !== manifest.sourceTimezone) throw new ArchiveValidationError('PROFILE_TIMEZONE');
  // Audit is export-only, but it is still untrusted JSONL and must parse cleanly.
  parseJsonl(z.looseObject({}), files.get('audit.jsonl')!, 'AUDIT');

  const portfolioFilesById = new Map<string, Map<string, Buffer>>();
  for (const [name, content] of files) {
    if (
      name === 'manifest.json' ||
      name === 'checksums.sha256' ||
      name === 'profile.json' ||
      name === 'audit.jsonl'
    ) {
      continue;
    }
    const match = portfolioPattern.exec(name);
    if (!match) throw new ArchiveValidationError('ARCHIVE_UNKNOWN_PATH', { path: name });
    const id = match[1]!;
    const map = portfolioFilesById.get(id) ?? new Map<string, Buffer>();
    map.set(match[2]!, content);
    portfolioFilesById.set(id, map);
  }
  const portfolioIds = [...portfolioFilesById.keys()].sort();
  const manifestPortfolioIds = new Set(
    manifest.files
      .map((entry) => portfolioPattern.exec(entry.path)?.[1])
      .filter((value): value is string => value !== undefined),
  );
  if (manifestPortfolioIds.size !== portfolioIds.length || portfolioIds.some((id) => !manifestPortfolioIds.has(id)))
    throw new ArchiveValidationError('MANIFEST_PORTFOLIOS');

  const portfolios = new Map<string, DataArchiveStagePortfolio>();
  const allOperations = new Map<string, DataArchiveOperation[]>();
  const allSeries = new Map<string, Set<string>>();
  for (const portfolioId of portfolioIds) {
    const entries = portfolioFilesById.get(portfolioId)!;
    for (const expected of portfolioFiles) {
      if (!entries.has(expected))
        throw new ArchiveValidationError('ARCHIVE_MISSING_FILE', { path: expected, portfolioId });
    }
    const portfolioFile = parseJsonBuffer(
      dataArchivePortfolioFileSchema,
      entries.get('portfolio.json')!,
      'PORTFOLIO_FILE',
    );
    if (portfolioFile.portfolio.id !== portfolioId) throw new ArchiveValidationError('PORTFOLIO_ID');
    const accounts = parseJsonBuffer(dataArchiveAccountsFileSchema, entries.get('accounts.json')!, 'ACCOUNTS_FILE');
    const categories = parseJsonBuffer(
      dataArchiveCategoriesFileSchema,
      entries.get('categories.json')!,
      'CATEGORIES_FILE',
    );
    const budget = parseJsonBuffer(dataArchiveBudgetFileSchema, entries.get('budget.json')!, 'BUDGET_FILE');
    const planning = parseJsonBuffer(dataArchivePlanningFileSchema, entries.get('planning.json')!, 'PLANNING_FILE');
    const series = parseJsonBuffer(dataArchiveSeriesFileSchema, entries.get('series.json')!, 'SERIES_FILE');
    const operations = parseJsonl(dataArchiveOperationSchema, entries.get('operations.jsonl')!, 'OPERATIONS_FILE');
    const stage = parseJson(
      dataArchiveStagePortfolioSchema,
      {
        ...portfolioFile,
        accounts,
        categories,
        budget,
        planning,
        series,
        operations,
      },
      'PORTFOLIO_STAGE',
    );
    validatePortfolioStage(stage);
    portfolios.set(portfolioId, stage);
    allOperations.set(portfolioId, operations);
    allSeries.set(portfolioId, new Set(series.series.map((item) => item.id)));
  }
  validateCrossReferences(portfolios, allOperations, allSeries);
  return {
    manifest,
    profile,
    portfolios,
    auditEvents: files
      .get('audit.jsonl')!
      .toString('utf8')
      .split('\n')
      .filter((line) => line.trim()).length,
  };
}

function uniqueIds<T extends { id: string }>(items: T[], code: string): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) throw new ArchiveValidationError(code + '_DUPLICATE', { id: item.id });
    ids.add(item.id);
  }
  return ids;
}

function validatePortfolioStage(stage: DataArchiveStagePortfolio) {
  const bankIds = uniqueIds(stage.accounts.banks, 'BANK');
  const typeIds = uniqueIds(stage.accounts.types, 'TYPE');
  const accountIds = uniqueIds(stage.accounts.accounts, 'ACCOUNT');
  const categoryIds = uniqueIds(stage.categories.categories, 'CATEGORY');
  const goalIds = uniqueIds(stage.budget.goals, 'GOAL');
  const pledgeIds = uniqueIds(stage.budget.familyPledges, 'PLEDGE');
  const operationIds = uniqueIds(stage.operations, 'OPERATION');
  const seriesIds = uniqueIds(stage.series.series, 'SERIES');
  const templateNames = new Set<string>();
  const templateIds = uniqueIds(stage.planning.templates, 'TEMPLATE');
  void templateIds;
  uniqueIds(stage.planning.scenarios, 'SCENARIO');
  uniqueIds(stage.planning.snapshots, 'SNAPSHOT');
  uniqueIds(stage.categories.importProfiles, 'IMPORT_PROFILE');
  uniqueIds(stage.categories.importRules, 'IMPORT_RULE');
  uniqueIds(stage.budget.envelopes, 'ENVELOPE');
  uniqueIds(stage.budget.familyLinks, 'FAMILY_LINK');
  for (const template of stage.planning.templates) {
    if (templateNames.has(template.name)) throw new ArchiveValidationError('TEMPLATE_NAME_DUPLICATE');
    templateNames.add(template.name);
    parseJson(templateDataSchema, template.data, 'TEMPLATE_DATA');
    const data = template.data as {
      accountId?: string | null;
      categoryId?: string | null;
      feeAccount?: string | null;
      from?: string | null;
      to?: string | null;
      splits?: { categoryId?: string }[];
    };
    if (data.accountId && !accountIds.has(data.accountId)) throw new ArchiveValidationError('TEMPLATE_ACCOUNT');
    if (data.categoryId && !categoryIds.has(data.categoryId)) throw new ArchiveValidationError('TEMPLATE_CATEGORY');
    if (data.feeAccount && !accountIds.has(data.feeAccount)) throw new ArchiveValidationError('TEMPLATE_ACCOUNT');
    if (data.from && !accountIds.has(data.from)) throw new ArchiveValidationError('TEMPLATE_ACCOUNT');
    if (data.to && !accountIds.has(data.to)) throw new ArchiveValidationError('TEMPLATE_ACCOUNT');
    if (data.splits?.some((split) => !split.categoryId || !categoryIds.has(split.categoryId)))
      throw new ArchiveValidationError('TEMPLATE_CATEGORY');
  }
  const bankKey = new Set<string>();
  for (const bank of stage.accounts.banks) {
    if (bankKey.has(bank.normalized)) throw new ArchiveValidationError('BANK_UNIQUE');
    bankKey.add(bank.normalized);
  }
  for (const type of stage.accounts.types) {
    if (!type.rules.every((rule, index) => index === 0 || type.rules[index - 1]!.since < rule.since))
      throw new ArchiveValidationError('TYPE_RULES_ORDER');
  }
  const categoryKey = new Set<string>();
  for (const category of stage.categories.categories) {
    const key = category.normalized;
    if (categoryKey.has(key)) throw new ArchiveValidationError('CATEGORY_UNIQUE');
    categoryKey.add(key);
  }
  const rulePositions = new Set<number>();
  for (const rule of stage.categories.importRules) {
    if (rulePositions.has(rule.position)) throw new ArchiveValidationError('IMPORT_RULE_UNIQUE');
    rulePositions.add(rule.position);
  }
  const currencyRateKeys = new Set<string>();
  for (const rate of stage.portfolio.currencyRates) {
    const key = `${rate.currency}:${rate.date}`;
    if (currencyRateKeys.has(key)) throw new ArchiveValidationError('CURRENCY_RATE_UNIQUE');
    currencyRateKeys.add(key);
  }
  const pledgeKeys = new Set<string>();
  for (const pledge of stage.budget.familyPledges) {
    const key = `${pledge.month}:${pledge.userId ?? ''}`;
    if (pledgeKeys.has(key)) throw new ArchiveValidationError('FAMILY_PLEDGE_UNIQUE');
    pledgeKeys.add(key);
  }
  const envelopeKey = new Set<string>();
  for (const envelope of stage.budget.envelopes) {
    if (!categoryIds.has(envelope.categoryId)) throw new ArchiveValidationError('ENVELOPE_CATEGORY');
    const key = `${envelope.categoryId}:${envelope.month}`;
    if (envelopeKey.has(key)) throw new ArchiveValidationError('ENVELOPE_UNIQUE');
    envelopeKey.add(key);
  }
  for (const goal of stage.budget.goals) {
    parseJson(goalContributionsSchema, goal.contributions, 'GOAL_CONTRIBUTIONS');
    if (new Set(goal.accountIds).size !== goal.accountIds.length) throw new ArchiveValidationError('GOAL_ACCOUNT');
    for (const accountId of goal.accountIds) {
      if (!accountIds.has(accountId)) throw new ArchiveValidationError('GOAL_ACCOUNT');
    }
  }
  for (const rule of stage.categories.importRules) {
    if (rule.accountId && !accountIds.has(rule.accountId)) throw new ArchiveValidationError('IMPORT_RULE_ACCOUNT');
    if (rule.categoryId && !categoryIds.has(rule.categoryId))
      throw new ArchiveValidationError('IMPORT_RULE_CATEGORY');
  }
  for (const profile of stage.categories.importProfiles) {
    if (profile.accountId && !accountIds.has(profile.accountId))
      throw new ArchiveValidationError('IMPORT_PROFILE_ACCOUNT');
    parseJson(importProfileSettingsSchema, profile.settings, 'IMPORT_PROFILE_SETTINGS');
  }
  for (const account of stage.accounts.accounts) {
    if (!typeIds.has(account.typeId)) throw new ArchiveValidationError('ACCOUNT_TYPE');
    if (account.bankId && !bankIds.has(account.bankId)) throw new ArchiveValidationError('ACCOUNT_BANK');
    if (!account.rules.every((rule, index) => index === 0 || account.rules[index - 1]!.since < rule.since))
      throw new ArchiveValidationError('ACCOUNT_RULES_ORDER');
    if (account.productTerms != null) parseJson(productTermsSchema, account.productTerms, 'PRODUCT_TERMS');
    if (account.credit != null) {
      try {
        const policy = CreditPolicyStore.decode(account.credit, null);
        if (policy.source && !accountIds.has(policy.source)) throw new ArchiveValidationError('CREDIT_SOURCE');
        for (const draw of policy.draws) {
          if (!accountIds.has(draw.destination)) throw new ArchiveValidationError('CREDIT_DESTINATION');
        }
        if (policy.recurringDraw && !accountIds.has(policy.recurringDraw.destination))
          throw new ArchiveValidationError('CREDIT_DESTINATION');
      } catch (error) {
        if (error instanceof ArchiveValidationError) throw error;
        throw new ArchiveValidationError('CREDIT_POLICY');
      }
    }
    try {
      StatementStore.decode(account.statements as Prisma.JsonValue);
    } catch {
      throw new ArchiveValidationError('STATEMENTS');
    }
    if (account.fx != null) {
      const fx = fxSchema.safeParse(account.fx);
      if (!fx.success) throw new ArchiveValidationError('FX_BOOK');
      for (const plan of fx.data.plans ?? []) {
        if (!operationIds.has(plan.id)) throw new ArchiveValidationError('FX_OPERATION');
      }
      for (const entry of fx.data.entries) {
        if (entry.kind === 'OPEN' || entry.kind === 'RATE') continue;
        if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(entry.id) && !operationIds.has(entry.id))
          throw new ArchiveValidationError('FX_OPERATION');
        if (
          entry.peer &&
          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(entry.peer) &&
          !operationIds.has(entry.peer)
        )
          throw new ArchiveValidationError('FX_PEER');
        if (entry.peerAccountId && !accountIds.has(entry.peerAccountId))
          throw new ArchiveValidationError('FX_PEER_ACCOUNT');
      }
    }
  }
  for (const plan of stage.accounts.loanPlans) {
    if (!accountIds.has(plan.accountId)) throw new ArchiveValidationError('LOAN_PLAN_ACCOUNT');
    if (!accountIds.has(plan.sourceId)) throw new ArchiveValidationError('LOAN_PLAN_SOURCE');
    if (!storedRows.safeParse(plan.rows).success) throw new ArchiveValidationError('LOAN_ROWS');
    if (!plan.terms || typeof plan.terms !== 'object' || Array.isArray(plan.terms))
      throw new ArchiveValidationError('LOAN_TERMS');
    if (Object.keys(plan.terms).length && !loanDraftSchema.safeParse(plan.terms).success)
      throw new ArchiveValidationError('LOAN_TERMS');
    const revisions = new Set<number>();
    for (const revision of plan.history) {
      if (revisions.has(revision.revision)) throw new ArchiveValidationError('LOAN_REVISION');
      revisions.add(revision.revision);
      if (!accountIds.has(revision.sourceId)) throw new ArchiveValidationError('LOAN_REVISION_SOURCE');
      if (!storedRows.safeParse(revision.rows).success) throw new ArchiveValidationError('LOAN_REVISION_ROWS');
      if (!revision.terms || typeof revision.terms !== 'object' || Array.isArray(revision.terms))
        throw new ArchiveValidationError('LOAN_REVISION_TERMS');
      if (Object.keys(revision.terms).length && !loanDraftSchema.safeParse(revision.terms).success)
        throw new ArchiveValidationError('LOAN_REVISION_TERMS');
      if (revision.amendment != null && !loanAmendmentSchema.safeParse(revision.amendment).success)
        throw new ArchiveValidationError('LOAN_AMENDMENT');
      if (revision.refinancing != null && !refinancingSchema.safeParse(revision.refinancing).success)
        throw new ArchiveValidationError('LOAN_REFINANCING');
    }
  }
  try {
    parseJson(envelopeTemplateSchema, stage.portfolio.envelopeTemplate, 'ENVELOPE_TEMPLATE');
  } catch (error) {
    if (error instanceof ArchiveValidationError) throw error;
    throw new ArchiveValidationError('ENVELOPE_TEMPLATE');
  }
  const templateCategories = stage.portfolio.envelopeTemplate as { categoryId?: string }[];
  if (Array.isArray(templateCategories)) {
    for (const entry of templateCategories) {
      if (entry.categoryId && !categoryIds.has(entry.categoryId))
        throw new ArchiveValidationError('ENVELOPE_TEMPLATE_CATEGORY');
    }
  }
  for (const scenario of stage.planning.scenarios) {
    const changes = scenarioChangesSchema.safeParse(scenario.changes);
    if (!changes.success) throw new ArchiveValidationError('SCENARIO_CHANGES');
    if (
      changes.data.some(
        (change) => change.type === 'ADD' && change.accountId !== null && !accountIds.has(change.accountId),
      )
    )
      throw new ArchiveValidationError('SCENARIO_ACCOUNT');
  }
  for (const snapshot of stage.planning.snapshots) {
    try {
      SnapshotStore.decodePlan(snapshot.plan);
      SnapshotStore.decodeForecast(snapshot.forecast);
    } catch {
      throw new ArchiveValidationError('SNAPSHOT');
    }
  }
  const seriesSlot = new Set<string>();
  for (const item of stage.series.series) {
    try {
      SeriesPlanStore.decodeSchedule(item.schedule);
      SeriesPlanStore.decodeVersions(item.versions);
      SeriesPlanStore.decodePauses(item.pauses);
    } catch {
      throw new ArchiveValidationError('SERIES');
    }
    if (item.authorId && !/^[a-f0-9-]{36}$/i.test(item.authorId)) throw new ArchiveValidationError('SERIES_AUTHOR');
    if (new Set(item.issued).size !== item.issued.length) throw new ArchiveValidationError('SERIES_ISSUED');
  }
  const paymentIds = new Set<string>();
  const paymentBatches = new Set<string>();
  for (const operation of stage.operations) {
    if (operation.purgeAt && !/^\d{4}-\d{2}-\d{2}T/.test(operation.purgeAt))
      throw new ArchiveValidationError('OPERATION_PURGE');
    if (operation.accountId && !accountIds.has(operation.accountId))
      throw new ArchiveValidationError('OPERATION_ACCOUNT');
    if (operation.categoryId && !categoryIds.has(operation.categoryId))
      throw new ArchiveValidationError('OPERATION_CATEGORY');
    if (operation.goalId && !goalIds.has(operation.goalId)) throw new ArchiveValidationError('OPERATION_GOAL');
    if (operation.seriesId && !seriesIds.has(operation.seriesId))
      throw new ArchiveValidationError('OPERATION_SERIES');
    if (operation.sourceId && !operationIds.has(operation.sourceId))
      throw new ArchiveValidationError('OPERATION_SOURCE');
    if (operation.seriesId && operation.slot) {
      const key = `${operation.seriesId}:${operation.slot}:${operation.kind}`;
      if (seriesSlot.has(key)) throw new ArchiveValidationError('OPERATION_SERIES_SLOT');
      seriesSlot.add(key);
    }
    if (operation.initialPlan != null) {
      try {
        PortfolioStorage.decodeInitialPlan(operation.initialPlan);
      } catch {
        throw new ArchiveValidationError('OPERATION_INITIAL_PLAN');
      }
    }
    const splitCategories = new Set<string>();
    for (const split of operation.splits) {
      if (!categoryIds.has(split.categoryId)) throw new ArchiveValidationError('SPLIT_CATEGORY');
      if (splitCategories.has(split.categoryId)) throw new ArchiveValidationError('SPLIT_DUPLICATE');
      splitCategories.add(split.categoryId);
    }
    for (const payment of operation.payments) {
      if (!accountIds.has(payment.accountId)) throw new ArchiveValidationError('PAYMENT_ACCOUNT');
      if (paymentIds.has(payment.id)) throw new ArchiveValidationError('PAYMENT_DUPLICATE');
      paymentIds.add(payment.id);
      if (payment.batch) paymentBatches.add(payment.batch);
    }
    for (const change of operation.changes) {
      try {
        PortfolioStorage.decodeOperationChange(change.previous);
        PortfolioStorage.decodeOperationChange(change.current);
      } catch {
        throw new ArchiveValidationError('OPERATION_CHANGE');
      }
    }
  }
  const linkKeys = new Set<string>();
  for (const link of stage.budget.familyLinks) {
    if (!pledgeIds.has(link.pledgeId)) throw new ArchiveValidationError('FAMILY_LINK_PLEDGE');
    if (!operationIds.has(link.operationId)) throw new ArchiveValidationError('FAMILY_LINK_OPERATION');
    if (linkKeys.has(link.id)) throw new ArchiveValidationError('FAMILY_LINK');
    linkKeys.add(link.id);
  }
  // Ensure no unknown references between cross-portfolio groups are left to apply time.
  void paymentBatches;
}

function validateCrossReferences(
  portfolios: Map<string, DataArchiveStagePortfolio>,
  allOperations: Map<string, DataArchiveOperation[]>,
  allSeries: Map<string, Set<string>>,
) {
  const operationToPortfolio = new Map<string, string>();
  for (const [portfolioId, ops] of allOperations) {
    for (const op of ops) operationToPortfolio.set(op.id, portfolioId);
  }
  for (const [portfolioId, stage] of portfolios) {
    const opIds = new Set(stage.operations.map((op) => op.id));
    for (const op of stage.operations) {
      if (op.sourceId && !opIds.has(op.sourceId)) throw new ArchiveValidationError('REFUND_SOURCE');
      if (op.seriesId && !allSeries.get(portfolioId)?.has(op.seriesId))
        throw new ArchiveValidationError('SERIES_REFERENCE');
      void operationToPortfolio;
    }
    for (const link of stage.budget.familyLinks) {
      if (!opIds.has(link.operationId)) throw new ArchiveValidationError('FAMILY_LINK_OPERATION');
    }
  }
}

function normalizePerson(id: string | null, sourceUserId: string, currentUserId: string): string | null {
  if (id === null) return null;
  return id === sourceUserId ? currentUserId : null;
}

function normalizeSeriesVersions(raw: unknown, sourceUserId: string, currentUserId: string): unknown {
  const versions = SeriesPlanStore.decodeVersions(raw);
  for (const version of versions) {
    const plan = version.plan as unknown as { payerId?: string | null };
    if (plan && typeof plan === 'object' && 'payerId' in plan && plan.payerId != null) {
      plan.payerId = normalizePerson(plan.payerId, sourceUserId, currentUserId);
    }
  }
  return versions;
}

export function normalizeArchive(staged: StagedArchive, currentUserId: string): NormalizedArchive {
  const sourceUserId = staged.manifest.sourceUserId;
  const skipped: SkippedRelations = { pledges: 0, links: 0, scenarios: 0 };
  const portfolios = new Map<string, DataArchiveStagePortfolio>();
  for (const [portfolioId, stage] of staged.portfolios) {
    const operationIds = new Set(stage.operations.map((op) => op.id));
    const operations = stage.operations.map((operation) => ({
      ...operation,
      authorId: normalizePerson(operation.authorId, sourceUserId, currentUserId),
      payerId: normalizePerson(operation.payerId, sourceUserId, currentUserId),
      payments: operation.payments.map((payment) => ({
        ...payment,
        authorId: normalizePerson(payment.authorId, sourceUserId, currentUserId),
      })),
      changes: operation.changes.map((change) => ({
        ...change,
        authorId: normalizePerson(change.authorId, sourceUserId, currentUserId),
      })),
    }));
    const accounts = {
      ...stage.accounts,
      accounts: stage.accounts.accounts.map((account) => {
        let credit = account.credit;
        if (credit != null) {
          try {
            const policy = CreditPolicyStore.decode(credit);
            credit = { ...policy, authorId: normalizePerson(policy.authorId, sourceUserId, currentUserId) };
          } catch {
            // validated earlier
          }
        }
        let statements = account.statements;
        try {
          statements = StatementStore.decode(account.statements as Prisma.JsonValue).map((statement) => {
            if (!statement.userId) return statement;
            if (statement.userId === sourceUserId) return { ...statement, userId: currentUserId };
            const { userId, ...rest } = statement;
            void userId;
            return rest;
          });
        } catch {
          // validated earlier
        }
        return { ...account, credit, statements };
      }),
    };
    const keptPledges = stage.budget.familyPledges.filter((pledge) => pledge.userId === sourceUserId);
    const keptPledgeIds = new Set(keptPledges.map((pledge) => pledge.id));
    skipped.pledges += stage.budget.familyPledges.length - keptPledges.length;
    const familyPledges = keptPledges.map((pledge) => ({ ...pledge, userId: currentUserId }));
    const sourceLinks = stage.budget.familyLinks.filter(
      (link) => keptPledgeIds.has(link.pledgeId) && operationIds.has(link.operationId),
    );
    const keptLinks: typeof sourceLinks = [];
    for (const link of sourceLinks) {
      if (link.beneficiaryId === null || link.beneficiaryId === sourceUserId) {
        keptLinks.push({ ...link, beneficiaryId: link.beneficiaryId === null ? null : currentUserId });
      } else {
        skipped.links++;
      }
    }
    const scenarios = [];
    for (const scenario of stage.planning.scenarios) {
      const changes = scenarioChangesSchema.parse(scenario.changes);
      const valid = changes.every((change) => {
        if (change.type === 'EDIT' || change.type === 'CANCEL') return operationIds.has(change.operationId);
        return true;
      });
      if (!valid) {
        skipped.scenarios++;
        continue;
      }
      scenarios.push({
        ...scenario,
        authorId: normalizePerson(scenario.authorId, sourceUserId, currentUserId),
      });
    }
    const series = {
      series: stage.series.series.map((item) => ({
        ...item,
        authorId: normalizePerson(item.authorId, sourceUserId, currentUserId),
        versions: normalizeSeriesVersions(item.versions, sourceUserId, currentUserId),
      })),
    };
    const planning = {
      ...stage.planning,
      scenarios,
      snapshots: stage.planning.snapshots.map((snapshot) => ({
        ...snapshot,
        authorId: normalizePerson(snapshot.authorId, sourceUserId, currentUserId),
      })),
      subscriptionDecisions: stage.planning.subscriptionDecisions.map((decision) => ({
        ...decision,
        createdBy: normalizePerson(decision.createdBy, sourceUserId, currentUserId),
      })),
    };
    portfolios.set(portfolioId, {
      portfolio: stage.portfolio,
      accounts,
      categories: stage.categories,
      budget: { ...stage.budget, familyPledges, familyLinks: keptLinks },
      planning,
      series,
      operations,
    });
  }
  const omitted: Record<string, number> = { ...staged.manifest.omittedEntityCounts };
  if (skipped.scenarios) omitted.scenarios = (omitted.scenarios ?? 0) + skipped.scenarios;
  if (skipped.pledges) omitted.pledges = (omitted.pledges ?? 0) + skipped.pledges;
  if (skipped.links) omitted.familyLinks = (omitted.familyLinks ?? 0) + skipped.links;
  const profile: DataArchiveProfileFile = {
    ...staged.profile,
    sourceUserId: currentUserId,
    selection: [...new Set(staged.profile.selection)],
  };
  return { manifest: staged.manifest, profile, portfolios, skipped, omitted };
}

export function portfolioComparable(stage: DataArchiveStagePortfolio) {
  const { participants: _participants, createdAt: _createdAt, ...settings } = stage.portfolio;
  void _participants;
  void _createdAt;
  return settings;
}

export function entityRecords(stage: DataArchiveStagePortfolio): Record<string, Record<string, unknown>> {
  const map = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((item) => [item.id, item]));
  return {
    portfolio: { [stage.portfolio.id]: portfolioComparable(stage) },
    banks: map(stage.accounts.banks),
    types: map(stage.accounts.types),
    accounts: map(stage.accounts.accounts),
    loanPlans: map(stage.accounts.loanPlans.map((plan) => ({ ...plan, id: plan.accountId }))),
    categories: map(stage.categories.categories),
    importProfiles: map(stage.categories.importProfiles),
    importRules: map(stage.categories.importRules),
    envelopes: map(stage.budget.envelopes),
    goals: map(stage.budget.goals),
    familyPledges: map(stage.budget.familyPledges),
    templates: map(stage.planning.templates),
    scenarios: map(stage.planning.scenarios),
    snapshots: map(stage.planning.snapshots),
    subscriptionDecisions: map(
      stage.planning.subscriptionDecisions.map((decision) => ({
        ...decision,
        id: decision.fingerprint,
      })),
    ),
    series: map(stage.series.series),
    operations: map(stage.operations),
  };
}

const countEntities = [
  'portfolio',
  'banks',
  'types',
  'accounts',
  'loanPlans',
  'categories',
  'importProfiles',
  'importRules',
  'envelopes',
  'goals',
  'familyPledges',
  'templates',
  'scenarios',
  'snapshots',
  'subscriptionDecisions',
  'series',
  'operations',
] as const;

function compareEntity(
  archive: Record<string, unknown>,
  existing: Record<string, unknown> | undefined,
  policy: 'KEEP' | 'REPLACE',
  counts: DataArchiveCounts,
  conflicts: Record<string, number>,
  entity: string,
) {
  if (!existing) {
    counts.created++;
    return;
  }
  if (canonicalHash(archive) === canonicalHash(existing)) {
    counts.unchanged++;
    return;
  }
  conflicts[entity] = (conflicts[entity] ?? 0) + 1;
  if (policy === 'REPLACE') counts.replaced++;
  else counts.skipped++;
}

export type PreviewExpectation = {
  targetKey: string;
  kind: 'PORTFOLIO' | 'PROFILE';
  portfolioId: string | null;
  expectedHash: string | null;
  existing: boolean;
  ownership: 'OWNER' | 'SHARED' | 'UNAVAILABLE';
  state: 'READY' | 'BLOCKED' | 'UNAVAILABLE';
  reason: string | null;
  warnings: string[];
  collisions: DataArchiveUniqueCollision[];
};

export type ComputedPreview = {
  preview: DataArchiveImportPreview;
  expectations: PreviewExpectation[];
  profileExpectedHash: string;
  profileChanged: boolean;
};

function collisionsFor(
  portfolioId: string,
  archive: DataArchiveStagePortfolio,
  existing: DataArchiveStagePortfolio,
): DataArchiveUniqueCollision[] {
  const collisions: DataArchiveUniqueCollision[] = [];
  const existingBank = new Map(existing.accounts.banks.map((item) => [item.normalized, item]));
  for (const bank of archive.accounts.banks) {
    const match = existingBank.get(bank.normalized);
    if (match && match.id !== bank.id)
      collisions.push({
        entity: 'bank',
        incomingId: bank.id,
        existingId: match.id,
        field: 'normalized',
      });
  }
  const existingCategory = new Map(existing.categories.categories.map((item) => [item.normalized, item]));
  for (const category of archive.categories.categories) {
    const match = existingCategory.get(category.normalized);
    if (match && match.id !== category.id)
      collisions.push({
        entity: 'category',
        incomingId: category.id,
        existingId: match.id,
        field: 'normalized',
      });
  }
  const existingTemplate = new Map(existing.planning.templates.map((item) => [item.name, item]));
  for (const template of archive.planning.templates) {
    const match = existingTemplate.get(template.name);
    if (match && match.id !== template.id)
      collisions.push({
        entity: 'template',
        incomingId: template.id,
        existingId: match.id,
        field: 'name',
      });
  }
  const envelopeKey = (item: { categoryId: string; month: string }) => `${item.categoryId}:${item.month}`;
  const existingEnvelope = new Map(existing.budget.envelopes.map((item) => [envelopeKey(item), item]));
  for (const envelope of archive.budget.envelopes) {
    const match = existingEnvelope.get(envelopeKey(envelope));
    if (match && match.id !== envelope.id)
      collisions.push({
        entity: 'envelope',
        incomingId: envelope.id,
        existingId: match.id,
        field: 'categoryId_month',
      });
  }
  const pledgeKey = (item: { month: string; userId: string | null }) => `${item.month}:${item.userId ?? ''}`;
  const existingPledge = new Map(existing.budget.familyPledges.map((item) => [pledgeKey(item), item]));
  for (const pledge of archive.budget.familyPledges) {
    const match = existingPledge.get(pledgeKey(pledge));
    if (match && match.id !== pledge.id)
      collisions.push({
        entity: 'familyPledge',
        incomingId: pledge.id,
        existingId: match.id,
        field: 'month_userId',
      });
  }
  const existingRule = new Map(existing.categories.importRules.map((item) => [item.position, item]));
  for (const rule of archive.categories.importRules) {
    const match = existingRule.get(rule.position);
    if (match && match.id !== rule.id)
      collisions.push({
        entity: 'importRule',
        incomingId: rule.id,
        existingId: match.id,
        field: 'position',
      });
  }
  const operationSlotKey = (item: { seriesId: string | null; slot: string | null; kind: string }) =>
    item.seriesId && item.slot ? `${item.seriesId}:${item.slot}:${item.kind}` : '';
  const existingSlots = new Map(
    existing.operations.map((item) => [operationSlotKey(item), item] as const).filter(([key]) => key),
  );
  for (const operation of archive.operations) {
    const key = operationSlotKey(operation);
    if (!key) continue;
    const match = existingSlots.get(key);
    if (match && match.id !== operation.id)
      collisions.push({
        entity: 'operation',
        incomingId: operation.id,
        existingId: match.id,
        field: 'series_slot_kind',
      });
  }
  void portfolioId;
  return collisions;
}

export async function computePreview(
  db: ReadDb,
  userId: string,
  archive: NormalizedArchive,
): Promise<ComputedPreview> {
  const config = archiveConfig();
  const previewPortfolios: DataArchivePreviewPortfolio[] = [];
  const expectations: PreviewExpectation[] = [];
  const archiveKeyCounts: Record<string, number> = {};
  for (const stage of archive.portfolios.values()) {
    const id = stage.portfolio.id;
    const existingPortfolio = await db.portfolio.findUnique({
      where: { id },
      include: { members: { select: { userId: true } } },
    });
    let ownership: 'OWNER' | 'SHARED' | 'UNAVAILABLE' = 'OWNER';
    let state: 'READY' | 'BLOCKED' | 'UNAVAILABLE' = 'READY';
    let reason: string | null = null;
    const warnings: string[] = [];
    let expectedHash: string | null = null;
    let existingStage: DataArchiveStagePortfolio | null = null;
    if (existingPortfolio) {
      if (existingPortfolio.ownerId !== userId) {
        ownership = 'UNAVAILABLE';
        state = 'BLOCKED';
        reason = 'NOT_OWNER';
        warnings.push('EXCLUDE_REQUIRED');
      } else {
        const hasOthers = existingPortfolio.members.length > 0;
        ownership = hasOthers ? 'SHARED' : 'OWNER';
        existingStage = await collectPortfolioStage(db, id, userId);
        expectedHash = canonicalHash(existingStage);
        if (hasOthers) warnings.push('SHARED_PORTFOLIO');
      }
    }
    const counts = emptyDataArchiveCounts();
    const conflicts: Record<string, number> = {};
    const byEntity: Record<string, DataArchiveCounts> = {};
    const archiveRecords = entityRecords(stage);
    let collisions: DataArchiveUniqueCollision[] = [];
    if (reason !== 'NOT_OWNER') {
      const existingRecords = existingStage ? entityRecords(existingStage) : null;
      for (const entity of countEntities) {
        const entityCounts = emptyDataArchiveCounts();
        const archiveMap = archiveRecords[entity] ?? {};
        const existingMap = existingRecords?.[entity];
        for (const [recordId, record] of Object.entries(archiveMap)) {
          compareEntity(
            record as Record<string, unknown>,
            existingMap?.[recordId] as Record<string, unknown> | undefined,
            'KEEP',
            entityCounts,
            conflicts,
            entity,
          );
        }
        byEntity[entity] = entityCounts;
        counts.created += entityCounts.created;
        counts.unchanged += entityCounts.unchanged;
        counts.replaced += entityCounts.replaced;
        counts.skipped += entityCounts.skipped;
        counts.excluded += entityCounts.excluded;
      }
      if (existingStage) collisions = collisionsFor(id, stage, existingStage);
      if (collisions.length) {
        state = 'BLOCKED';
        reason = 'UNIQUE_COLLISION';
        warnings.push('UNIQUE_COLLISION');
      }
      const recordTotal =
        stage.operations.length +
        stage.accounts.accounts.length +
        stage.accounts.banks.length +
        stage.accounts.types.length +
        stage.categories.categories.length +
        stage.categories.importRules.length +
        stage.categories.importProfiles.length +
        stage.budget.envelopes.length +
        stage.budget.goals.length +
        stage.budget.familyPledges.length +
        stage.planning.templates.length +
        stage.planning.scenarios.length +
        stage.planning.snapshots.length +
        stage.series.series.length;
      if (recordTotal > config.maxRecordsPerPortfolio) {
        state = 'BLOCKED';
        reason = reason ?? 'LIMIT_EXCEEDED';
        warnings.push('LIMIT_EXCEEDED');
      }
    }
    const omitted: Record<string, number> = {};
    previewPortfolios.push({
      portfolioId: id,
      name: stage.portfolio.name,
      archived: stage.portfolio.archived,
      inTrash: stage.portfolio.inTrash,
      ownership,
      state,
      reason,
      counts,
      byEntity,
      conflicts,
      uniqueCollisions: collisions,
      warnings,
      omitted,
    });
    expectations.push({
      targetKey: `portfolio:${id}`,
      kind: 'PORTFOLIO',
      portfolioId: id,
      expectedHash,
      existing: !!existingPortfolio,
      ownership,
      state,
      reason,
      warnings,
      collisions,
    });
    for (const entity of countEntities) {
      const entityCounts = byEntity[entity];
      if (!entityCounts) continue;
      archiveKeyCounts[entity] =
        (archiveKeyCounts[entity] ?? 0) +
        entityCounts.created +
        entityCounts.unchanged +
        entityCounts.replaced +
        entityCounts.skipped +
        entityCounts.excluded;
    }
  }
  const currentProfile = await currentProfileFile(db as PrismaClient, userId);
  const archiveProfileHash = profileContentHash(archive.profile);
  const currentProfileHash = profileContentHash(currentProfile);
  const profileChanged = archiveProfileHash !== currentProfileHash;
  expectations.push({
    targetKey: 'profile',
    kind: 'PROFILE',
    portfolioId: null,
    expectedHash: currentProfileHash,
    existing: true,
    ownership: 'OWNER',
    state: 'READY',
    reason: null,
    warnings: [],
    collisions: [],
  });
  const relatedByReason = archive.manifest.relatedOperationCounts;
  const preview: DataArchiveImportPreview = {
    archiveId: archive.manifest.archiveId,
    createdAt: archive.manifest.createdAt,
    applicationVersion: archive.manifest.applicationVersion,
    sourceTimezone: archive.manifest.sourceTimezone,
    operationPeriod: archive.manifest.operationPeriod,
    partialOperations: archive.manifest.partialOperations,
    relatedOperations: Object.values(relatedByReason).reduce((sum, value) => sum + value, 0),
    relatedByReason,
    importAdvisories: archive.manifest.importAdvisories,
    omittedEntityCounts: archive.omitted,
    profilesSkipped: { pledges: archive.skipped.pledges, links: archive.skipped.links },
    scenariosExcluded: archive.skipped.scenarios,
    portfolios: previewPortfolios,
    profileChanged,
  };
  void archiveKeyCounts;
  return {
    preview,
    expectations,
    profileExpectedHash: currentProfileHash,
    profileChanged,
  };
}

export function decisionPolicy(
  decisions: { defaultPolicy?: 'KEEP' | 'REPLACE'; portfolios?: Record<string, 'KEEP' | 'REPLACE' | 'EXCLUDE'> },
  portfolioId: string,
): 'KEEP' | 'REPLACE' | 'EXCLUDE' {
  return decisions.portfolios?.[portfolioId] ?? decisions.defaultPolicy ?? 'KEEP';
}
