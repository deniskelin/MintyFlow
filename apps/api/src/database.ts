import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { readFileSync } from 'node:fs';
import { PrismaClient } from './generated/prisma/client.js';

@Injectable()
export class Database extends PrismaClient implements OnApplicationShutdown {
  constructor() {
    const remote = !process.env.PGPASSWORD_FILE && !!process.env.DATABASE_URL;
    const adapter = new PrismaPg({
      ...(process.env.PGPASSWORD_FILE
        ? { password: readFileSync(process.env.PGPASSWORD_FILE, 'utf8').trim() }
        : { connectionString: process.env.DATABASE_URL }),
      // Через SSH установка соединения и SCRAM требуют нескольких сетевых обменов.
      connectionTimeoutMillis: remote ? 12000 : 1500,
      query_timeout: remote ? 10000 : 3000,
      idleTimeoutMillis: remote ? 60000 : 10000,
      max: 8,
    });
    super({ adapter, transactionOptions: remote ? { maxWait: 15000, timeout: 20000 } : undefined });
  }

  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
