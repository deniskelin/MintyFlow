import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { financialTransport } from './financial-transport.js';
import type { FinancialTransport } from './financial-signals.js';
import { Database } from './database.js';
import { financialNotificationSchedulerEnabled } from './financial-notification-scheduler-flag.js';
import { financialRules } from './financial-notification-rules.js';
import { recalculateFinancialNotifications } from './financial-notifications.js';
import { Prisma } from './generated/prisma/client.js';

const batchSize = 16;
const pollMs = 5000;
const calendarMs = 5 * 60_000;
type Queue = 'pending' | 'calendar';

async function claim(
  tx: Prisma.TransactionClient,
  queue: Queue,
  after: string | null,
  cutoff: Date,
  portfolioIds?: string[],
) {
  const filter =
    queue === 'pending'
      ? Prisma.sql`j.pending`
      : Prisma.sql`NOT p.archived AND p."purgeAt" IS NULL AND
      (j."portfolioId" IS NULL OR (NOT j.pending AND (j."calculatedAt" IS NULL OR j."calculatedAt" <= ${cutoff})))`;
  const [job] = await tx.$queryRaw<{ portfolioId: string; sourceVersion: number | null }[]>`
  SELECT p.id AS "portfolioId", j."sourceVersion"
  FROM "Portfolio" p LEFT JOIN "NotificationJob" j ON p.id = j."portfolioId"
  WHERE ${filter}
    ${after ? Prisma.sql`AND p.id > ${after}::uuid` : Prisma.empty}
    ${portfolioIds ? Prisma.sql`AND p.id = ANY(${portfolioIds}::uuid[])` : Prisma.empty}
  ORDER BY p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED
`;
  return job;
}

@Injectable()
export class FinancialNotificationScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly cursor: Record<Queue, string | null> = { pending: null, calendar: null };
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(private readonly db: Database) {
    this.setFinancialTransport(financialTransport);
  }

  private transport?: FinancialTransport;
  // Адаптер добавляет задания в текущую транзакцию. Сетевые вызовы выполняются после фиксации.
  setFinancialTransport(transport: FinancialTransport) {
    this.transport = transport;
  }

  onModuleInit() {
    if (!financialNotificationSchedulerEnabled()) return;
    const tick = () => {
      this.running = this.runBatch(new Date())
        .catch(() => {
          Logger.error('Не удалось проверить очередь финансовых уведомлений.');
        })
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(tick, pollMs).unref();
        });
    };
    tick();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  async runBatch(now: Date, portfolioIds?: string[]) {
    const cutoff = new Date(now.getTime() - calendarMs);
    // Независимые обходы: непрерывная запись не вытесняет календарь и наоборот.
    for (const queue of ['pending', 'calendar'] as const) {
      for (let i = 0; i < batchSize && !this.stopped; i++) {
        const after = this.cursor[queue];
        try {
          const found = await this.db.$transaction(
            async (tx) => {
              const job = await claim(tx, queue, after, cutoff, portfolioIds);
              // Курсор переживает откат: ошибка одного портфеля не блокирует следующие.
              this.cursor[queue] = job?.portfolioId ?? null;
              if (!job) return false;
              const { portfolioId } = job;
              await recalculateFinancialNotifications(tx, {
                portfolioId,
                now,
                ...(queue === 'pending' ? { sourceVersion: job.sourceVersion! } : { calendarCutoff: cutoff }),
                ...(this.transport && { transport: this.transport }),
                rulesFor: (_, timezone, preferences, schedule) =>
                  financialRules({ portfolioId, now, timezone, preferences, schedule }),
              });
              return true;
            },
            { timeout: 20000 },
          );
          if (!found) break;
        } catch (error) {
          if (this.cursor[queue] === after) throw error;
          Logger.error('Не удалось пересчитать финансовые уведомления. Задание будет повторено.');
        }
      }
    }
  }
}
