import { auditSecurity } from './security-notifications.js';
import { syncTelegram } from './telegram-preferences.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { audit } from './audit.js';
import { Access, AuthGuard, tokenHash } from './access.js';
import { Database } from './database.js';
import { accessible } from './portfolio-access.js';
import { Portfolio, PortfolioRead, type ReadPortfolioRequest } from './portfolio-request.js';
import {
  botToken,
  botUsername,
  defaultNotificationEvents,
  linkTokenTtlMs,
  mergeEvents,
  parseEventsInput,
  validClock,
} from './telegram-config.js';
import { validTimezone } from './timezone.js';
import type { ConfirmBody, TelegramPortfolioSettingsInput, TelegramSettingsInput } from '@mintyflow/contracts';

function eventsOverrides(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  return Object.keys(raw).some((key) => {
    const item = (raw as { [key: string]: unknown })[key];
    return !!item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length > 0;
  });
}

async function settingsView(db: Database, userId: string) {
  const [account, settings, user, portfolios, overrides, failed, lastFailed] = await Promise.all([
    db.telegramAccount.findUnique({ where: { userId } }),
    db.telegramSettings.findUnique({ where: { userId } }),
    db.user.findUnique({ where: { id: userId }, select: { timezone: true } }),
    db.portfolio.findMany({
      where: { ...accessible(userId), archived: false },
      select: { id: true, name: true, ownerId: true, members: { where: { userId }, select: { role: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    db.telegramPortfolioSettings.findMany({ where: { userId } }),
    db.telegramDelivery.count({ where: { userId, status: { in: ['FAILED', 'UNKNOWN'] }, error: { not: null } } }),
    db.telegramDelivery.findFirst({
      where: { userId, status: { in: ['FAILED', 'UNKNOWN'] }, error: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { error: true, createdAt: true },
    }),
  ]);
  const username = await botUsername(db);
  return {
    available: !!botToken(),
    botUsername: username,
    account: account
      ? {
          telegramId: account.telegramId,
          username: account.username,
          firstName: account.firstName,
          linkedAt: account.linkedAt,
        }
      : null,
    delivery: {
      failed,
      lastError: lastFailed?.error ?? null,
      lastFailedAt: lastFailed?.createdAt ?? null,
    },
    settings: {
      enabled: settings?.enabled ?? false,
      quietStart: settings?.quietStart ?? null,
      quietEnd: settings?.quietEnd ?? null,
      timezone: user?.timezone ?? 'Europe/Moscow',
      events: mergeEvents(settings?.events),
    },
    eventDefaults: defaultNotificationEvents,
    portfolios: portfolios.map((portfolio) => {
      const override = overrides.find((item) => item.portfolioId === portfolio.id);
      return {
        id: portfolio.id,
        name: portfolio.name,
        role: portfolio.ownerId === userId ? 'OWNER' : (portfolio.members[0]?.role ?? 'VIEWER'),
        enabled: override?.enabled ?? true,
        custom: override ? eventsOverrides(override.events) : false,
        events: mergeEvents(settings?.events, override?.events),
      };
    }),
  };
}

@Controller('api/telegram')
@UseGuards(AuthGuard)
export class TelegramController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get('config')
  async config() {
    return { enabled: !!botToken(), botUsername: await botUsername(this.db) };
  }

  @Get()
  async get(@Headers('cookie') cookie: string) {
    const { userId } = await this.access.require(cookie);
    return settingsView(this.db, userId);
  }

  @Post('link-token')
  async linkToken(@Headers('cookie') cookie: string) {
    const { userId } = await this.access.require(cookie);
    this.access.limit('telegram-link:' + userId);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + linkTokenTtlMs());
    await this.db.$transaction(async (tx) => {
      await tx.telegramLinkToken.deleteMany({ where: { userId } });
      await tx.telegramLinkToken.create({
        data: { tokenHash: tokenHash(token), userId, kind: 'LINK', expiresAt },
      });
      await audit(tx, {
        actorId: userId,
        targetUserId: userId,
        category: 'telegram',
        action: 'telegram.link.request',
      });
    });
    const username = await botUsername(this.db);
    return {
      token,
      expiresAt,
      botUsername: username,
      deepLink: username ? `https://t.me/${username}?start=link_${token}` : null,
    };
  }

  @Post('unlink')
  @HttpCode(204)
  async unlink(@Headers('cookie') cookie: string, @Body() body: ConfirmBody) {
    const session = await this.access.confirm(cookie, body);
    if (!session.user.passwordHash)
      throw new ConflictException('Сначала задайте email и пароль, чтобы не потерять доступ к аккаунту.');
    await this.db.$transaction(async (tx) => {
      await syncTelegram(tx, session.userId, 'reset');
      const removed = await tx.telegramAccount.deleteMany({ where: { userId: session.userId } });
      await tx.telegramDelivery.deleteMany({ where: { userId: session.userId } });
      await tx.telegramSnooze.deleteMany({ where: { userId: session.userId } });
      await tx.telegramLinkToken.deleteMany({ where: { userId: session.userId } });
      await tx.telegramSettings.deleteMany({ where: { userId: session.userId } });
      await auditSecurity(
        tx,
        {
          actorId: session.userId,
          targetUserId: session.userId,
          category: 'telegram',
          action: 'telegram.unlink',
        },
        removed.count > 0,
      );
    });
  }

  @Post('settings')
  @HttpCode(204)
  async saveSettings(@Headers('cookie') cookie: string, @Body() input: TelegramSettingsInput) {
    const { userId, user } = await this.access.require(cookie);
    const current = await this.db.telegramSettings.findUnique({ where: { userId } });
    const enabled = input.enabled === undefined ? (current?.enabled ?? false) : input.enabled;
    if (typeof enabled !== 'boolean') throw new BadRequestException('Некорректный переключатель уведомлений.');
    const quietStart = 'quietStart' in input ? validClock(input.quietStart) : (current?.quietStart ?? null);
    const quietEnd = 'quietEnd' in input ? validClock(input.quietEnd) : (current?.quietEnd ?? null);
    if (!!quietStart !== !!quietEnd)
      throw new BadRequestException('Укажите и начало, и конец тихих часов, либо очистите оба поля.');
    const timezone = 'timezone' in input ? validTimezone(input.timezone) : user.timezone;
    const events = input.events === undefined ? (current?.events ?? {}) : parseEventsInput(input.events);
    // Пустой ввод событий очищает сохранённые переопределения.
    const data = {
      enabled,
      quietStart,
      quietEnd,
      events: Object.keys(events).length ? events : {},
    };
    await this.db.$transaction(async (tx) => {
      await tx.telegramSettings.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
      });
      if (timezone !== user.timezone) await tx.user.update({ where: { id: userId }, data: { timezone } });
      await syncTelegram(tx, userId, 'account');
      if (!enabled)
        await tx.telegramDelivery.updateMany({
          where: { userId, status: { in: ['PENDING', 'RESERVED'] }, kind: { not: 'test' } },
          data: { status: 'CANCELLED' },
        });
      await audit(tx, {
        actorId: userId,
        targetUserId: userId,
        category: 'telegram',
        action: 'telegram.settings',
        metadata: { enabled },
      });
    });
  }

  @Post('portfolios/:id')
  @HttpCode(204)
  @PortfolioRead()
  async savePortfolio(@Portfolio() ctx: ReadPortfolioRequest, @Body() input: TelegramPortfolioSettingsInput) {
    const { userId, portfolioId } = ctx;
    if (ctx.archived) throw new NotFoundException();
    const current = await this.db.telegramPortfolioSettings.findUnique({
      where: { userId_portfolioId: { userId, portfolioId } },
    });
    const enabled = input.enabled === undefined ? (current?.enabled ?? true) : input.enabled;
    if (typeof enabled !== 'boolean') throw new BadRequestException('Некорректный переключатель уведомлений.');
    let events = current?.events ?? {};
    if (input.custom === false) events = {};
    else if (input.events !== undefined) events = parseEventsInput(input.events);
    await this.db.$transaction(async (tx) => {
      await tx.telegramPortfolioSettings.upsert({
        where: { userId_portfolioId: { userId, portfolioId } },
        create: { userId, portfolioId, enabled, events },
        update: { enabled, events },
      });
      await syncTelegram(tx, userId, { portfolioId });
      if (!enabled)
        await tx.telegramDelivery.updateMany({
          where: { userId, portfolioId, status: { in: ['PENDING', 'RESERVED'] } },
          data: { status: 'CANCELLED' },
        });
      await audit(tx, {
        actorId: userId,
        targetUserId: userId,
        category: 'telegram',
        action: 'telegram.portfolio_settings',
        portfolioIds: [portfolioId],
        entityId: portfolioId,
        metadata: { enabled, custom: input.custom === true },
      });
    });
  }
}
