import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from './database.js';
import { financialNotificationSchedulerEnabled } from './financial-notification-scheduler-flag.js';
import { Prisma } from './generated/prisma/client.js';
import { collectDigests, type DigestPublish } from './notification-digest-store.js';

export const DIGEST_PUBLISH = Symbol('DIGEST_PUBLISH');
export type { DigestPublish } from './notification-digest-store.js';

@Injectable()
export class NotificationDigestScheduler implements OnModuleInit, OnModuleDestroy {
  private cursor: string | null = null;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    private readonly db: Database,
    @Inject(DIGEST_PUBLISH) private readonly publish: DigestPublish,
  ) {}

  onModuleInit() {
    if (!financialNotificationSchedulerEnabled()) return;
    const tick = () => {
      this.running = this.runBatch(new Date())
        .catch(() => {
          Logger.error('Не удалось проверить расписание сводок.');
        })
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(tick, 15000).unref();
        });
    };
    tick();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  async runBatch(now: Date, userIds?: string[]) {
    for (let i = 0; i < 32 && !this.stopped; i++) {
      const after = this.cursor;
      try {
        const found = await this.db.$transaction(
          async (tx) => {
            const [job] = await tx.$queryRaw<{ userId: string }[]>`
            SELECT "userId" FROM "NotificationSettings"
            WHERE schedule->'digests'->0 IS NOT NULL
              ${after ? Prisma.sql`AND "userId" > ${after}::uuid` : Prisma.empty}
              ${userIds ? Prisma.sql`AND "userId" = ANY(${userIds}::uuid[])` : Prisma.empty}
            ORDER BY "userId" LIMIT 1 FOR UPDATE SKIP LOCKED`;
            this.cursor = job?.userId ?? null;
            if (!job) return false;
            await collectDigests(tx, job.userId, now, this.publish);
            return true;
          },
          { timeout: 20000 },
        );
        if (!found) break;
      } catch (error) {
        if (after === this.cursor) throw error;
        Logger.error('Не удалось собрать сводку. Задание будет повторено.');
      }
    }
  }
}
