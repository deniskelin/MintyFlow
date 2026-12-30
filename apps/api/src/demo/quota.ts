import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

export type DemoConfig = {
  enabled: boolean;
  debug: boolean;
  ttlMs: number;
  cleanupIntervalMs: number;
  maxActive: number;
  startLimit: number;
  startWindowMs: number;
  maxPortfolios: number;
  maxAccounts: number;
  maxOperations: number;
  maxCategories: number;
  maxGoals: number;
  maxEnvelopes: number;
  maxScenarios: number;
  maxSeries: number;
  maxSnapshots: number;
  maxTemplates: number;
  maxImportProfiles: number;
  maxImportRules: number;
  maxPledges: number;
  maxLinks: number;
  maxNotifications: number;
  maxSyncCommands: number;
  maxLoanRevisions: number;
  maxStoredBytes: number;
  maxTotalStoredBytes: number;
};

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name] ?? '');
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function demoConfig(): DemoConfig {
  return {
    enabled: process.env.MINTYFLOW_DEMO_ENABLED !== 'false',
    debug: process.env.MINTYFLOW_DEMO_DEBUG === 'true' || process.env.MINTYFLOW_DEMO_DEBUG === '1',
    ttlMs: numberEnv('MINTYFLOW_DEMO_TTL_MS', 24 * 60 * 60 * 1000),
    cleanupIntervalMs: numberEnv('MINTYFLOW_DEMO_CLEANUP_INTERVAL_MS', 60000),
    maxActive: numberEnv('MINTYFLOW_DEMO_MAX_ACTIVE', 100),
    startLimit: numberEnv('MINTYFLOW_DEMO_START_LIMIT', 10),
    startWindowMs: numberEnv('MINTYFLOW_DEMO_START_WINDOW_MS', 600000),
    maxPortfolios: numberEnv('MINTYFLOW_DEMO_MAX_PORTFOLIOS', 5),
    maxAccounts: numberEnv('MINTYFLOW_DEMO_MAX_ACCOUNTS', 30),
    maxOperations: numberEnv('MINTYFLOW_DEMO_MAX_OPERATIONS', 5000),
    maxCategories: numberEnv('MINTYFLOW_DEMO_MAX_CATEGORIES', 100),
    maxGoals: numberEnv('MINTYFLOW_DEMO_MAX_GOALS', 50),
    maxEnvelopes: numberEnv('MINTYFLOW_DEMO_MAX_ENVELOPES', 100),
    maxScenarios: numberEnv('MINTYFLOW_DEMO_MAX_SCENARIOS', 50),
    maxSeries: numberEnv('MINTYFLOW_DEMO_MAX_SERIES', 100),
    maxSnapshots: numberEnv('MINTYFLOW_DEMO_MAX_SNAPSHOTS', 20),
    maxTemplates: numberEnv('MINTYFLOW_DEMO_MAX_TEMPLATES', 50),
    maxImportProfiles: numberEnv('MINTYFLOW_DEMO_MAX_IMPORT_PROFILES', 10),
    maxImportRules: numberEnv('MINTYFLOW_DEMO_MAX_IMPORT_RULES', 100),
    maxPledges: numberEnv('MINTYFLOW_DEMO_MAX_PLEDGES', 50),
    maxLinks: numberEnv('MINTYFLOW_DEMO_MAX_CONTRIBUTION_LINKS', 200),
    maxNotifications: numberEnv('MINTYFLOW_DEMO_MAX_NOTIFICATIONS', 200),
    maxSyncCommands: numberEnv('MINTYFLOW_DEMO_MAX_SYNC_COMMANDS', 2000),
    maxLoanRevisions: numberEnv('MINTYFLOW_DEMO_MAX_LOAN_REVISIONS', 50),
    maxStoredBytes: numberEnv('MINTYFLOW_DEMO_MAX_STORED_BYTES', 32 * 1024 * 1024),
    maxTotalStoredBytes: numberEnv('MINTYFLOW_DEMO_MAX_TOTAL_STORED_BYTES', 256 * 1024 * 1024),
  };
}

export const DEMO_LOCK_KEY = 741852963;

export async function lockDemoWrite(tx: Prisma.TransactionClient, userId: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)) return false;
  const user = await tx.user.findUnique({ where: { id: userId }, select: { kind: true } });
  if (user?.kind !== 'DEMO') return false;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
  await tx.$queryRaw`
    SELECT id FROM "DemoCabinet" WHERE "userId" = ${userId}::uuid FOR UPDATE
  `;
  return true;
}

