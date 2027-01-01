import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import type {
  DataArchiveAccountsFile,
  DataArchiveAudit,
  DataArchiveBudgetFile,
  DataArchiveCategoriesFile,
  DataArchiveManifest,
  DataArchiveOperation,
  DataArchivePlanningFile,
  DataArchivePortfolioFile,
  DataArchiveProfileFile,
  DataArchiveSeriesFile,
  DataArchiveStagePortfolio,
} from '@mintyflow/contracts';
import { fxSchema, type ScenarioChange } from '@mintyflow/contracts';
import { scrubAuditMetadata } from '../audit.js';
import { CreditPolicyStore } from '../storage/credit.js';
import { storedRows } from '../loan-projection.js';
import { canonicalHash, sha256Hex } from './canonical.js';
import { archiveConfig, ensureArchiveDir, removeArchivePath, storagePath } from './store.js';
import { writeZipFromFiles, type ZipEntrySource } from './zip.js';

type Tx = Prisma.TransactionClient;

export type ExportPeriod = { from: string | null; to: string | null };

export type ExportArchiveResult = {
  relativePath: string;
  fileName: string;
  fileSize: number;
  sha256: string;
  createdAt: string;
  manifest: DataArchiveManifest;
  entityCounts: Record<string, number>;
  portfolioIds: string[];
};

const applicationVersion = (
  process.env.MINTYFLOW_VERSION ||
  (() => {
    try {
      return readFileSync(resolve(__dirname, '../../../../version.txt'), 'utf8');
    } catch {
      return 'unknown';
    }
  })()
).trim();

const databaseSchemaVersion = process.env.MINTYFLOW_DATABASE_SCHEMA_VERSION || 'postgresql';

function iso(value: Date) {
  return value.toISOString();
}

function operationOrder(
  operation: { id: string; due: string; position: bigint | null },
  other: { id: string; due: string; position: bigint | null },
) {
  if (operation.due !== other.due) return operation.due < other.due ? -1 : 1;
  const left = operation.position ?? 0n;
  const right = other.position ?? 0n;
  if (left !== right) return left < right ? -1 : 1;
  return operation.id < other.id ? -1 : operation.id > other.id ? 1 : 0;
}

type OperationMeta = {
  id: string;
  portfolioId: string;
  due: string;
  position: bigint;
  group: string | null;
  sourceId: string | null;
  trashId: string | null;
  creditKey: string | null;
  seriesId: string | null;
};

type ProfileSink = Pick<PrismaClient, 'telegramSettings' | 'telegramPortfolioSettings'>;

async function profileFile(
  sink: ProfileSink,
  user: Prisma.UserGetPayload<object>,
  accessibleIds: string[],
): Promise<DataArchiveProfileFile> {
  const tx = sink;
  const telegram = await tx.telegramSettings.findUnique({ where: { userId: user.id } });
  const telegramPortfolios = await tx.telegramPortfolioSettings.findMany({
    where: { userId: user.id, portfolioId: { in: accessibleIds } },
    orderBy: { portfolioId: 'asc' },
  });
  return {
    sourceUserId: user.id,
    email: user.email,
    timezone: user.timezone,
    preferences: user.preferences ?? null,
    intro: user.intro ?? {},
    seenHints: [...user.seenHints].sort(),
    onboarded: user.onboarded,
    calendarVersion: user.calendarVersion,
    selection: [...user.selection],
    telegramSettings: telegram
      ? {
          enabled: telegram.enabled,
          quietStart: telegram.quietStart,
          quietEnd: telegram.quietEnd,
          events: telegram.events ?? {},
        }
      : null,
    telegramPortfolios: telegramPortfolios.map((item) => ({
      portfolioId: item.portfolioId,
      enabled: item.enabled,
      events: item.events ?? {},
    })),
  };
}

export type PortfolioStatic = {
  portfolio: DataArchivePortfolioFile['portfolio'];
  accounts: DataArchiveAccountsFile;
  categories: DataArchiveCategoriesFile;
  budget: DataArchiveBudgetFile;
  planning: DataArchivePlanningFile;
  series: DataArchiveSeriesFile;
  seeds: {
    fxIds: Set<string>;
    fxGroups: Set<string>;
    loanGroups: Set<string>;
    creditPrefixes: string[];
    creditGroups: Set<string>;
  };
  scenarioChanges: Map<string, ScenarioChange[]>;
};

