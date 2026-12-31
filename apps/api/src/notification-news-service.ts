import { publishNews } from './notification-news-store.js';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from './database.js';
import { financialNotificationSchedulerEnabled } from './financial-notification-scheduler-flag.js';
import { newsCatalog, type NewsAnnouncement } from './notification-news.js';

@Injectable()
export class NotificationNewsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    if (!newsCatalog.length || !financialNotificationSchedulerEnabled()) return;
    const pending = [...newsCatalog].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
    const tick = () => {
      const item = pending[0];
      if (!item || this.stopped) return;
      const now = new Date();
      const delay = Date.parse(item.publishedAt) - now.getTime();
      if (delay > 0) {
        this.timer = setTimeout(tick, Math.min(delay, 86400000)).unref();
        return;
      }
      this.running = this.publish(item, now)
        .then(() => {
          pending.shift();
          tick();
        })
        .catch(() => {
          Logger.error('Не удалось опубликовать новость в центре уведомлений.');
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

  async publish(item: NewsAnnouncement, now: Date, userIds?: string[]) {
    let after: string | undefined;
    while (!this.stopped) {
      const rows = await this.db.notificationSettings.findMany({
        where: {
          userId: { ...(after && { gt: after }), ...(userIds && { in: userIds }) },
          schedule: { path: ['subscriptions', item.topic], equals: true },
          updatedAt: { lte: new Date(item.publishedAt) },
          user: { status: 'ACTIVE' },
        },
        orderBy: { userId: 'asc' },
        select: { userId: true },
        take: 32,
      });
      if (!rows.length) return;
      for (const { userId } of rows) {
        if (this.stopped) return;
        await this.db.$transaction((tx) => publishNews(tx, userId, now, [item]));
        after = userId;
      }
    }
  }
}