export function demoLimitError(message = 'Достигнут лимит демо-кабинета.') {
  return new ConflictException({ code: 'demo_limit_reached', message });
}

function bytesSql(scoped: boolean) {
  const portfolio = scoped ? `p."ownerId" = $1::uuid` : `p."ownerId" IN (SELECT "userId" FROM "DemoCabinet")`;
  const user = (alias: string) =>
    scoped ? `${alias}."userId" = $1::uuid` : `${alias}."userId" IN (SELECT "userId" FROM "DemoCabinet")`;
  const accountPortfolio = `a_p."ownerId" ${scoped ? '= $1::uuid' : 'IN (SELECT "userId" FROM "DemoCabinet")'}`;
  const accountJoin = `JOIN "AccountType" at_ ON at_.id = a."typeId" JOIN "Portfolio" a_p ON a_p.id = at_."portfolioId"`;
  return `
    SELECT COALESCE(SUM(sz), 0)::bigint AS bytes FROM (
      SELECT pg_column_size(p.*) AS sz FROM "Portfolio" p WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(a.*) FROM "Account" a ${accountJoin} WHERE ${accountPortfolio}
      UNION ALL SELECT pg_column_size(c.*) FROM "Category" c JOIN "Portfolio" p ON p.id = c."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(o.*) FROM "Operation" o JOIN "Portfolio" p ON p.id = o."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(pay.*) FROM "Payment" pay JOIN "Operation" o ON o.id = pay."operationId" JOIN "Portfolio" p ON p.id = o."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(ch.*) FROM "OperationChange" ch JOIN "Operation" o ON o.id = ch."operationId" JOIN "Portfolio" p ON p.id = o."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(g.*) FROM "PlanGoal" g JOIN "Portfolio" p ON p.id = g."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(e.*) FROM "BudgetEnvelope" e JOIN "Portfolio" p ON p.id = e."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(s.*) FROM "PlanScenario" s JOIN "Portfolio" p ON p.id = s."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(r.*) FROM "RecurringSeries" r JOIN "Portfolio" p ON p.id = r."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(ps.*) FROM "PlanSnapshot" ps JOIN "Portfolio" p ON p.id = ps."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(t.*) FROM "OperationTemplate" t JOIN "Portfolio" p ON p.id = t."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(ip.*) FROM "ImportProfile" ip JOIN "Portfolio" p ON p.id = ip."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(ir.*) FROM "ImportRule" ir JOIN "Portfolio" p ON p.id = ir."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(fp.*) FROM "FamilyPledge" fp JOIN "Portfolio" p ON p.id = fp."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(fl.*) FROM "FamilyContributionLink" fl JOIN "FamilyPledge" fp ON fp.id = fl."pledgeId" JOIN "Portfolio" p ON p.id = fp."portfolioId" WHERE ${portfolio}
      UNION ALL SELECT pg_column_size(lr.*) FROM "LoanRevision" lr JOIN "Account" a ON a.id = lr."accountId" ${accountJoin} WHERE ${accountPortfolio}
      UNION ALL SELECT pg_column_size(n.*) FROM "Notification" n WHERE ${user('n')}
      UNION ALL SELECT pg_column_size(ne.*) FROM "NotificationEvent" ne JOIN "Notification" n ON n.id = ne."notificationId" WHERE ${user('n')}
      UNION ALL SELECT pg_column_size(ns.*) FROM "NotificationSnapshot" ns WHERE ${user('ns')}
      UNION ALL SELECT pg_column_size(nc.*) FROM "NotificationCommand" nc WHERE ${user('nc')}
      UNION ALL SELECT pg_column_size(sc.*) FROM "SyncCommand" sc WHERE ${user('sc')}
    ) sizes
  `;
}

export async function demoStoredBytes(tx: Prisma.TransactionClient, userId: string | null) {
  const rows = userId
    ? await tx.$queryRawUnsafe<{ bytes: bigint }[]>(bytesSql(true), userId)
    : await tx.$queryRawUnsafe<{ bytes: bigint }[]>(bytesSql(false));
  return Number(rows[0]?.bytes ?? 0n);
}

