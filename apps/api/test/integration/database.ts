import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

export function testDatabase() {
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

export async function withTestDatabase<T>(fn: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = testDatabase();
  try {
    return await fn(pool);
  } finally {
    await pool.end();
  }
}
