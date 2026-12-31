import { liveSession, vapid } from './web-push-store.js';
import { smtp, validAddress } from './email-transport.js';
import { recordAttempt } from './delivery-attempt.js';
import { randomUUID } from 'node:crypto';
import {
  notificationCategories,
  notificationPreferenceSchema,
  type NotificationSettings,
  type NotificationSettingsPatch,
  type NotificationType,
} from '@mintyflow/contracts';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Param,
  Post,
  NotFoundException,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import type { Prisma } from './generated/prisma/client.js';
import { mergePreferences, notificationRules } from './notification-rules.js';
import { filterSchedulePortfolios, patchSchedule, readSchedule } from './notification-schedule.js';
import { accessible } from './portfolio-access.js';
import { botToken } from './telegram-config.js';
import { migrateTelegram, mirrorTelegram } from './telegram-preferences.js';

const catalog = Object.keys(notificationCategories).filter(
  (type) => type !== 'digest' && type !== 'news',
) as NotificationType[];

function validateChanges({ changes }: NotificationSettingsPatch, now: Date) {
  for (const { scope, values } of changes) {
    if (scope.type === 'news' || scope.type === 'digest') throw new BadRequestException();
    const specific = scope.portfolioId || scope.category || scope.type;
    if (
      values.pause != null &&
      (specific || scope.channel || (values.pause !== 'indefinite' && Date.parse(values.pause) <= now.getTime()))
    )
      throw new BadRequestException();
    if (values.historyDays !== undefined && (specific || scope.channel)) throw new BadRequestException();
    if ((values.quiet || values.weekly) && (specific || scope.channel === 'center'))
      throw new BadRequestException();
  }
}

export async function notificationSettings(
  tx: Prisma.TransactionClient,
  userId: string,
  portfolioId?: string,
  patch?: NotificationSettingsPatch,
): Promise<NotificationSettings> {
  const now = new Date();
  const {
    timezone,
    email,
    emailBinding,
    pushSubscriptions,
    telegramAccount,
    notificationSettings: stored,
  } = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      email: true,
      emailBinding: { select: { verifiedId: true } },
      pushSubscriptions: {
        where: { state: 'active', session: liveSession(userId, now) },
        select: { id: true },
        take: 1,
      },
      timezone: true,
      telegramAccount: { select: { botState: true } },
      notificationSettings: { select: { version: true, preferences: true, schedule: true } },
    },
  });
  const portfolios = await tx.portfolio.findMany({
    where: { ...accessible(userId), archived: false },
    select: { id: true },
  });
  const allowed = new Set(portfolios.map((item) => item.id));
  const changes = patch?.changes ?? [];
  if (
    (portfolioId && !allowed.has(portfolioId)) ||
    changes.some(({ scope }) => scope.portfolioId && !allowed.has(scope.portfolioId))
  )
    throw new NotFoundException();

  let version = stored?.version ?? 0;
  let schedule = readSchedule(stored?.schedule);
  let preferences = notificationPreferenceSchema.array().parse(stored?.preferences ?? []);
  if (patch) {
    validateChanges(patch, now);
    if (version !== patch.version) throw new ConflictException();
    schedule = patchSchedule(schedule, patch, allowed, now);
    // Редактор #471 изменяет порог для всех каналов. Снимаем старый порог Telegram на том же уровне.
    const inherited: NotificationSettings['preferences'] = changes.flatMap(({ scope, values }) => {
      if (scope.channel || !scope.type || (!('daysBefore' in values) && !('daysAhead' in values))) return [];
      return [
        {
          scope: { ...scope, channel: 'telegram' },
          values: {
            ...('daysBefore' in values && { daysBefore: null }),
            ...('daysAhead' in values && { daysAhead: null }),
          },
        },
      ];
    });
    preferences = mergePreferences(preferences, [...inherited, ...changes]);
    const data = {
      historyDays: preferences.find((p) => !Object.keys(p.scope).length)?.values.historyDays ?? 90,
      preferences,
      schedule,
      version: version + 1,
      telegramImported: true,
    };
    const affected =
      patch.schedule || changes.some(({ scope }) => !scope.portfolioId)
        ? [...allowed]
        : changes.map(({ scope }) => scope.portfolioId!);
    // Как при отзыве доступа, блокируем портфели до записи настроек. При конфликте версии задания тоже откатятся.
    if (affected.length)
      await tx.$executeRaw`
      INSERT INTO "NotificationJob" ("portfolioId")
      SELECT id FROM "Portfolio" WHERE id = ANY(${affected}::uuid[])
      ORDER BY id FOR UPDATE
      ON CONFLICT ("portfolioId") DO UPDATE SET
        "sourceVersion" = "NotificationJob"."sourceVersion" + 1,
        pending = true, "queuedAt" = CURRENT_TIMESTAMP
    `;
    const result = stored
      ? await tx.notificationSettings.updateMany({ where: { userId, version }, data })
      : await tx.notificationSettings.createMany({ data: [{ userId, ...data }], skipDuplicates: true });
    if (!result.count) throw new ConflictException();
    if (
      changes.length &&
      (changes.some((c) => c.scope.channel === 'telegram') ||
        preferences.some((c) => c.scope.channel === 'telegram'))
    )
      await mirrorTelegram(tx, userId, preferences, allowed);
    version = data.version;
  }
  preferences = preferences.filter(({ scope }) => !scope.portfolioId || allowed.has(scope.portfolioId));
  schedule = filterSchedulePortfolios(schedule, (id) => allowed.has(id));
  if (schedule.vacation && Date.parse(schedule.vacation.until) <= now.getTime()) delete schedule.vacation;
  const { channels, resolve } = notificationRules({
    schedule,
    timezone,
    now,
    preferences,
    ...(portfolioId && { portfolioId }),
    email: { available: !!smtp(process.env) && validAddress(email), connected: !!emailBinding?.verifiedId },
    push: { available: !!vapid(), connected: pushSubscriptions.length > 0 },
    telegram: {
      available: !!botToken() && telegramAccount?.botState !== 'BLOCKED' && telegramAccount?.botState !== 'FAILED',
      connected: telegramAccount?.botState === 'OK',
    },
  });
  return {
    version,
    ...(Object.keys(schedule).length && { schedule }),
    timezone,
    catalog,
    channels,
    preferences,
    effective: catalog.flatMap((type) => channels.map(({ channel }) => resolve(type, channel))),
  };
}