export async function assertDemoQuota(tx: Prisma.TransactionClient, userId: string) {
  const cfg = demoConfig();
  const user = await tx.user.findUnique({ where: { id: userId }, select: { kind: true } });
  if (user?.kind !== 'DEMO') return;
  const portfolios = await tx.portfolio.findMany({ where: { ownerId: userId }, select: { id: true } });
  if (portfolios.length > cfg.maxPortfolios) throw demoLimitError();
  const ids = portfolios.map((p) => p.id);
  const count = (
    model:
      | 'account'
      | 'category'
      | 'operation'
      | 'planGoal'
      | 'budgetEnvelope'
      | 'planScenario'
      | 'recurringSeries'
      | 'planSnapshot'
      | 'operationTemplate'
      | 'importProfile'
      | 'importRule'
      | 'familyPledge',
  ) =>
    model === 'account'
      ? tx.account.count({ where: { type: { portfolioId: { in: ids } } } })
      : model === 'planGoal'
        ? tx.planGoal.count({ where: { portfolioId: { in: ids } } })
        : model === 'budgetEnvelope'
          ? tx.budgetEnvelope.count({ where: { portfolioId: { in: ids } } })
          : model === 'planScenario'
            ? tx.planScenario.count({ where: { portfolioId: { in: ids } } })
            : model === 'recurringSeries'
              ? tx.recurringSeries.count({ where: { portfolioId: { in: ids } } })
              : model === 'planSnapshot'
                ? tx.planSnapshot.count({ where: { portfolioId: { in: ids } } })
                : model === 'operationTemplate'
                  ? tx.operationTemplate.count({ where: { portfolioId: { in: ids } } })
                  : model === 'importProfile'
                    ? tx.importProfile.count({ where: { portfolioId: { in: ids } } })
                    : model === 'importRule'
                      ? tx.importRule.count({ where: { portfolioId: { in: ids } } })
                      : model === 'familyPledge'
                        ? tx.familyPledge.count({ where: { portfolioId: { in: ids } } })
                        : model === 'category'
                          ? tx.category.count({ where: { portfolioId: { in: ids } } })
                          : tx.operation.count({ where: { portfolioId: { in: ids } } });
  const [
    accounts,
    categories,
    operations,
    goals,
    envelopes,
    scenarios,
    series,
    snapshots,
    templates,
    profiles,
    rules,
    pledges,
  ] = await Promise.all([
    count('account'),
    count('category'),
    count('operation'),
    count('planGoal'),
    count('budgetEnvelope'),
    count('planScenario'),
    count('recurringSeries'),
    count('planSnapshot'),
    count('operationTemplate'),
    count('importProfile'),
    count('importRule'),
    count('familyPledge'),
  ]);
  if (accounts > cfg.maxAccounts * Math.max(1, portfolios.length)) throw demoLimitError();
  if (categories > cfg.maxCategories * Math.max(1, portfolios.length)) throw demoLimitError();
  if (operations > cfg.maxOperations * Math.max(1, portfolios.length)) throw demoLimitError();
  if (goals > cfg.maxGoals * Math.max(1, portfolios.length)) throw demoLimitError();
  if (envelopes > cfg.maxEnvelopes * Math.max(1, portfolios.length)) throw demoLimitError();
  if (scenarios > cfg.maxScenarios * Math.max(1, portfolios.length)) throw demoLimitError();
  if (series > cfg.maxSeries * Math.max(1, portfolios.length)) throw demoLimitError();
  if (snapshots > cfg.maxSnapshots * Math.max(1, portfolios.length)) throw demoLimitError();
  if (templates > cfg.maxTemplates * Math.max(1, portfolios.length)) throw demoLimitError();
  if (profiles > cfg.maxImportProfiles * Math.max(1, portfolios.length)) throw demoLimitError();
  if (rules > cfg.maxImportRules * Math.max(1, portfolios.length)) throw demoLimitError();
  if (pledges > cfg.maxPledges * Math.max(1, portfolios.length)) throw demoLimitError();
  const links = await tx.familyContributionLink.count({ where: { pledge: { portfolioId: { in: ids } } } });
  if (links > cfg.maxLinks * Math.max(1, portfolios.length)) throw demoLimitError();
  const [notifications, commands] = await Promise.all([
    tx.notification.count({ where: { userId } }),
    tx.syncCommand.count({ where: { userId } }),
  ]);
  if (notifications > cfg.maxNotifications) throw demoLimitError();
  if (commands > cfg.maxSyncCommands) throw demoLimitError();
  const revisions = await tx.loanRevision.count({
    where: { plan: { account: { type: { portfolioId: { in: ids } } } } },
  });
  if (revisions > cfg.maxLoanRevisions * Math.max(1, portfolios.length)) throw demoLimitError();
  const bytes = await demoStoredBytes(tx, userId);
  if (bytes > cfg.maxStoredBytes) throw demoLimitError();
  const total = await demoStoredBytes(tx, null);
  if (total > cfg.maxTotalStoredBytes) throw demoLimitError();
}
