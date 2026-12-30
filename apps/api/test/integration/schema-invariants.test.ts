import { expect, test } from 'vitest';
import { withTestDatabase } from './database.js';

type ForeignKey = { table: string; constraint: string; columns: string[] };
type Index = { table: string; index: string; columns: string[] };

function covers(indexColumns: string[], foreignKeyColumns: string[]) {
  const prefix = indexColumns.slice(0, foreignKeyColumns.length);
  if (prefix.length !== foreignKeyColumns.length) return false;
  return [...prefix].sort().join('\0') === [...foreignKeyColumns].sort().join('\0');
}

test('every foreign key has a supporting index', async () => {
  const { foreignKeys, indexes } = await withTestDatabase(async (pool) => {
    const foreignKeys = (
      await pool.query<ForeignKey>(
        `SELECT src.relname AS "table",
                c.conname AS "constraint",
                ARRAY(
                  SELECT a.attname
                  FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                  ORDER BY k.ord
                )::text[] AS "columns"
         FROM pg_constraint c
         JOIN pg_class src ON src.oid = c.conrelid
         JOIN pg_namespace sn ON sn.oid = src.relnamespace AND sn.nspname = 'public'
         WHERE c.contype = 'f' AND src.relkind = 'r'
         ORDER BY src.relname, c.conname`,
      )
    ).rows;
    const indexes = (
      await pool.query<Index>(
        `SELECT tbl.relname AS "table",
                idxc.relname AS "index",
                ARRAY(
                  SELECT CASE WHEN k.attnum = 0 THEN '<expr>' ELSE a.attname END
                  FROM unnest(string_to_array(idx.indkey::text, ' ')::int2[]) WITH ORDINALITY AS k(attnum, ord)
                  LEFT JOIN pg_attribute a ON a.attrelid = idx.indrelid AND a.attnum = k.attnum
                  ORDER BY k.ord
                )::text[] AS "columns"
         FROM pg_index idx
         JOIN pg_class tbl ON tbl.oid = idx.indrelid
         JOIN pg_class idxc ON idxc.oid = idx.indexrelid
         JOIN pg_namespace n ON n.oid = tbl.relnamespace AND n.nspname = 'public'
         WHERE idx.indisvalid AND idx.indpred IS NULL AND tbl.relkind = 'r'`,
      )
    ).rows;
    return { foreignKeys, indexes };
  });

  const missing = foreignKeys.filter(
    (foreignKey) =>
      !indexes.some((index) => index.table === foreignKey.table && covers(index.columns, foreignKey.columns)),
  );
  expect(missing).toEqual([]);
});
