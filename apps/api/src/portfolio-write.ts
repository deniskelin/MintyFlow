import { auditSecurity } from './security-notifications.js';
import { isDemoContext } from './audit.js';
import { assertDemoQuota, lockDemoWrite } from './demo/quota.js';
import { notifyParticipants } from './participant-notifications.js';
import type { Database } from './database.js';
import type { Prisma } from './generated/prisma/client.js';
import { touchedPortfolios } from './portfolio-access.js';
import {
  normalizePortfolioAudit,
  type PortfolioAuditEvent,
  type PortfolioAuditDeclaration,
} from './portfolio-audit.js';
import { actualizePlan } from './plan.js';
import {
  beginSyncCommand,
  cachedSyncCommand,
  completeSyncCommand,
  type SyncCommandContext,
} from './sync-command.js';

type Tx = Prisma.TransactionClient;

// Откат транзакции с возвратом значения: используется предпросмотром изменений.
export class PortfolioRollback<T = unknown> extends Error {
  constructor(readonly result: T) {
    super('portfolio-rollback');
    this.name = 'PortfolioRollback';
  }
}

export type PortfolioWriteScope = PortfolioAuditDeclaration & {
  setFinalize(finalize: (tx: Tx, result: unknown) => unknown): void;
};

export type PortfolioWriteParams<T> = {
  db: Database;
  actorId: string;
  command?: SyncCommandContext;
  preview?: boolean;
  timeoutMs?: number;
  mutate: (tx: Tx, write: PortfolioWriteScope) => Promise<T>;
};

function auditInput(actorId: string, portfolioIds: string[], event: PortfolioAuditEvent) {
  const clean = normalizePortfolioAudit(event);
  return {
    actorId,
    category: clean.category,
    action: clean.action,
    portfolioIds,
    entityId: clean.entityId ?? null,
    ...(clean.metadata === undefined ? {} : { metadata: clean.metadata }),
    ...(clean.targetUserId === undefined ? {} : { targetUserId: clean.targetUserId }),
    ...(clean.deviceId === undefined ? {} : { deviceId: clean.deviceId }),
  };
}

// Единый шов записи портфеля: транзакция, идемпотентность, актуализация плана,
// журнал действий, откат предпросмотра и кэширование результата команды.
export async function writePortfolio<T>({
  db,
  actorId,
  command,
  preview,
  timeoutMs = 20000,
  mutate,
}: PortfolioWriteParams<T>): Promise<T> {
  const pendingCommand = preview ? undefined : command;
  let rollback: { result: T } | undefined;
  let finalize: ((tx: Tx, result: unknown) => unknown) | undefined;
  try {
    return await db.$transaction(
      async (tx) => {
        const demo = await lockDemoWrite(tx, actorId);
        if (pendingCommand) {
          const existing = await beginSyncCommand(tx, pendingCommand);
          if (existing.cached) return existing.value as T;
        }
        try {
          let declaration: { kind: 'audit'; event: PortfolioAuditEvent } | { kind: 'none' } | undefined;
          const write: PortfolioWriteScope = {
            declareAudit: (event) => {
              if (declaration) throw new Error('Событие журнала для записи уже объявлено.');
              declaration = { kind: 'audit', event };
            },
            declareNoAudit: () => {
              if (declaration) throw new Error('Событие журнала для записи уже объявлено.');
              declaration = { kind: 'none' };
            },
            setFinalize: (next) => {
              if (finalize) throw new Error('Finalize для записи уже объявлен.');
              finalize = next;
            },
          };
          const result = await mutate(tx, write);
          if (preview) throw new PortfolioRollback(result);
          if (!declaration) throw new Error('Запись портфеля не объявила событие журнала или отказ от него.');
          const portfolioIds = touchedPortfolios(tx);
          for (const id of portfolioIds) {
            await actualizePlan(tx, id);
            // Удалённый портфель уже не требует пересчёта. Повторы команды сюда не попадают.
            await tx.$executeRaw`
              INSERT INTO "NotificationJob" ("portfolioId")
              SELECT id FROM "Portfolio" WHERE id = ${id}::uuid
              ON CONFLICT ("portfolioId") DO UPDATE SET
                "sourceVersion" = "NotificationJob"."sourceVersion" + 1,
                pending = true, "queuedAt" = CURRENT_TIMESTAMP
            `;
          }
          const finalized = (finalize ? await finalize(tx, result) : result) as T;
          if (declaration.kind === 'audit' && !demo && !isDemoContext()) {
            const auditId = await auditSecurity(tx, auditInput(actorId, portfolioIds, declaration.event));
            await notifyParticipants(tx, auditId, actorId, portfolioIds, declaration.event);
          }
          if (pendingCommand) await completeSyncCommand(tx, pendingCommand, finalized);
          if (demo) await assertDemoQuota(tx, actorId);
          return finalized;
        } catch (error) {
          if (error instanceof PortfolioRollback) rollback = { result: error.result as T };
          throw error;
        }
      },
      { timeout: timeoutMs },
    );
  } catch (error) {
    if (rollback) return rollback.result;
    if (error instanceof PortfolioRollback) return error.result as T;
    if (pendingCommand) {
      const prior = await cachedSyncCommand(db, pendingCommand);
      if (prior.found) return prior.value as T;
    }
    throw error;
  }
}
