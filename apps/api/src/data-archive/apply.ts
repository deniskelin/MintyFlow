import { syncTelegram } from '../telegram-preferences.js';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import type {
  DataArchiveDecisions,
  DataArchiveOperation,
  DataArchiveProfileFile,
  DataArchiveStagePortfolio,
} from '@mintyflow/contracts';
import { canonicalHash } from './canonical.js';
import { collectPortfolioStage } from './exports.js';
import { entityRecords } from './imports.js';
import { lock } from '../portfolio-access.js';

type Tx = Prisma.TransactionClient;

export class ImportApplyError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: unknown,
  ) {
    super(code);
    this.name = 'ImportApplyError';
  }
}

export type ApplyPortfolioSummary = {
  created: number;
  unchanged: number;
  replaced: number;
  skipped: number;
};

export type ApplyPortfolioContext = {
  userId: string;
  jobId: string;
  archive: DataArchiveStagePortfolio;
  decisions: DataArchiveDecisions;
  expectedHash: string | null;
  declaredPolicy: 'KEEP' | 'REPLACE';
};

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function nullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined ? Prisma.DbNull : json(value);
}

function date(value: string) {
  const result = new Date(value);
  if (!Number.isFinite(result.getTime())) throw new ImportApplyError('BAD_DATE', value);
  return result;
}

function addDays(dateValue: Date, days: number) {
  return new Date(dateValue.getTime() + days * 86400000);
}

function policyFor(
  decisions: DataArchiveDecisions,
  portfolioId: string,
  entity: string,
  id: string,
): 'KEEP' | 'REPLACE' {
  const override = decisions.records.find(
    (record) => record.portfolioId === portfolioId && record.entity === entity && record.id === id,
  );
  if (override) return override.policy;
  const portfolio = decisions.portfolios[portfolioId];
  if (portfolio === 'KEEP' || portfolio === 'REPLACE') return portfolio;
  return decisions.defaultPolicy;
}

export function archivePolicyFor(decisions: DataArchiveDecisions, portfolioId: string) {
  const portfolio = decisions.portfolios[portfolioId];
  if (portfolio === 'EXCLUDE') return 'EXCLUDE' as const;
  if (portfolio === 'KEEP' || portfolio === 'REPLACE') return portfolio;
  return decisions.defaultPolicy;
}

type Decision = 'create' | 'unchanged' | 'replace' | 'skip';

export function planDecisions(
  archive: DataArchiveStagePortfolio,
  current: DataArchiveStagePortfolio | null,
  decisions: DataArchiveDecisions,
  portfolioId: string,
) {
  const archiveMaps = entityRecords(archive);
  const currentMaps = current ? entityRecords(current) : null;
  const result = new Map<string, Map<string, Decision>>();
  for (const [entity, records] of Object.entries(archiveMaps)) {
    const map = new Map<string, Decision>();
    for (const [id, record] of Object.entries(records)) {
      const existing = currentMaps?.[entity]?.[id];
      if (existing === undefined) {
        map.set(id, 'create');
        continue;
      }
      if (canonicalHash(record) === canonicalHash(existing)) {
        map.set(id, 'unchanged');
        continue;
      }
      map.set(id, policyFor(decisions, portfolioId, entity, id) === 'REPLACE' ? 'replace' : 'skip');
    }
    result.set(entity, map);
  }
  return result;
}

function sumDecisions(plan: Map<string, Map<string, Decision>>): ApplyPortfolioSummary {
  const summary: ApplyPortfolioSummary = { created: 0, unchanged: 0, replaced: 0, skipped: 0 };
  for (const map of plan.values()) {
    for (const decision of map.values()) {
      if (decision === 'create') summary.created++;
      else if (decision === 'unchanged') summary.unchanged++;
      else if (decision === 'replace') summary.replaced++;
      else summary.skipped++;
    }
  }
  return summary;
}

function decisionOf(plan: Map<string, Map<string, Decision>>, entity: string, id: string): Decision {
  const map = plan.get(entity);
  if (!map) throw new ImportApplyError('INTERNAL_DECISION', { entity, id });
  const decision = map.get(id);
  if (!decision) throw new ImportApplyError('INTERNAL_DECISION', { entity, id });
  return decision;
}

