import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { readFileSync } from 'node:fs';
import { PrismaClient } from './generated/prisma/client.js';

@Injectable()
export class Database extends PrismaClient implements OnApplicationShutdown {
  constructor() {
    const adapter = new PrismaPg({
      password: readFileSync(process.env.PGPASSWORD_FILE!, 'utf8').trim(),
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
