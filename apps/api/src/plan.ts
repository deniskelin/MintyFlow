import { ConflictException } from '@nestjs/common';
import type { Database } from './database.js';
import { touchedPortfolios } from './portfolio-access.js';
import { actualizeSeries } from './series.js';
import { actualizeCredits } from './credit.js';
import { Prisma } from './generated/prisma/client.js';
import { checkBaseRevisions, type SyncCommandContext } from './sync-command.js';

type Tx = Prisma.TransactionClient;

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

// Шов записи: обработчик мутирует данные, а шов актуализирует план затронутых портфелей до коммита.
export async function writePortfolios<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  command?: SyncCommandContext,
): Promise<T> {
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
        for (const id of touchedPortfolios(tx)) await actualizePlan(tx, id);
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