export async function collectPortfolioStatic(
  tx: Tx,
  portfolioId: string,
  sourceUserId: string,
): Promise<PortfolioStatic> {
  const portfolio = await tx.portfolio.findUniqueOrThrow({
    where: { id: portfolioId },
    include: { currencyRates: { orderBy: [{ currency: 'asc' }, { date: 'asc' }] }, members: true },
  });
  const memberships = portfolio.members.map((member) => ({
    userId: member.userId,
    role: member.role,
    isOwner: false,
    isSourceUser: member.userId === sourceUserId,
  }));
  const participants = [
    {
      userId: portfolio.ownerId,
      role: 'OWNER' as const,
      isOwner: true,
      isSourceUser: portfolio.ownerId === sourceUserId,
    },
    ...memberships,
  ].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));

  const categories = await tx.category.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const importProfiles = await tx.importProfile.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const importRules = await tx.importRule.findMany({
    where: { portfolioId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
  });
  const types = await tx.accountType.findMany({
    where: { portfolioId },
    include: { rules: { orderBy: { since: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  const banks = await tx.bank.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const accounts = await tx.account.findMany({
    where: { type: { portfolioId } },
    include: { rules: { orderBy: { since: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  const loanPlans = await tx.loanPlan.findMany({
    where: { account: { type: { portfolioId } } },
    include: { history: { orderBy: { revision: 'asc' } } },
    orderBy: { accountId: 'asc' },
  });
  const envelopes = await tx.budgetEnvelope.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const goals = await tx.planGoal.findMany({
    where: { portfolioId },
    include: { accounts: { orderBy: { accountId: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  const familyPledges = await tx.familyPledge.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const templates = await tx.operationTemplate.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const scenarios = await tx.planScenario.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const snapshots = await tx.planSnapshot.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });
  const subscriptionDecisions = await tx.subscriptionDecision.findMany({
    where: { portfolioId },
    orderBy: { fingerprint: 'asc' },
  });
  const series = await tx.recurringSeries.findMany({ where: { portfolioId }, orderBy: { id: 'asc' } });

  const seeds: PortfolioStatic['seeds'] = {
    fxIds: new Set(),
    fxGroups: new Set(),
    loanGroups: new Set(),
    creditPrefixes: [],
    creditGroups: new Set(),
  };
  for (const account of accounts) {
    if (account.fx != null) {
      const book = fxSchema.safeParse(account.fx);
      if (!book.success) throw new Error('ARCHIVE_SOURCE_FX_INVALID');
      for (const plan of book.data.plans ?? []) seeds.fxIds.add(plan.id);
      for (const entry of book.data.entries) {
        // OPEN and RATE entries are valuation bookkeeping, not operation references.
        if (entry.kind === 'OPEN' || entry.kind === 'RATE') continue;
        if (isUuid(entry.id)) seeds.fxIds.add(entry.id);
        if (entry.peer && isUuid(entry.peer)) seeds.fxIds.add(entry.peer);
        if (entry.group) seeds.fxGroups.add(entry.group);
      }
    }
    if (account.credit != null) {
      const policy = CreditPolicyStore.decode(account.credit, null);
      seeds.creditPrefixes.push(`${account.id}/`, `${account.id}:draw/`, `${account.id}:recurring/`);
      for (const draw of policy.draws) seeds.creditGroups.add(draw.group);
    }
  }
  for (const plan of loanPlans) {
    const rows = storedRows.safeParse(plan.rows);
    if (rows.success) for (const row of rows.data) seeds.loanGroups.add(row.group);
  }

  const scenarioChanges = new Map<string, ScenarioChange[]>();
  for (const scenario of scenarios) {
    const parsed = scenario.changes as unknown;
    if (Array.isArray(parsed)) scenarioChanges.set(scenario.id, parsed as ScenarioChange[]);
  }

  return {
    portfolio: {
      id: portfolio.id,
      name: portfolio.name,
      color: portfolio.color,
      icon: portfolio.icon,
      minimum: String(portfolio.minimum),
      createdAt: iso(portfolio.createdAt),
      archived: portfolio.archived,
      inTrash: portfolio.purgeAt !== null,
      envelopeTemplate: portfolio.envelopeTemplate ?? [],
      currencyRates: portfolio.currencyRates.map((rate) => ({
        currency: rate.currency,
        date: rate.date,
        micros: String(rate.micros),
      })),
      participants,
    },
    accounts: {
      banks: banks.map((bank) => ({
        id: bank.id,
        name: bank.name,
        normalized: bank.normalized,
        createdAt: iso(bank.createdAt),
      })),
      types: types.map((type) => ({
        id: type.id,
        base: type.base,
        name: type.name,
        icon: type.icon,
        color: type.color,
        rules: type.rules.map((rule) => ({
          since: rule.since,
          free: rule.free,
          savings: rule.savings,
          net: rule.net,
        })),
      })),
      accounts: accounts.map((account) => ({
        id: account.id,
        typeId: account.typeId,
        name: account.name,
        bankId: account.bankId,
        currency: account.currency,
        opening: account.opening,
        balance: String(account.balance),
        limit: String(account.limit),
        overdueIncome: account.overdueIncome,
        overdueExpense: account.overdueExpense,
        forbidNegative: account.forbidNegative,
        archivedOn: account.archivedOn,
        createdAt: iso(account.createdAt),
        icon: account.icon,
        color: account.color,
        productTerms: account.productTerms ?? null,
        credit: account.credit ?? null,
        creditRevision: account.creditRevision,
        statements: Array.isArray(account.statements) ? account.statements : [],
        fx: account.fx ?? null,
        rules: account.rules.map((rule) => ({
          since: rule.since,
          free: rule.free,
          savings: rule.savings,
          net: rule.net,
          creditMode: rule.creditMode,
        })),
      })),
      loanPlans: loanPlans.map((plan) => ({
        accountId: plan.accountId,
        sourceId: plan.sourceId,
        through: plan.through,
        revision: plan.revision,
        rows: plan.rows,
        terms: plan.terms,
        history: plan.history.map((row) => ({
          accountId: row.accountId,
          revision: row.revision,
          createdAt: iso(row.createdAt),
          sourceId: row.sourceId,
          rows: row.rows,
          terms: row.terms,
          reason: row.reason,
          amendment: row.amendment ?? null,
          refinancing: row.refinancing ?? null,
        })),
      })),
    },
    categories: {
      categories: categories.map((category) => ({
        id: category.id,
        name: category.name,
        normalized: category.normalized,
        archived: category.archived,
        createdAt: iso(category.createdAt),
        icon: category.icon,
        color: category.color,
      })),
      importProfiles: importProfiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        accountId: profile.accountId,
        settings: profile.settings,
      })),
      importRules: importRules.map((rule) => ({
        id: rule.id,
        position: rule.position,
        enabled: rule.enabled,
        kind: rule.kind,
        accountId: rule.accountId,
        description: rule.description,
        normalized: rule.normalized,
        categoryId: rule.categoryId,
        tags: [...rule.tags],
        createdAt: iso(rule.createdAt),
        updatedAt: iso(rule.updatedAt),
      })),
    },
    budget: {
      envelopes: envelopes.map((envelope) => ({
        id: envelope.id,
        categoryId: envelope.categoryId,
        month: envelope.month,
        amount: String(envelope.amount),
        rollover: envelope.rollover,
        cap: envelope.cap === null ? null : String(envelope.cap),
        deadline: envelope.deadline,
        createdAt: iso(envelope.createdAt),
        updatedAt: iso(envelope.updatedAt),
      })),
      goals: goals.map((goal) => ({
        id: goal.id,
        name: goal.name,
        targetAmount: String(goal.targetAmount),
        targetDate: goal.targetDate,
        contributions: goal.contributions,
        createdAt: iso(goal.createdAt),
        updatedAt: iso(goal.updatedAt),
        accountIds: goal.accounts.map((item) => item.accountId),
      })),
      familyPledges: familyPledges.map((pledge) => ({
        id: pledge.id,
        month: pledge.month,
        userId: pledge.userId,
        promisedAmount: String(pledge.promisedAmount),
        dueDate: pledge.dueDate,
        createdAt: iso(pledge.createdAt),
        updatedAt: iso(pledge.updatedAt),
      })),
      familyLinks: [],
    },
    planning: {
      templates: templates.map((template) => ({ id: template.id, name: template.name, data: template.data })),
      scenarios: scenarios.map((scenario) => ({
        id: scenario.id,
        authorId: scenario.authorId,
        name: scenario.name,
        changes: scenario.changes,
        createdAt: iso(scenario.createdAt),
        updatedAt: iso(scenario.updatedAt),
      })),
      snapshots: snapshots.map((snapshot) => ({
        id: snapshot.id,
        authorId: snapshot.authorId,
        name: snapshot.name,
        asOf: snapshot.asOf,
        through: snapshot.through,
        plan: snapshot.plan,
        forecast: snapshot.forecast,
        createdAt: iso(snapshot.createdAt),
      })),
      subscriptionDecisions: subscriptionDecisions.map((decision) => ({
        fingerprint: decision.fingerprint,
        action: decision.action,
        createdBy: decision.createdBy,
        createdAt: iso(decision.createdAt),
      })),
    },
    series: {
      series: series.map((item) => ({
        id: item.id,
        authorId: item.authorId,
        schedule: item.schedule,
        versions: item.versions,
        pauses: item.pauses,
        issued: [...item.issued].sort(),
        through: item.through,
        revision: item.revision,
        createdAt: iso(item.createdAt),
      })),
    },
    seeds,
    scenarioChanges,
  };
}

function isUuid(value: string) {
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

function mapOperation(
  operation: Prisma.OperationGetPayload<{
    include: { splits: true; payments: true; changes: true };
  }>,
): DataArchiveOperation {
  return {
    id: operation.id,
    revision: operation.revision,
    initialPlan: operation.initialPlan ?? null,
    creditKey: operation.creditKey,
    creditTransfer: operation.creditTransfer,
    loanPenalty: operation.loanPenalty,
    seriesId: operation.seriesId,
    slot: operation.slot,
    scheduled: operation.scheduled,
    manualDate: operation.manualDate,
    provisional: operation.provisional,
    exception: operation.exception,
    suspended: operation.suspended,
    purgeAt: operation.purgeAt ? iso(operation.purgeAt) : null,
    trashId: operation.trashId,
    tags: [...operation.tags],
    authorId: operation.authorId,
    payerId: operation.payerId,
    kind: operation.kind,
    group: operation.group,
    transfer: operation.transfer,
    detached: operation.detached,
    cancelled: operation.cancelled,
    sourceId: operation.sourceId,
    goalId: operation.goalId,
    name: operation.name,
    comment: operation.comment,
    categoryId: operation.categoryId,
    accountId: operation.accountId,
    planned: operation.planned,
    due: operation.due,
    amount: String(operation.amount),
    closed: operation.closed,
    createdAt: iso(operation.createdAt),
    splits: operation.splits
      .map((split) => ({ categoryId: split.categoryId, amount: String(split.amount) }))
      .sort((a, b) => (a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0)),
    payments: operation.payments
      .map((payment) => ({
        id: payment.id,
        batch: payment.batch,
        accountId: payment.accountId,
        authorId: payment.authorId,
        date: payment.date,
        amount: String(payment.amount),
        createdAt: iso(payment.createdAt),
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    changes: operation.changes
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((change) => ({
        authorId: change.authorId,
        previous: change.previous,
        current: change.current,
        createdAt: iso(change.createdAt),
      })),
  };
}

export async function collectPortfolioOperations(tx: Tx, portfolioId: string): Promise<DataArchiveOperation[]> {
  const rows = await tx.operation.findMany({
    where: { portfolioId },
    include: {
      splits: true,
      payments: { orderBy: { id: 'asc' } },
      changes: { orderBy: { id: 'asc' } },
    },
  });
  return rows.sort((a, b) => operationOrder(a, b)).map(mapOperation);
}

export async function collectPortfolioStage(
  tx: Tx,
  portfolioId: string,
  sourceUserId: string,
): Promise<DataArchiveStagePortfolio> {
  const base = await collectPortfolioStatic(tx, portfolioId, sourceUserId);
  const operations = await collectPortfolioOperations(tx, portfolioId);
  return {
    portfolio: base.portfolio,
    accounts: base.accounts,
    categories: base.categories,
    budget: base.budget,
    planning: base.planning,
    series: base.series,
    operations,
  };
}

function sanitizeAuditEvent(
  event: {
    id: bigint;
    createdAt: Date;
    actorId: string | null;
    targetUserId: string | null;
    category: string;
    action: string;
    result: string;
    portfolioIds: string[];
    entityId: string | null;
    metadata: unknown;
  },
  sourceUserId: string,
  exportedPortfolioIds: Set<string>,
  exportedEntityIds: Set<string>,
): DataArchiveAudit {
  const kind = (id: string | null) =>
    id === null ? ('SYSTEM' as const) : id === sourceUserId ? ('SOURCE_USER' as const) : ('OTHER_USER' as const);
  return {
    eventId: String(event.id),
    createdAt: iso(event.createdAt),
    category: event.category,
    action: event.action,
    result: event.result as DataArchiveAudit['result'],
    portfolioIds: event.portfolioIds.filter((id) => exportedPortfolioIds.has(id)).sort(),
    entityId: event.entityId && exportedEntityIds.has(event.entityId) ? event.entityId : null,
    actorKind: kind(event.actorId),
    targetKind: kind(event.targetUserId),
    metadata: scrubAuditMetadata(event.metadata),
  };
}

async function exportAudit(
  tx: Tx,
  userId: string,
  exportedPortfolioIds: Set<string>,
  exportedEntityIds: Set<string>,
): Promise<DataArchiveAudit[]> {
  const events = await tx.auditEvent.findMany({
    where: { OR: [{ actorId: userId }, { targetUserId: userId }] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return events.map((event) =>
    sanitizeAuditEvent({ ...event, result: event.result }, userId, exportedPortfolioIds, exportedEntityIds),
  );
}

export type BuildExportOptions = {
  period: ExportPeriod;
  workRelative: string;
  destinationRelative: string;
  fileName: string;
  relatedByReason?: Record<string, number>;
};

export async function writeExportArchive(
  db: PrismaClient,
  userId: string,
  options: BuildExportOptions,
): Promise<ExportArchiveResult> {
  const config = archiveConfig();
  await ensureArchiveDir();
  const workPath = storagePath(options.workRelative);
  await mkdir(workPath, { recursive: true, mode: 0o700 });
  const createdAt = new Date().toISOString();
  const archiveId = randomUUID();

  try {
    const result = await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        const portfolios = await tx.portfolio.findMany({
          where: {
            OR: [{ ownerId: userId }, { members: { some: { userId } } }],
          },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        const accessibleIds = portfolios.map((item) => item.id);

        const statics = new Map<string, PortfolioStatic>();
        for (const portfolioId of accessibleIds) {
          statics.set(portfolioId, await collectPortfolioStatic(tx, portfolioId, userId));
        }

        const allMeta: OperationMeta[] = await tx.operation.findMany({
          where: { portfolioId: { in: accessibleIds } },
          select: {
            id: true,
            portfolioId: true,
            due: true,
            position: true,
            group: true,
            sourceId: true,
            trashId: true,
            creditKey: true,
            seriesId: true,
          },
        });
        const metaById = new Map(allMeta.map((item) => [item.id, item]));
        const metaByPortfolio = new Map<string, OperationMeta[]>();
        for (const item of allMeta) {
          const list = metaByPortfolio.get(item.portfolioId);
          if (list) list.push(item);
          else metaByPortfolio.set(item.portfolioId, [item]);
        }

        const payments = await tx.payment.findMany({
          where: { operation: { portfolioId: { in: accessibleIds } }, batch: { not: null } },
          select: { operationId: true, batch: true },
        });
        const batchesByOperation = new Map<string, Set<string>>();
        for (const payment of payments) {
          if (!payment.batch) continue;
          const set = batchesByOperation.get(payment.operationId) ?? new Set<string>();
          set.add(payment.batch);
          batchesByOperation.set(payment.operationId, set);
        }
        const familyLinks = await tx.familyContributionLink.findMany({
          where: { operation: { portfolioId: { in: accessibleIds } } },
          select: { operationId: true, pledgeId: true, beneficiaryId: true },
        });
        const pledgeByOperation = new Map<string, Set<string>>();
        const operationsByPledge = new Map<string, Set<string>>();
        for (const link of familyLinks) {
          const pledges = pledgeByOperation.get(link.operationId) ?? new Set<string>();
          pledges.add(link.pledgeId);
          pledgeByOperation.set(link.operationId, pledges);
          const operations = operationsByPledge.get(link.pledgeId) ?? new Set<string>();
          operations.add(link.operationId);
          operationsByPledge.set(link.pledgeId, operations);
        }

        const period = options.period;
        const baseSelected = allMeta.filter(
          (item) =>
            period.from === null || period.to === null || (item.due >= period.from && item.due <= period.to),
        );
        const selected = new Set(baseSelected.map((item) => item.id));

        const fxIds = new Set<string>();
        const fxGroups = new Set<string>();
        const loanGroups = new Set<string>();
        const creditPrefixes: string[] = [];
        const creditGroups = new Set<string>();
        for (const staticData of statics.values()) {
          for (const id of staticData.seeds.fxIds) fxIds.add(id);
          for (const group of staticData.seeds.fxGroups) fxGroups.add(group);
          for (const group of staticData.seeds.loanGroups) loanGroups.add(group);
          for (const prefix of staticData.seeds.creditPrefixes) creditPrefixes.push(prefix);
          for (const group of staticData.seeds.creditGroups) creditGroups.add(group);
        }

        const relatedByReason: Record<string, number> = {};
        const reasons = new Map<string, string>();
        const recordReason = (id: string, reason: string) => {
          if (reasons.has(id)) return;
          reasons.set(id, reason);
          relatedByReason[reason] = (relatedByReason[reason] ?? 0) + 1;
        };

        for (let changed = true; changed;) {
          changed = false;
          const selectedMeta = [...selected].map((id) => metaById.get(id)!).filter(Boolean);
          const selectedGroups = new Set<string>();
          const selectedSources = new Set<string>();
          const selectedTrash = new Set<string>();
          const selectedBatches = new Set<string>();
          const selectedPledges = new Set<string>();
          for (const meta of selectedMeta) {
            if (meta.group) selectedGroups.add(meta.group);
            if (meta.sourceId) selectedSources.add(meta.sourceId);
            if (meta.trashId) selectedTrash.add(meta.trashId);
            const batches = batchesByOperation.get(meta.id);
            if (batches) for (const batch of batches) selectedBatches.add(batch);
            const pledges = pledgeByOperation.get(meta.id);
            if (pledges) for (const pledge of pledges) selectedPledges.add(pledge);
          }
          for (const meta of allMeta) {
            if (selected.has(meta.id)) continue;
            let reason: string | null = null;
            if (meta.group && selectedGroups.has(meta.group)) reason = 'transfer';
            else if (meta.sourceId && selected.has(meta.sourceId)) reason = 'refund';
            else if (selectedSources.has(meta.id)) reason = 'refund';
            else if (meta.trashId && selectedTrash.has(meta.trashId)) reason = 'trash';
            else if (meta.group && fxGroups.has(meta.group)) reason = 'fx';
            else if (fxIds.has(meta.id)) reason = 'fx';
            else if (meta.group && loanGroups.has(meta.group)) reason = 'loan';
            else if (meta.group && creditGroups.has(meta.group)) reason = 'credit';
            else if (meta.creditKey && creditPrefixes.some((prefix) => meta.creditKey!.startsWith(prefix)))
              reason = 'credit';
            else {
              const batches = batchesByOperation.get(meta.id);
              if (batches && [...batches].some((batch) => selectedBatches.has(batch))) reason = 'batch';
              else {
                const pledges = pledgeByOperation.get(meta.id);
                if (pledges && [...pledges].some((pledge) => selectedPledges.has(pledge))) reason = 'family';
                else {
                  for (const pledge of selectedPledges) {
                    if (operationsByPledge.get(pledge)?.has(meta.id)) {
                      reason = 'family';
                      break;
                    }
                  }
                }
              }
            }
            if (reason) {
              selected.add(meta.id);
              recordReason(meta.id, reason);
              changed = true;
            }
          }
        }

        const selectedByPortfolio = new Map<string, OperationMeta[]>();
        for (const meta of allMeta) {
          if (!selected.has(meta.id)) continue;
          const list = selectedByPortfolio.get(meta.portfolioId);
          if (list) list.push(meta);
          else selectedByPortfolio.set(meta.portfolioId, [meta]);
        }
        for (const list of selectedByPortfolio.values()) list.sort(operationOrder);

        const operationsRows = await tx.operation.findMany({
          where: { id: { in: [...selected] } },
          include: {
            splits: true,
            payments: { orderBy: { id: 'asc' } },
            changes: { orderBy: { id: 'asc' } },
          },
        });
        const operationsById = new Map(operationsRows.map((row) => [row.id, mapOperation(row)]));

        const auditPortfolioSet = new Set(accessibleIds);
        const entityIds = new Set<string>();
        for (const id of accessibleIds) entityIds.add(id);
        for (const staticData of statics.values()) {
          for (const type of staticData.accounts.types) entityIds.add(type.id);
          for (const bank of staticData.accounts.banks) entityIds.add(bank.id);
          for (const account of staticData.accounts.accounts) entityIds.add(account.id);
          for (const category of staticData.categories.categories) entityIds.add(category.id);
          for (const goal of staticData.budget.goals) entityIds.add(goal.id);
          for (const pledge of staticData.budget.familyPledges) entityIds.add(pledge.id);
          for (const template of staticData.planning.templates) entityIds.add(template.id);
          for (const scenario of staticData.planning.scenarios) entityIds.add(scenario.id);
          for (const snapshot of staticData.planning.snapshots) entityIds.add(snapshot.id);
          for (const seriesItem of staticData.series.series) entityIds.add(seriesItem.id);
        }
        for (const id of selected) entityIds.add(id);
        const audit = await exportAudit(tx, userId, auditPortfolioSet, entityIds);
        const profile = await profileFile(tx, user, accessibleIds);

        const files: DataArchiveManifest['files'] = [];
        const fileEntries: ZipEntrySource[] = [];
        const addPayload = async (relative: string, content: Buffer | string) => {
          const path = join(workPath, relative);
          await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
          const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
          await writeFile(path, buffer, { mode: 0o600 });
          files.push({ path: relative, size: buffer.length, sha256: sha256Hex(buffer) });
          fileEntries.push({ name: relative, path });
        };

        const entityCounts: Record<string, number> = {};
        const bump = (key: string, count: number) => {
          if (count) entityCounts[key] = count;
        };
        const omittedEntityCounts: Record<string, number> = {};
        const importAdvisories: string[] = [];
        let operationTotal = 0;
        let paymentTotal = 0;
        let relatedTotal = 0;

        await addPayload('profile.json', JSON.stringify(profile, null, 2));

        for (const portfolioId of accessibleIds) {
          const staticData = statics.get(portfolioId)!;
          const ops = (selectedByPortfolio.get(portfolioId) ?? [])
            .map((meta) => operationsById.get(meta.id))
            .filter((item): item is DataArchiveOperation => item !== undefined);
          const opIds = new Set(ops.map((item) => item.id));
          const validScenarios = staticData.planning.scenarios.filter((scenario) => {
            const changes = staticData.scenarioChanges.get(scenario.id) ?? [];
            if (!Array.isArray(changes)) return false;
            const valid = changes.every((change) => {
              const typed = change as { type?: string; operationId?: string };
              if (typed.type === 'EDIT' || typed.type === 'CANCEL') {
                return typeof typed.operationId === 'string' && opIds.has(typed.operationId);
              }
              return true;
            });
            return valid;
          });
          if (validScenarios.length !== staticData.planning.scenarios.length) {
            omittedEntityCounts.scenarios =
              (omittedEntityCounts.scenarios ?? 0) + staticData.planning.scenarios.length - validScenarios.length;
          }
          const pledgeIds = new Set(staticData.budget.familyPledges.map((pledge) => pledge.id));
          const linkRows = await tx.familyContributionLink.findMany({
            where: { operationId: { in: [...opIds] } },
            orderBy: { id: 'asc' },
          });
          const mappedLinks = linkRows
            .filter((link) => pledgeIds.has(link.pledgeId))
            .map((link) => ({
              id: link.id,
              pledgeId: link.pledgeId,
              operationId: link.operationId,
              beneficiaryId: link.beneficiaryId,
              createdAt: iso(link.createdAt),
            }));
          const prefix = `portfolios/${portfolioId}/`;
          await addPayload(prefix + 'portfolio.json', JSON.stringify({ portfolio: staticData.portfolio }, null, 2));
          await addPayload(prefix + 'accounts.json', JSON.stringify(staticData.accounts, null, 2));
          await addPayload(prefix + 'categories.json', JSON.stringify(staticData.categories, null, 2));
          await addPayload(
            prefix + 'budget.json',
            JSON.stringify({ ...staticData.budget, familyLinks: mappedLinks }, null, 2),
          );
          await addPayload(
            prefix + 'planning.json',
            JSON.stringify({ ...staticData.planning, scenarios: validScenarios }, null, 2),
          );
          await addPayload(prefix + 'series.json', JSON.stringify(staticData.series, null, 2));
          const jsonl = ops.map((item) => JSON.stringify(item)).join('\n') + (ops.length ? '\n' : '');
          await addPayload(prefix + 'operations.jsonl', jsonl);

          const portfolioRecordCount =
            ops.length +
            staticData.accounts.accounts.length +
            staticData.accounts.banks.length +
            staticData.accounts.types.length +
            staticData.categories.categories.length +
            staticData.categories.importRules.length +
            staticData.categories.importProfiles.length +
            staticData.budget.envelopes.length +
            staticData.budget.goals.length +
            staticData.budget.familyPledges.length +
            staticData.planning.templates.length +
            staticData.planning.scenarios.length +
            staticData.planning.snapshots.length +
            staticData.series.series.length;
          if (portfolioRecordCount > config.maxRecordsPerPortfolio)
            importAdvisories.push(`LIMIT_EXCEEDED:${portfolioId}`);
          operationTotal += ops.length;
          paymentTotal += ops.reduce((total, item) => total + item.payments.length, 0);
          relatedTotal += ops.filter((item) => reasons.has(item.id)).length;
          bump('portfolios', 1);
          bump('accounts', staticData.accounts.accounts.length);
          bump('accountTypes', staticData.accounts.types.length);
          bump('banks', staticData.accounts.banks.length);
          bump('categories', staticData.categories.categories.length);
          bump('operations', ops.length);
          bump(
            'payments',
            ops.reduce((total, item) => total + item.payments.length, 0),
          );
          bump('series', staticData.series.series.length);
          bump('templates', staticData.planning.templates.length);
          bump('scenarios', validScenarios.length);
          bump('snapshots', staticData.planning.snapshots.length);
          bump('envelopes', staticData.budget.envelopes.length);
          bump('goals', staticData.budget.goals.length);
          bump('familyPledges', staticData.budget.familyPledges.length);
          bump('loans', staticData.accounts.loanPlans.length);
        }
        await addPayload(
          'audit.jsonl',
          audit.map((item) => JSON.stringify(item)).join('\n') + (audit.length ? '\n' : ''),
        );
        bump('auditEvents', audit.length);
        bump('relatedOperations', relatedTotal);

        const manifest: DataArchiveManifest = {
          format: 'mintyflow-data-archive',
          formatVersion: 1,
          archiveId,
          createdAt,
          sourceUserId: user.id,
          sourceTimezone: user.timezone,
          applicationVersion,
          databaseSchemaVersion,
          operationPeriod: { from: period.from, to: period.to },
          partialOperations: period.from !== null && period.to !== null,
          relatedOperationCounts: { ...relatedByReason },
          omittedEntityCounts,
          importAdvisories: [...new Set(importAdvisories)].sort(),
          entityCounts: { ...entityCounts, operations: operationTotal, payments: paymentTotal },
          files,
        };
        const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
        await writeFile(join(workPath, 'manifest.json'), manifestBuffer, { mode: 0o600 });
        const checksumEntries = [
          { path: 'manifest.json', sha256: sha256Hex(manifestBuffer) },
          ...files.map((file) => ({ path: file.path, sha256: file.sha256 })),
        ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        const checksums = Buffer.from(
          checksumEntries.map((item) => `${item.sha256}  ${item.path}`).join('\n') + '\n',
          'utf8',
        );
        await writeFile(join(workPath, 'checksums.sha256'), checksums, { mode: 0o600 });
        const entries: ZipEntrySource[] = [
          { name: 'manifest.json', path: join(workPath, 'manifest.json') },
          ...fileEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
          { name: 'checksums.sha256', path: join(workPath, 'checksums.sha256') },
        ];
        const destination = storagePath(options.destinationRelative);
        await writeZipFromFiles(destination, entries);
        const zipData = await readFile(destination);
        return {
          relativePath: options.destinationRelative,
          fileName: options.fileName,
          fileSize: zipData.length,
          sha256: sha256Hex(zipData),
          createdAt,
          manifest,
          entityCounts: manifest.entityCounts,
          portfolioIds: accessibleIds,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: config.exportLimitMs,
        maxWait: 10_000,
      },
    );
    return {
      relativePath: result.relativePath,
      fileName: result.fileName,
      fileSize: result.fileSize,
      sha256: result.sha256,
      createdAt: result.createdAt,
      manifest: result.manifest,
      entityCounts: result.entityCounts,
      portfolioIds: result.portfolioIds,
    };
  } catch (error) {
    await removeArchivePath(options.destinationRelative);
    throw error;
  } finally {
    await rm(workPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function profileContentHash(profile: DataArchiveProfileFile): string {
  const { sourceUserId, email, ...content } = profile;
  void sourceUserId;
  void email;
  return canonicalHash(content);
}

export async function currentProfileFile(db: PrismaClient, userId: string): Promise<DataArchiveProfileFile> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const accessible = await db.portfolio.findMany({
    where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
    select: { id: true },
  });
  return profileFile(
    db,
    user,
    accessible.map((item) => item.id),
  );
}
