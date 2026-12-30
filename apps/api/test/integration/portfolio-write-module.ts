import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { expect, test } from 'vitest';
import { portfolioPresentSchema, sessionSchema } from '@mintyflow/contracts';
import { Database } from '../../src/database.js';
import { lock } from '../../src/portfolio-access.js';
import { commandContext } from '../../src/sync-command.js';
import { PortfolioRollback, writePortfolio, type PortfolioWriteScope } from '../../src/portfolio-write.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { api, json, origin } from './http.js';

async function createPortfolio(cookie: () => string) {
  const portfolio = await json(
    await api(cookie(), '', { name: 'Шов записи (модуль) ' + randomUUID().slice(0, 8) }),
    portfolioPresentSchema,
  );
  const session = await json(
    await fetch(origin + '/api/auth/session', { headers: { cookie: cookie() } }),
    sessionSchema,
  );
  if (!session.user) throw new Error('Session user missing');
  return { portfolioId: portfolio.id, userId: session.user.id };
}

export function portfolioWriteModuleTests(cookie: () => string) {
  test('write module owns idempotency, audit metadata and conflict detection', async () => {
    const db = new Database();
    try {
      const { portfolioId, userId } = await createPortfolio(cookie);
      const key = randomUUID();
      const name = 'Модуль ' + randomUUID().slice(0, 8);
      const command = commandContext(userId, key, '/write-module', { value: 1 });
      if (!command) throw new Error('Command missing');
      let calls = 0;
      const mutate = async (tx: Prisma.TransactionClient, write: PortfolioWriteScope) => {
        calls++;
        await lock(tx, portfolioId);
        const row = await tx.category.create({
          data: { portfolioId, name, normalized: name.toLowerCase() },
          select: { id: true },
        });
        write.declareAudit({
          category: 'portfolio',
          action: 'category.create',
          entityId: row.id,
          metadata: {
            amount: '1000',
            comment: 'финансовая тайна',
            name,
            safe: 'ok',
            empty: '',
            long: 'x'.repeat(300),
          },
        });
        return row;
      };
      const first = await writePortfolio({ db, actorId: userId, command, mutate });
      const second = await writePortfolio({ db, actorId: userId, command, mutate });
      expect(second).toEqual(first);
      expect(calls).toBe(1);
      expect(await db.category.findFirst({ where: { portfolioId, name }, select: { id: true } })).toEqual(first);
      const events = await db.auditEvent.findMany({
        where: { entityId: first.id },
        select: { action: true, metadata: true, portfolioIds: true },
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: 'category.create',
        portfolioIds: [portfolioId],
        metadata: { safe: 'ok' },
      });
      const metadata = events[0]!.metadata as Record<string, unknown>;
      expect(metadata).not.toHaveProperty('amount');
      expect(metadata).not.toHaveProperty('comment');
      expect(metadata).not.toHaveProperty('name');
      expect(metadata).not.toHaveProperty('empty');
      expect(String(metadata.long)).toHaveLength(200);

      const conflict = commandContext(userId, key, '/write-module', { value: 2 });
      if (!conflict) throw new Error('Conflict command missing');
      await expect(writePortfolio({ db, actorId: userId, command: conflict, mutate })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(calls).toBe(1);
    } finally {
      await db.$disconnect();
    }
  });

  test('write module fails closed and rolls back previews, declarations and actualization errors', async () => {
    const db = new Database();
    let brokenSeriesId: string | undefined;
    try {
      const { portfolioId, userId } = await createPortfolio(cookie);
      const silentName = 'Без объявления ' + randomUUID().slice(0, 8);
      await expect(
        writePortfolio({
          db,
          actorId: userId,
          mutate: async (tx) => {
            await lock(tx, portfolioId);
            await tx.category.create({
              data: { portfolioId, name: silentName, normalized: silentName.toLowerCase() },
            });
            return { ok: true };
          },
        }),
      ).rejects.toThrow('не объявила событие');
      expect(await db.category.findFirst({ where: { portfolioId, name: silentName } })).toBeNull();

      const previewName = 'Предпросмотр ' + randomUUID().slice(0, 8);
      const previewCommand = commandContext(userId, randomUUID(), '/preview', { preview: true });
      if (!previewCommand) throw new Error('Command missing');
      const preview = await writePortfolio({
        db,
        actorId: userId,
        preview: true,
        command: previewCommand,
        mutate: async (tx) => {
          await lock(tx, portfolioId);
          await tx.category.create({
            data: { portfolioId, name: previewName, normalized: previewName.toLowerCase() },
          });
          return { preview: true };
        },
      });
      expect(preview).toEqual({ preview: true });
      expect(await db.category.findFirst({ where: { portfolioId, name: previewName } })).toBeNull();

      const rollbackName = 'Откат ' + randomUUID().slice(0, 8);
      const rollbackResult = await writePortfolio({
        db,
        actorId: userId,
        mutate: async (tx, write) => {
          await lock(tx, portfolioId);
          const row = await tx.category.create({
            data: { portfolioId, name: rollbackName, normalized: rollbackName.toLowerCase() },
            select: { id: true },
          });
          write.declareAudit({ category: 'portfolio', action: 'category.create', entityId: row.id });
          throw new PortfolioRollback({ rolledBack: true });
        },
      });
      expect(rollbackResult).toEqual({ rolledBack: true });
      expect(await db.category.findFirst({ where: { portfolioId, name: rollbackName } })).toBeNull();

      const noAuditName = 'Без журнала ' + randomUUID().slice(0, 8);
      const created = await writePortfolio({
        db,
        actorId: userId,
        mutate: async (tx, write) => {
          await lock(tx, portfolioId);
          const row = await tx.category.create({
            data: { portfolioId, name: noAuditName, normalized: noAuditName.toLowerCase() },
            select: { id: true },
          });
          write.declareNoAudit();
          return row;
        },
      });
      expect(await db.category.findFirst({ where: { id: created.id }, select: { id: true } })).toEqual(created);
      expect(await db.auditEvent.findMany({ where: { entityId: created.id } })).toHaveLength(0);

      const broken = await createPortfolio(cookie);
      brokenSeriesId = randomUUID();
      await db.recurringSeries.create({
        data: {
          id: brokenSeriesId,
          portfolioId: broken.portfolioId,
          schedule: { invalid: true },
          versions: [],
          pauses: [],
          through: '2000-01-01',
        },
      });
      const brokenName = 'Сломанный план ' + randomUUID().slice(0, 8);
      await expect(
        writePortfolio({
          db,
          actorId: broken.userId,
          mutate: async (tx, write) => {
            await lock(tx, broken.portfolioId);
            const row = await tx.category.create({
              data: {
                portfolioId: broken.portfolioId,
                name: brokenName,
                normalized: brokenName.toLowerCase(),
              },
              select: { id: true },
            });
            write.declareAudit({ category: 'portfolio', action: 'category.create', entityId: row.id });
            return row;
          },
        }),
      ).rejects.toThrow();
      expect(
        await db.category.findFirst({ where: { portfolioId: broken.portfolioId, name: brokenName } }),
      ).toBeNull();
    } finally {
      if (brokenSeriesId) {
        await db.recurringSeries.deleteMany({ where: { id: brokenSeriesId } }).catch(() => undefined);
      }
      await db.$disconnect();
    }
  });

  test('write module recovers a result committed by a concurrent idempotent command after an error', async () => {
    // Сценарий намеренно упирается в таймаут отдельного запроса, чтобы
    // отпустить конкурирующую вставку после отката транзакции.
    const previousTimeout = process.env.MINTYFLOW_DB_QUERY_TIMEOUT_MS;
    process.env.MINTYFLOW_DB_QUERY_TIMEOUT_MS = '1000';
    const db = new Database();
    try {
      const { portfolioId, userId } = await createPortfolio(cookie);
      const key = randomUUID();
      const command = commandContext(userId, key, '/recover', { value: 1 });
      if (!command) throw new Error('Command missing');
      const result = await writePortfolio({
        db,
        actorId: userId,
        command,
        mutate: async (tx, write) => {
          await lock(tx, portfolioId);
          await db.syncCommand.create({
            data: {
              userId: command.userId,
              key: command.key,
              endpoint: command.endpoint,
              bodyHash: command.bodyHash,
              response: { recovered: true },
            },
          });
          write.declareNoAudit();
          throw new Error('simulated transaction failure');
        },
      });
      expect(result).toEqual({ recovered: true });
    } finally {
      await db.$disconnect();
      if (previousTimeout === undefined) delete process.env.MINTYFLOW_DB_QUERY_TIMEOUT_MS;
      else process.env.MINTYFLOW_DB_QUERY_TIMEOUT_MS = previousTimeout;
    }
  });
}
