import { ConflictException } from '@nestjs/common';
import type { Database } from './database.js';
import { touchedPortfolios } from './portfolio-access.js';
import { actualizeSeries } from './series.js';
import { actualizeCredits } from './credit.js';
import { audit } from './audit.js';
import { Prisma } from './generated/prisma/client.js';
import { checkBaseRevisions, type SyncCommandContext } from './sync-command.js';

type Tx = Prisma.TransactionClient;
export type WriteAudit<T> = {
  actorId: string;
  category: string;
  action: string | ((result: T) => string);
  metadata?: Record<string, unknown> | ((result: T) => Record<string, unknown> | undefined);
  entityId?: string | ((result: T) => string | undefined);
  targetUserId?: string;
};

function isWriteAudit<T>(value: SyncCommandContext | WriteAudit<T>): value is WriteAudit<T> {
  return 'category' in value && 'action' in value;
}

// Модуль PortfolioPlan: серии и кредиты актуализируются в транзакции мутации.
// Затронутым считается каждый портфель, заблокированный через lock().
export async function actualizePlan(tx: Tx, portfolioId: string) {
  const portfolio = await tx.portfolio.findUnique({
    where: { id: portfolioId },
    select: { archived: true, purgeAt: true },
  });
  if (!portfolio || portfolio.archived || portfolio.purgeAt) return;
  await actualizeSeries(tx, portfolioId);
  await actualizeCredits(tx, portfolioId);
}

// Шов записи: обработчик мутирует данные, а шов актуализирует план затронутых портфелей,
// пишет журнал и сохраняет идемпотентный ответ офлайн-команды до коммита.
export async function writePortfolios<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  auditInfo: WriteAudit<T>,
): Promise<T>;
export async function writePortfolios<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  command?: SyncCommandContext,
  auditInfo?: WriteAudit<T>,
): Promise<T>;
export async function writePortfolios<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  commandOrAudit?: SyncCommandContext | WriteAudit<T>,
  auditInput?: WriteAudit<T>,
): Promise<T> {
  const auditInfo = auditInput ?? (commandOrAudit && isWriteAudit(commandOrAudit) ? commandOrAudit : undefined);
  const command = commandOrAudit && !isWriteAudit(commandOrAudit) ? commandOrAudit : undefined;
  try {
    return await db.$transaction(
      async (tx) => {
        if (command) {
          const existing = await tx.syncCommand.findUnique({
            where: { userId_key: { userId: command.userId, key: command.key } },
          });
          if (existing) {
            if (existing.bodyHash !== command.bodyHash) throw new ConflictException();
            return (existing.response === null ? undefined : existing.response) as T;
          }
          await tx.syncCommand.create({
            data: {
              userId: command.userId,
              key: command.key,
              endpoint: command.endpoint,
              bodyHash: command.bodyHash,
              response: Prisma.DbNull,
            },
          });
          await checkBaseRevisions(tx, command.baseRevisions);
        }
        const result = await fn(tx);
        const ids = touchedPortfolios(tx);
        for (const id of ids) await actualizePlan(tx, id);
        if (auditInfo) {
          const metadata =
            typeof auditInfo.metadata === 'function' ? auditInfo.metadata(result) : auditInfo.metadata;
          const entityId =
            typeof auditInfo.entityId === 'function' ? auditInfo.entityId(result) : auditInfo.entityId;
          const action = typeof auditInfo.action === 'function' ? auditInfo.action(result) : auditInfo.action;
          await audit(tx, {
            actorId: auditInfo.actorId,
            category: auditInfo.category,
            action,
            targetUserId: auditInfo.targetUserId ?? null,
            portfolioIds: ids,
            entityId: entityId ?? null,
            ...(metadata === undefined ? {} : { metadata }),
          });
        }
        if (command)
          await tx.syncCommand.update({
            where: { userId_key: { userId: command.userId, key: command.key } },
            data: { response: result === undefined ? Prisma.DbNull : (result as Prisma.InputJsonValue) },
          });
        return result;
      },
      { timeout: 20000 },
    );
  } catch (error) {
    if (command) {
      const prior = await db.syncCommand
        .findUnique({ where: { userId_key: { userId: command.userId, key: command.key } } })
        .catch(() => null);
      if (prior) {
        if (prior.bodyHash !== command.bodyHash) throw new ConflictException();
        return (prior.response === null ? undefined : prior.response) as T;
      }
    }
    throw error;
  }
}
