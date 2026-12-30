import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { withTestDatabase } from './database.js';

const excludedTables = readFileSync(resolve(__dirname, '../../../../infrastructure/backup/exclusions.txt'), 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));

const sensitiveAuthColumns = ['clientHash', 'passwordHash', 'pinHash', 'tokenHash', 'totpSecret', 'trustedHash'];
const retainedSensitiveTables = new Map([
  ['User', 'Аккаунты, хеши паролей и TOTP переносятся намеренно (docs/guides/deployment.md)'],
  ['BackupCode', 'Неиспользованные резервные коды сохраняются намеренно (docs/guides/deployment.md)'],
]);

test('every table with auth credentials is excluded from backup or retained explicitly', async () => {
  const rows = await withTestDatabase(async (pool) => {
    const result = await pool.query<{ table: string; column: string }>(
      `SELECT table_name AS "table", column_name AS "column"
       FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = ANY($1::text[])
       ORDER BY table_name, column_name`,
      [sensitiveAuthColumns],
    );
    return result.rows;
  });
  const tables = [...new Set(rows.map((row) => row.table))].sort();
  const excluded = new Set(excludedTables);
  expect(tables.filter((table) => !excluded.has(table) && !retainedSensitiveTables.has(table))).toEqual([]);
  expect(
    tables.filter((table) => excluded.has(table) && retainedSensitiveTables.has(table)),
    'Таблица не может быть одновременно исключена и в списке сохраняемых',
  ).toEqual([]);
  expect(
    [...retainedSensitiveTables.keys()].filter((table) => !tables.includes(table)),
    'В списке сохраняемых осталась таблица без чувствительных колонок',
  ).toEqual([]);
});

test('every excluded backup table exists in the Prisma schema', async () => {
  const missing = await withTestDatabase(async (pool) => {
    const result = await pool.query<{ table: string }>(
      `SELECT t.table_name AS "table"
       FROM unnest($1::text[]) AS t(table_name)
       WHERE to_regclass(format('public.%I', t.table_name)) IS NULL
       ORDER BY t.table_name`,
      [excludedTables],
    );
    return result.rows.map((row) => row.table);
  });
  expect(missing).toEqual([]);
});

test('backup restore handles every foreign key from included tables to excluded tables', async () => {
  const rows = await withTestDatabase(async (pool) => {
    const result = await pool.query<{ table: string; column: string; target: string; constraint: string }>(
      `SELECT src.relname AS "table",
              att.attname AS "column",
              dst.relname AS "target",
              c.conname AS "constraint"
       FROM pg_constraint c
       JOIN pg_class src ON src.oid = c.conrelid
       JOIN pg_namespace sn ON sn.oid = src.relnamespace AND sn.nspname = 'public'
       JOIN pg_class dst ON dst.oid = c.confrelid
       JOIN pg_namespace dn ON dn.oid = dst.relnamespace AND dn.nspname = 'public'
       JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY(c.conkey)
       WHERE c.contype = 'f'
         AND dst.relname = ANY($1::text[])
         AND src.relname <> ALL($1::text[])
       ORDER BY src.relname, att.attname, c.conname`,
      [excludedTables],
    );
    return result.rows;
  });
  expect(rows).toEqual([
    { table: 'AuditEvent', column: 'deviceId', target: 'Device', constraint: 'AuditEvent_deviceId_fkey' },
  ]);
});