@Controller('api/notification-settings')
@UseGuards(AuthGuard)
export class NotificationSettingsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  async onModuleInit() {
    await migrateTelegram(this.db);
  }

  @Get()
  async get(@Headers('cookie') cookie: string, @Query('portfolioId') portfolioId?: string) {
    const { userId } = await this.access.require(cookie);
    return this.db.$transaction((tx) => notificationSettings(tx, userId, portfolioId));
  }

  @Patch()
  async patch(@Headers('cookie') cookie: string, @Body() body: NotificationSettingsPatch) {
    const { userId } = await this.access.require(cookie);
    if (!body) throw new BadRequestException();
    const ids = new Set(body.changes.flatMap(({ scope }) => (scope.portfolioId ? [scope.portfolioId] : [])));
    const portfolioId = ids.size === 1 ? [...ids][0] : undefined;
    return this.db.$transaction((tx) => notificationSettings(tx, userId, portfolioId, body));
  }
}

@Controller('api/notification-channels')
@UseGuards(AuthGuard)
export class NotificationChannelsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post(':channel/test')
  @HttpCode(202)
  async test(
    @Headers('cookie') cookie: string,
    @Param('channel') channel: string,
    @Body() body: { connectionId?: string },
  ) {
    const { userId } = await this.access.require(cookie);
    if (!body) throw new BadRequestException();
    if (channel !== 'telegram' || !botToken()) throw new NotFoundException();
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR NO KEY UPDATE`;
      const link = await tx.telegramAccount.findFirst({
        where: { userId, botState: 'OK', user: { status: 'ACTIVE' } },
      });
      if (!link || (body.connectionId && body.connectionId !== link.id)) throw new NotFoundException();
      if (
        await tx.telegramDelivery.findFirst({
          where: { userId, kind: 'test', createdAt: { gt: new Date(Date.now() - 60000) } },
        })
      )
        throw new HttpException('Повторите через минуту', 429);
      const { id } = await tx.telegramDelivery.create({
        data: {
          userId,
          chatId: link.chatId,
          kind: 'test',
          dedupeKey: 'test:' + userId + ':' + randomUUID(),
          text: 'Тестовое сообщение MintyFlow.',
        },
      });
      await recordAttempt(tx, {
        deliveryId: id,
        userId,
        channel: 'telegram',
        attempt: 1,
        status: 'pending',
        reason: null,
        at: new Date(),
      });
      return { id, status: 'pending' };
    });
  }
}
