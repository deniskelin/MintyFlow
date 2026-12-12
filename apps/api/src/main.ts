import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import {
  Controller, Get, Header, Module, OnApplicationShutdown, ServiceUnavailableException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';

@Controller('api')
class HealthController implements OnApplicationShutdown {
  private readonly pool = new Pool({
    password: readFileSync(process.env.PGPASSWORD_FILE!, 'utf8').trim(),
    connectionTimeoutMillis: 1500,
    query_timeout: 1500,
    max: 2,
  }).on('error', () => console.error('Потеряно соединение с базой данных'));

  @Get('health')
  @Header('Cache-Control', 'no-store')
  async check() {
    try {
      await this.pool.query('SELECT 1');
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable', database: 'error' });
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

@Module({ controllers: [HealthController] })
class AppModule {}

async function start() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(3000, '0.0.0.0');
}

void start();
