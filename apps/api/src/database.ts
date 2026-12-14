import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { readFileSync } from 'node:fs';
import { PrismaClient } from './generated/prisma/client.js';

@Injectable()
export class Database extends PrismaClient implements OnApplicationShutdown {
  constructor() {
    const adapter = new PrismaPg({
      ...(process.env.PGPASSWORD_FILE
        ? { password: readFileSync(process.env.PGPASSWORD_FILE, 'utf8').trim() }
        : { connectionString: process.env.DATABASE_URL }),
      connectionTimeoutMillis: 1500,
      query_timeout: 3000,
      max: 8,
    });
    super({ adapter });
  }

  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
