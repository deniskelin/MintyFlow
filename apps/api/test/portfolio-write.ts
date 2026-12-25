import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { idResponse, movePreviewSchema, portfolioPresentSchema } from '@mintyflow/contracts';
import { Pool } from 'pg';
import { expect, test } from 'vitest';
import { api, json, origin } from './http.js';

function database() {
  const secretFile = process.env.PGPASSWORD_FILE;
  return new Pool({
    host: process.env.PGHOST ?? 'localhost',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'mintyflow',
    database: process.env.PGDATABASE ?? 'mintyflow',
    password: secretFile ? readFileSync(secretFile, 'utf8').trim() : (process.env.PGPASSWORD ?? ''),
    connectionTimeoutMillis: 1500,
  });
}

function postWithKey(cookie: string, path: string, body: object, key: string) {
  return fetch(origin + '/api/portfolios' + path, {
    method: 'POST',
    headers: {
      cookie,
      origin,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
}

export function portfolioWriteTests(cookie: () => string) {
  test('write seam replays idempotent commands without a second mutation or audit event', async () => {
    const portfolio = await json(
      await api(cookie(), '', { name: 'Шов записи ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    const name = 'Повтор ' + randomUUID().slice(0, 8);
    const key = randomUUID();
    const path = '/' + portfolio.id + '/categories';
    expect((await postWithKey(cookie(), path, { name }, key)).status).toBe(204);
    expect((await postWithKey(cookie(), path, { name }, key)).status).toBe(204);
    expect((await postWithKey(cookie(), path, { name: name + ' другое' }, key)).status).toBe(409);

    const pool = database();
    try {
      const categories = await pool.query<{ id: string }>(
        'SELECT id FROM "Category" WHERE "portfolioId" = $1 AND name = $2',
        [portfolio.id, name],
      );
      expect(categories.rows).toHaveLength(1);
      const events = await pool.query<{ action: string; portfolioIds: string[] }>(
        `SELECT action, "portfolioIds" FROM "AuditEvent"
         WHERE "portfolioIds" = ARRAY[$1]::uuid[] AND action = 'category.create'`,
        [portfolio.id],
      );
      expect(events.rows).toEqual([{ action: 'category.create', portfolioIds: [portfolio.id] }]);
    } finally {
      await pool.end();
    }
  });

  test('write seam rolls back previews, actualization failures and lifecycle path changes', async () => {
    const portfolio = await json(
      await api(cookie(), '', { name: 'Шов отката ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    const debitType = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await api(cookie(), '/' + portfolio.id + '/accounts', {
          name: 'Кошелёк',
          typeId: debitType,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const pool = database();
    let brokenSeriesId: string | undefined;
    try {
      const account = await pool.query<{ id: string }>(
        `SELECT a.id FROM "Account" a
         JOIN "AccountType" t ON t.id = a."typeId"
         WHERE t."portfolioId" = $1 AND a.name = 'Кошелёк'`,
        [portfolio.id],
      );
      const operation = await json(
        await api(cookie(), '/' + portfolio.id + '/operations', {
          kind: 'EXPENSE',
          name: 'Перенос для шва',
          date: '2026-12-13',
          amount: '1000',
          accountId: account.rows[0]!.id,
        }),
        idResponse,
      );
      const move = {
        id: operation.id,
        from: '2026-12-13',
        to: '2026-12-14',
        scope: 'ONE',
        start: '2026-12-01',
        today: '2026-12-12',
        months: 1,
      };
      const movePath = '/' + portfolio.id + '/calendar/move';
      const preview = await json(await api(cookie(), movePath, move), movePreviewSchema);
      expect(preview.token).toEqual(expect.any(String));
      const unchanged = await pool.query<{ due: string }>('SELECT due FROM "Operation" WHERE id = $1', [
        operation.id,
      ]);
      expect(unchanged.rows[0]!.due).toBe('2026-12-13');
      const previewEvents = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM "AuditEvent"
         WHERE "portfolioIds" = ARRAY[$1]::uuid[] AND action IN ('calendar.move', 'calendar.move.undo')`,
        [portfolio.id],
      );
      expect(previewEvents.rows[0]!.count).toBe('0');
      expect((await api(cookie(), movePath, { ...move, confirm: preview.token })).ok).toBe(true);
      const moved = await pool.query<{ due: string }>('SELECT due FROM "Operation" WHERE id = $1', [operation.id]);
      expect(moved.rows[0]!.due).toBe('2026-12-14');
      const moveEvents = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM "AuditEvent"
         WHERE "portfolioIds" = ARRAY[$1]::uuid[] AND action = 'calendar.move'`,
        [portfolio.id],
      );
      expect(moveEvents.rows[0]!.count).toBe('1');

      const lifecycle = await json(
        await api(cookie(), '', { name: 'Жизненный цикл ' + randomUUID().slice(0, 8) }),
        portfolioPresentSchema,
      );
      expect(
        (
          await api(cookie(), '/' + lifecycle.id + '/lifecycle', {
            action: 'ARCHIVE',
            name: lifecycle.name,
          })
        ).status,
      ).toBe(204);
      const lifecycleEvents = await pool.query<{ action: string; entityId: string; metadata: unknown }>(
        `SELECT action, "entityId", metadata FROM "AuditEvent"
         WHERE "portfolioIds" = ARRAY[$1]::uuid[] AND action = 'portfolio.archive'`,
        [lifecycle.id],
      );
      expect(lifecycleEvents.rows).toEqual([
        { action: 'portfolio.archive', entityId: lifecycle.id, metadata: { action: 'ARCHIVE' } },
      ]);

      const broken = await json(
        await api(cookie(), '', { name: 'Сломанный план ' + randomUUID().slice(0, 8) }),
        portfolioPresentSchema,
      );
      brokenSeriesId = randomUUID();
      await pool.query(
        `INSERT INTO "RecurringSeries" (id, "portfolioId", schedule, versions, pauses, through)
         VALUES ($1::uuid, $2::uuid, $3::jsonb, $4::jsonb, $5::jsonb, $6)`,
        [brokenSeriesId, broken.id, JSON.stringify({ invalid: true }), '[]', '[]', '2000-01-01'],
      );
      const maxAudit = await pool.query<{ id: string }>(
        'SELECT COALESCE(MAX(id), 0)::text AS id FROM "AuditEvent"',
      );
      const categoryName = 'Не должна остаться ' + randomUUID().slice(0, 8);
      const failed = await api(cookie(), '/' + broken.id + '/categories', { name: categoryName });
      expect(failed.status).toBe(500);
      const categories = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Category" WHERE "portfolioId" = $1 AND name = $2',
        [broken.id, categoryName],
      );
      expect(categories.rows[0]!.count).toBe('0');
      const afterAudit = await pool.query<{ id: string }>(
        'SELECT COALESCE(MAX(id), 0)::text AS id FROM "AuditEvent"',
      );
      expect(afterAudit.rows[0]!.id).toBe(maxAudit.rows[0]!.id);
    } finally {
      if (brokenSeriesId) {
        await pool.query('DELETE FROM "RecurringSeries" WHERE id = $1', [brokenSeriesId]).catch(() => undefined);
      }
      await pool.end();
    }
  });
}
