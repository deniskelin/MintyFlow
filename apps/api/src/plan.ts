import type { Database } from './database.js';
import { touchedPortfolios } from './portfolio-access.js';
import { SeriesPlan } from './series/index.js';
import { CreditReport } from './credit/index.js';
import type { Prisma } from './generated/prisma/client.js';
import {
  beginSyncCommand,
  cachedSyncCommand,
  completeSyncCommand,
  type SyncCommandContext,
} from './sync-command.js';

type Tx = Prisma.TransactionClient;

// Модуль PortfolioPlan: серии и кредиты актуализируются в транзакции мутации.
// Затронутым считается каждый портфель, заблокированный через lock().
export async function actualizePlan(tx: Tx, portfolioId: string) {
  const portfolio = await tx.portfolio.findUnique({
    where: { id: portfolioId },
    select: { archived: true, purgeAt: true },
  });
  if (!portfolio || portfolio.archived || portfolio.purgeAt) return;
  await SeriesPlan.actualize(tx, portfolioId);
  await CreditReport.actualize(tx, portfolioId);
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
          const existing = await beginSyncCommand(tx, command);
          if (existing.cached) return existing.value as T;
        }
        const result = await fn(tx);
        for (const id of touchedPortfolios(tx)) await actualizePlan(tx, id);
        if (command) await completeSyncCommand(tx, command, result);
        return result;
      },
      { timeout: 20000 },
    );
  } catch (error) {
    if (command) {
      const prior = await cachedSyncCommand(db, command);
      if (prior.found) return prior.value as T;
    }
    throw error;
  }
}
