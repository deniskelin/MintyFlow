import { defineConfig } from 'prisma/config';
import { readFileSync } from 'node:fs';

const { PGHOST, PGUSER, PGDATABASE, PGPASSWORD_FILE } = process.env;
const url = PGPASSWORD_FILE
  ? `postgresql://${PGUSER}:${readFileSync(PGPASSWORD_FILE, 'utf8').trim()}@${PGHOST}/${PGDATABASE}`
  : process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url },
});