export async function applyPortfolioTx(tx: Tx, context: ApplyPortfolioContext): Promise<ApplyPortfolioSummary> {
  const { archive, decisions, userId } = context;
  const portfolioId = archive.portfolio.id;
  const now = new Date();
  const existingPortfolio = await lock(tx, portfolioId);
  // Ревизии операций из архива должны сохраняться, включая дочерние платежи,
  // разбивки и восстановление ссылок sourceId.
  await tx.$queryRaw`SELECT set_config('mintyflow.preserve_operation_revision', 'on', true)`;
  if (existingPortfolio && existingPortfolio.ownerId !== userId) throw new ImportApplyError('NOT_OWNER');
  if (!existingPortfolio && context.expectedHash !== null) throw new ImportApplyError('HASH_MISMATCH');
  const currentStage = existingPortfolio ? await collectPortfolioStage(tx, portfolioId, userId) : null;
  if (existingPortfolio) {
    if (!context.expectedHash || canonicalHash(currentStage) !== context.expectedHash)
      throw new ImportApplyError('HASH_MISMATCH');
  }
  const plan = planDecisions(archive, currentStage, decisions, portfolioId);
  const summary = sumDecisions(plan);
  const portfolioDecision = plan.get('portfolio')?.get(portfolioId) ?? (existingPortfolio ? 'unchanged' : 'create');

  // 1. Portfolio row and settings.
  const p = archive.portfolio;
  const archivePurge = p.inTrash ? addDays(now, 30) : null;
  if (!existingPortfolio) {
    await tx.portfolio.create({
      data: {
        id: p.id,
        ownerId: userId,
        name: p.name,
        color: p.color,
        icon: p.icon,
        minimum: BigInt(p.minimum),
        createdAt: date(p.createdAt),
        archived: p.archived,
        purgeAt: archivePurge,
        envelopeTemplate: json(p.envelopeTemplate),
      },
    });
  } else if (portfolioDecision === 'replace') {
    await tx.portfolio.update({
      where: { id: p.id },
      data: {
        name: p.name,
        color: p.color,
        icon: p.icon,
        minimum: BigInt(p.minimum),
        archived: p.archived,
        purgeAt: p.inTrash
          ? existingPortfolio.purgeAt && existingPortfolio.purgeAt > now
            ? existingPortfolio.purgeAt
            : archivePurge
          : null,
        envelopeTemplate: json(p.envelopeTemplate),
      },
    });
  }
  if (!existingPortfolio || portfolioDecision === 'replace') {
    await tx.currencyRate.deleteMany({ where: { portfolioId: p.id } });
    if (p.currencyRates.length) {
      await tx.currencyRate.createMany({
        data: p.currencyRates.map((rate) => ({
          portfolioId: p.id,
          currency: rate.currency,
          date: rate.date,
          micros: BigInt(rate.micros),
        })),
      });
    }
  }
  // Ensure the portfolio is marked touched for the write seam even for a new row.
  if (!existingPortfolio) await lock(tx, p.id);

  // 2. Banks.
  for (const bank of archive.accounts.banks) {
    const decision = decisionOf(plan, 'banks', bank.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      name: bank.name,
      normalized: bank.normalized,
      createdAt: date(bank.createdAt),
    };
    if (decision === 'create') {
      await tx.bank.create({ data: { id: bank.id, portfolioId: p.id, ...data } });
    } else {
      await tx.bank.update({ where: { id: bank.id }, data });
    }
  }

  // 3. Account types.
  for (const type of archive.accounts.types) {
    const decision = decisionOf(plan, 'types', type.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      base: type.base,
      name: type.name,
      icon: type.icon,
      color: type.color,
    };
    if (decision === 'create') {
      await tx.accountType.create({ data: { id: type.id, portfolioId: p.id, ...data } });
    } else {
      await tx.accountType.update({ where: { id: type.id }, data });
      await tx.typeRule.deleteMany({ where: { typeId: type.id } });
    }
    if (type.rules.length) {
      await tx.typeRule.createMany({
        data: type.rules.map((rule) => ({
          typeId: type.id,
          since: rule.since,
          free: rule.free,
          savings: rule.savings,
          net: rule.net,
        })),
      });
    }
  }

  // 4. Accounts.
  for (const account of archive.accounts.accounts) {
    const decision = decisionOf(plan, 'accounts', account.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      typeId: account.typeId,
      name: account.name,
      bankId: account.bankId ?? null,
      currency: account.currency,
      opening: account.opening,
      balance: BigInt(account.balance),
      limit: BigInt(account.limit),
      overdueIncome: account.overdueIncome,
      overdueExpense: account.overdueExpense,
      forbidNegative: account.forbidNegative,
      archivedOn: account.archivedOn,
      createdAt: date(account.createdAt),
      icon: account.icon,
      color: account.color,
      productTerms: nullableJson(account.productTerms),
      credit: nullableJson(account.credit),
      creditRevision: account.creditRevision,
      statements: json(account.statements),
      fx: nullableJson(account.fx),
    };
    if (decision === 'create') {
      await tx.account.create({ data: { id: account.id, ...data } });
    } else {
      await tx.account.update({ where: { id: account.id }, data });
      await tx.accountRule.deleteMany({ where: { accountId: account.id } });
    }
    if (account.rules.length) {
      await tx.accountRule.createMany({
        data: account.rules.map((rule) => ({
          accountId: account.id,
          since: rule.since,
          free: rule.free,
          savings: rule.savings,
          net: rule.net,
          creditMode: rule.creditMode,
        })),
      });
    }
  }

  // 5. Loan plans and revisions.
  for (const loan of archive.accounts.loanPlans) {
    const decision = decisionOf(plan, 'loanPlans', loan.accountId);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const currentLoan = currentStage?.accounts.loanPlans.find((item) => item.accountId === loan.accountId);
    const through = currentLoan && currentLoan.through > loan.through ? currentLoan.through : loan.through;
    const data = {
      sourceId: loan.sourceId,
      through,
      revision: loan.revision,
      rows: json(loan.rows),
      terms: json(loan.terms),
    };
    if (decision === 'create') {
      await tx.loanPlan.create({ data: { accountId: loan.accountId, ...data } });
    } else {
      await tx.loanPlan.update({ where: { accountId: loan.accountId }, data });
      await tx.loanRevision.deleteMany({ where: { accountId: loan.accountId } });
    }
    if (loan.history.length) {
      await tx.loanRevision.createMany({
        data: loan.history.map((revision) => ({
          accountId: loan.accountId,
          revision: revision.revision,
          createdAt: date(revision.createdAt),
          sourceId: revision.sourceId,
          rows: json(revision.rows),
          terms: json(revision.terms),
          reason: revision.reason,
          amendment: nullableJson(revision.amendment),
          refinancing: nullableJson(revision.refinancing),
        })),
      });
    }
  }

  // 5. Categories.
  for (const category of archive.categories.categories) {
    const decision = decisionOf(plan, 'categories', category.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      name: category.name,
      normalized: category.normalized,
      archived: category.archived,
      createdAt: date(category.createdAt),
      icon: category.icon,
      color: category.color,
    };
    if (decision === 'create') {
      await tx.category.create({ data: { id: category.id, portfolioId: p.id, ...data } });
    } else {
      await tx.category.update({ where: { id: category.id }, data });
    }
  }

  // 6. Import profiles and rules.
  for (const profile of archive.categories.importProfiles) {
    const decision = decisionOf(plan, 'importProfiles', profile.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = { name: profile.name, accountId: profile.accountId, settings: json(profile.settings) };
    if (decision === 'create') {
      await tx.importProfile.create({ data: { id: profile.id, portfolioId: p.id, ...data } });
    } else {
      await tx.importProfile.update({ where: { id: profile.id }, data });
    }
  }
  for (const rule of archive.categories.importRules) {
    const decision = decisionOf(plan, 'importRules', rule.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      position: rule.position,
      enabled: rule.enabled,
      kind: rule.kind,
      accountId: rule.accountId,
      description: rule.description,
      normalized: rule.normalized,
      categoryId: rule.categoryId,
      tags: rule.tags,
      createdAt: date(rule.createdAt),
      updatedAt: date(rule.updatedAt),
    };
    if (decision === 'create') {
      await tx.importRule.create({ data: { id: rule.id, portfolioId: p.id, ...data } });
    } else {
      await tx.importRule.update({ where: { id: rule.id }, data });
    }
  }

  // 7. Budget: envelopes, goals, family pledges.
  for (const envelope of archive.budget.envelopes) {
    const decision = decisionOf(plan, 'envelopes', envelope.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      categoryId: envelope.categoryId,
      month: envelope.month,
      amount: BigInt(envelope.amount),
      rollover: envelope.rollover,
      cap: envelope.cap === null ? null : BigInt(envelope.cap),
      deadline: envelope.deadline,
      createdAt: date(envelope.createdAt),
      updatedAt: date(envelope.updatedAt),
    };
    if (decision === 'create') {
      await tx.budgetEnvelope.create({ data: { id: envelope.id, portfolioId: p.id, ...data } });
    } else {
      await tx.budgetEnvelope.update({ where: { id: envelope.id }, data });
    }
  }
  for (const goal of archive.budget.goals) {
    const decision = decisionOf(plan, 'goals', goal.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      name: goal.name,
      targetAmount: BigInt(goal.targetAmount),
      targetDate: goal.targetDate,
      contributions: json(goal.contributions),
      createdAt: date(goal.createdAt),
      updatedAt: date(goal.updatedAt),
    };
    if (decision === 'create') {
      await tx.planGoal.create({ data: { id: goal.id, portfolioId: p.id, ...data } });
    } else {
      await tx.planGoal.update({ where: { id: goal.id }, data });
      await tx.planGoalAccount.deleteMany({ where: { goalId: goal.id } });
    }
    if (goal.accountIds.length) {
      await tx.planGoalAccount.createMany({
        data: goal.accountIds.map((accountId) => ({ goalId: goal.id, accountId })),
      });
    }
  }
  for (const pledge of archive.budget.familyPledges) {
    const decision = decisionOf(plan, 'familyPledges', pledge.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      month: pledge.month,
      userId: pledge.userId,
      promisedAmount: BigInt(pledge.promisedAmount),
      dueDate: pledge.dueDate,
      createdAt: date(pledge.createdAt),
      updatedAt: date(pledge.updatedAt),
    };
    if (decision === 'create') {
      await tx.familyPledge.create({ data: { id: pledge.id, portfolioId: p.id, ...data } });
    } else {
      await tx.familyPledge.update({ where: { id: pledge.id }, data });
    }
  }

  // 8. Planning.
  for (const template of archive.planning.templates) {
    const decision = decisionOf(plan, 'templates', template.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = { name: template.name, data: json(template.data) };
    if (decision === 'create') {
      await tx.operationTemplate.create({ data: { id: template.id, portfolioId: p.id, ...data } });
    } else {
      await tx.operationTemplate.update({ where: { id: template.id }, data });
    }
  }
  for (const scenario of archive.planning.scenarios) {
    const decision = decisionOf(plan, 'scenarios', scenario.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      authorId: scenario.authorId,
      name: scenario.name,
      changes: json(scenario.changes),
      createdAt: date(scenario.createdAt),
      updatedAt: date(scenario.updatedAt),
    };
    if (decision === 'create') {
      await tx.planScenario.create({ data: { id: scenario.id, portfolioId: p.id, ...data } });
    } else {
      await tx.planScenario.update({ where: { id: scenario.id }, data });
    }
  }
  for (const snapshot of archive.planning.snapshots) {
    const decision = decisionOf(plan, 'snapshots', snapshot.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      authorId: snapshot.authorId,
      name: snapshot.name,
      asOf: snapshot.asOf,
      through: snapshot.through,
      plan: json(snapshot.plan),
      forecast: json(snapshot.forecast),
      createdAt: date(snapshot.createdAt),
    };
    if (decision === 'create') {
      await tx.planSnapshot.create({ data: { id: snapshot.id, portfolioId: p.id, ...data } });
    } else {
      await tx.planSnapshot.update({ where: { id: snapshot.id }, data });
    }
  }
  for (const subscription of archive.planning.subscriptionDecisions) {
    const decision = decisionOf(plan, 'subscriptionDecisions', subscription.fingerprint);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const data = {
      action: subscription.action,
      createdBy: subscription.createdBy,
      createdAt: date(subscription.createdAt),
    };
    if (decision === 'create') {
      await tx.subscriptionDecision.create({
        data: { portfolioId: p.id, fingerprint: subscription.fingerprint, ...data },
      });
    } else {
      await tx.subscriptionDecision.update({
        where: { portfolioId_fingerprint: { portfolioId: p.id, fingerprint: subscription.fingerprint } },
        data,
      });
    }
  }

  // 9. Recurring series (issued/through are merged when replacing).
  for (const series of archive.series.series) {
    const decision = decisionOf(plan, 'series', series.id);
    if (decision === 'skip' || decision === 'unchanged') continue;
    const currentSeries = currentStage?.series.series.find((item) => item.id === series.id);
    const importedSlots = archive.operations
      .filter((operation) => operation.seriesId === series.id && operation.slot)
      .map((operation) => operation.slot!);
    const existingSlots = (currentStage?.operations ?? [])
      .filter((operation) => operation.seriesId === series.id && operation.slot)
      .map((operation) => operation.slot!);
    const issued = new Set<string>([...series.issued, ...importedSlots, ...existingSlots]);
    const through =
      currentSeries && currentSeries.through > series.through ? currentSeries.through : series.through;
    const data = {
      authorId: series.authorId,
      schedule: json(series.schedule),
      versions: json(series.versions),
      pauses: json(series.pauses),
      issued: [...issued].sort(),
      through,
      revision: series.revision,
      createdAt: date(series.createdAt),
    };
    if (decision === 'create') {
      await tx.recurringSeries.create({ data: { id: series.id, portfolioId: p.id, ...data } });
    } else {
      await tx.recurringSeries.update({ where: { id: series.id }, data });
    }
  }

  // 10. Operations and their children.
  const operationDecision = new Map<string, Decision>();
  for (const operation of archive.operations) {
    const decision = decisionOf(plan, 'operations', operation.id);
    operationDecision.set(operation.id, decision);
  }
  const newOperations = archive.operations.filter((operation) => operationDecision.get(operation.id) === 'create');
  const replacedOperations = archive.operations.filter(
    (operation) => operationDecision.get(operation.id) === 'replace',
  );
  await tx.operation
    .createMany({
      data: newOperations.map((operation) => operationCreateData(portfolioId, operation, now)),
      skipDuplicates: false,
    })
    .catch((error) => {
      throw mapPrismaError(error);
    });
  for (const operation of replacedOperations) {
    await tx.categorySplit.deleteMany({ where: { operationId: operation.id } });
    await tx.payment.deleteMany({ where: { operationId: operation.id } });
    await tx.operationChange.deleteMany({ where: { operationId: operation.id } });
    await tx.operation
      .update({
        where: { id: operation.id },
        data: operationUpdateData(operation, now),
      })
      .catch((error) => {
        throw mapPrismaError(error);
      });
  }
  for (const operation of [...newOperations, ...replacedOperations]) {
    if (operation.splits.length) {
      await tx.categorySplit.createMany({
        data: operation.splits.map((split) => ({
          operationId: operation.id,
          categoryId: split.categoryId,
          amount: BigInt(split.amount),
        })),
      });
    }
    if (operation.payments.length) {
      await tx.payment
        .createMany({
          data: operation.payments.map((payment) => ({
            id: payment.id,
            operationId: operation.id,
            batch: payment.batch,
            accountId: payment.accountId,
            authorId: payment.authorId,
            date: payment.date,
            amount: BigInt(payment.amount),
            createdAt: date(payment.createdAt),
          })),
        })
        .catch((error) => {
          throw mapPrismaError(error);
        });
    }
    if (operation.changes.length) {
      for (const change of operation.changes) {
        await tx.operationChange.create({
          data: {
            operationId: operation.id,
            authorId: change.authorId,
            previous: json(change.previous),
            current: json(change.current),
            createdAt: date(change.createdAt),
          },
        });
      }
    }
  }
  // Self-referencing refund links are set after all operations exist.
  for (const operation of [...newOperations, ...replacedOperations]) {
    if (operation.sourceId) {
      await tx.operation.update({ where: { id: operation.id }, data: { sourceId: operation.sourceId } });
    }
  }

  // Family contribution links.
  const linkDecisions = new Map<string, { status: 'create' | 'replace' | 'unchanged' | 'skip' }>();
  for (const link of archive.budget.familyLinks) {
    const existing = await tx.familyContributionLink.findUnique({ where: { id: link.id } });
    if (!existing) linkDecisions.set(link.id, { status: 'create' });
    else {
      const same =
        existing.pledgeId === link.pledgeId &&
        existing.operationId === link.operationId &&
        existing.beneficiaryId === link.beneficiaryId &&
        existing.createdAt.toISOString() === link.createdAt;
      if (same) linkDecisions.set(link.id, { status: 'unchanged' });
      else
        linkDecisions.set(link.id, {
          status: policyFor(decisions, portfolioId, 'familyLinks', link.id) === 'REPLACE' ? 'replace' : 'skip',
        });
    }
  }
  for (const link of archive.budget.familyLinks) {
    const status = linkDecisions.get(link.id)?.status;
    if (status === 'create') {
      await tx.familyContributionLink.create({
        data: {
          id: link.id,
          pledgeId: link.pledgeId,
          operationId: link.operationId,
          beneficiaryId: link.beneficiaryId,
          createdAt: date(link.createdAt),
        },
      });
    } else if (status === 'replace') {
      await tx.familyContributionLink.update({
        where: { id: link.id },
        data: {
          pledgeId: link.pledgeId,
          operationId: link.operationId,
          beneficiaryId: link.beneficiaryId,
          createdAt: date(link.createdAt),
        },
      });
    }
  }
  await tx.$queryRaw`SELECT set_config('mintyflow.preserve_operation_revision', 'off', true)`;

  return summary;
}

function mapPrismaError(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return new ImportApplyError('UNIQUE_COLLISION');
  }
  return error;
}

function operationCreateData(portfolioId: string, operation: DataArchiveOperation, now: Date) {
  return {
    id: operation.id,
    portfolioId,
    revision: operation.revision,
    initialPlan: nullableJson(operation.initialPlan),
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
    purgeAt: operation.purgeAt ? addDays(now, 30) : null,
    trashId: operation.trashId,
    tags: operation.tags,
    authorId: operation.authorId,
    payerId: operation.payerId,
    kind: operation.kind,
    group: operation.group,
    transfer: operation.transfer,
    detached: operation.detached,
    cancelled: operation.cancelled,
    sourceId: null as string | null,
    goalId: operation.goalId,
    name: operation.name,
    comment: operation.comment,
    categoryId: operation.categoryId,
    accountId: operation.accountId,
    planned: operation.planned,
    due: operation.due,
    amount: BigInt(operation.amount),
    closed: operation.closed,
    createdAt: date(operation.createdAt),
  };
}

function operationUpdateData(operation: DataArchiveOperation, now: Date) {
  const { id, portfolioId, ...rest } = operationCreateData('', operation, now);
  void id;
  void portfolioId;
  return rest;
}

export async function applyProfileTx(
  tx: Tx,
  userId: string,
  profile: DataArchiveProfileFile,
  allowedSelection: Set<string>,
): Promise<{ applied: true }> {
  const accessible = await tx.portfolio.findMany({
    where: {
      id: { in: [...allowedSelection] },
      OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      purgeAt: null,
      archived: false,
    },
    select: { id: true },
  });
  const accessibleIds = new Set(accessible.map((item) => item.id));
  const selection = profile.selection.filter((id) => accessibleIds.has(id));
  await tx.user.update({
    where: { id: userId },
    data: {
      timezone: profile.timezone,
      preferences: nullableJson(profile.preferences),
      intro: json(profile.intro),
      seenHints: profile.seenHints,
      onboarded: profile.onboarded,
      ...(profile.calendarVersion === undefined ? {} : { calendarVersion: profile.calendarVersion }),
      selection,
      preferencesRevision: { increment: 1 },
    },
  });
  if (profile.telegramSettings) {
    await tx.telegramSettings.upsert({
      where: { userId },
      create: {
        userId,
        enabled: profile.telegramSettings.enabled,
        quietStart: profile.telegramSettings.quietStart,
        quietEnd: profile.telegramSettings.quietEnd,
        events: json(profile.telegramSettings.events),
      },
      update: {
        enabled: profile.telegramSettings.enabled,
        quietStart: profile.telegramSettings.quietStart,
        quietEnd: profile.telegramSettings.quietEnd,
        events: json(profile.telegramSettings.events),
      },
    });
  } else {
    await tx.telegramSettings.deleteMany({ where: { userId } });
  }
  await tx.telegramPortfolioSettings.deleteMany({ where: { userId } });
  const keptPortfolios = profile.telegramPortfolios.filter((item) => accessibleIds.has(item.portfolioId));
  if (keptPortfolios.length) {
    await tx.telegramPortfolioSettings.createMany({
      data: keptPortfolios.map((item) => ({
        userId,
        portfolioId: item.portfolioId,
        enabled: item.enabled,
        events: json(item.events),
      })),
    });
  }
  await syncTelegram(tx, userId, 'restore');
  return { applied: true };
}

export async function currentProfileHashFor(db: PrismaClient | Tx, userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const accessible = await db.portfolio.findMany({
    where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
    select: { id: true },
  });
  const telegram = await db.telegramSettings.findUnique({ where: { userId } });
  const telegramPortfolios = await db.telegramPortfolioSettings.findMany({
    where: { userId, portfolioId: { in: accessible.map((item) => item.id) } },
    orderBy: { portfolioId: 'asc' },
  });
  const profile: DataArchiveProfileFile = {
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
  // Remove email/sourceUserId consistently with profileContentHash by reusing its canonical shape.
  const { sourceUserId, email, ...content } = profile;
  void sourceUserId;
  void email;
  return canonicalHash(content);
}
