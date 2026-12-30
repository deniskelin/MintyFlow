import { auditSecurity } from './security-notifications.js';
import { syncTelegram } from './telegram-preferences.js';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpException,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { tokenHash } from './access.js';
import { Database } from './database.js';
import { progressOf } from './core-adapters.js';
import { accountFor } from './operations.js';
import { clearOperationDeliveries } from './payment-assignments.js';
import { writePortfolio } from './portfolio-write.js';
import { accessible, writable } from './portfolio-access.js';
import { validInternalToken, telegramInternalToken } from './telegram-config.js';
import { matchesSource } from './telegram-snooze.js';
import {
  claimDeliveries,
  reserveDeliveries,
  prepareDelivery,
  generateDeliveries,
  recordDelivery,
} from './telegram-delivery.js';
import { todayIn } from './timezone.js';
import type {
  TelegramActionInput,
  TelegramIdentityInput,
  TelegramInternalLinkInput,
  TelegramInternalStatusInput,
  TelegramLoginConfirmInput,
  TelegramPollInput,
  TelegramResultInput,
} from '@mintyflow/contracts';

function digits(value: unknown, signed = false) {
  if (typeof value !== 'string' || !(signed ? /^-?\d{1,20}$/ : /^\d{1,20}$/).test(value))
    throw new BadRequestException();
  return value;
}

function nextDay(day: string) {
  return new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
}

@Controller('api/internal/telegram')
export class TelegramInternalController {
  constructor(private readonly db: Database) {}

  private guard(header: string | undefined) {
    if (!validInternalToken(header, telegramInternalToken())) throw new NotFoundException();
  }

  @Post('identity')
  @HttpCode(204)
  async identity(
    @Headers('x-mintyflow-internal') internal: string | undefined,
    @Body() input: TelegramIdentityInput,
  ) {
    this.guard(internal);
    const username = input.username.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{3,64}$/.test(username)) throw new BadRequestException();
    const botId = digits(input.botId);
    await this.db.telegramBotInfo.upsert({
      where: { id: 1 },
      create: { id: 1, username, botId },
      update: { username, botId },
    });
  }

  @Post('poll')
  @HttpCode(200)
  async poll(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() input: TelegramPollInput) {
    this.guard(internal);
    const raw = input.limit ?? 50;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 100) throw new BadRequestException();
    if (input.reservation) {
      const message = await prepareDelivery(this.db, input.reservation);
      return { messages: message ? [message] : [] };
    }
    await generateDeliveries(this.db);
    if (input.reserve) return { messages: [], reservations: await reserveDeliveries(this.db, raw) };
    return { messages: await claimDeliveries(this.db, raw) };
  }

  @Post('result')
  @HttpCode(204)
  async result(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() input: TelegramResultInput) {
    this.guard(internal);
    const id = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.id) ? input.id : '';
    if (!id || typeof input.ok !== 'boolean') throw new BadRequestException();
    await recordDelivery(this.db, input);
  }

  @Post('link')
  @HttpCode(200)
  async link(
    @Headers('x-mintyflow-internal') internal: string | undefined,
    @Body() input: TelegramInternalLinkInput,
  ) {
    this.guard(internal);
    const rawToken = /^[A-Za-z0-9_-]{20,100}$/.test(input.token) ? input.token : '';
    if (!rawToken) throw new BadRequestException();
    const telegramId = digits(input.telegramId);
    const chatId = digits(input.chatId, true);
    const username =
      typeof input.username === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(input.username.replace(/^@/, ''))
        ? input.username.replace(/^@/, '')
        : null;
    const firstName =
      typeof input.firstName === 'string' && input.firstName.trim() ? input.firstName.trim().slice(0, 128) : null;
    const hash = tokenHash(rawToken);
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      const [record] = await tx.$queryRaw<{ userId: string }[]>`
        SELECT "userId" FROM "TelegramLinkToken"
        WHERE "tokenHash" = ${hash} AND kind = 'LINK' AND "usedAt" IS NULL AND "expiresAt" > ${now}
        FOR UPDATE
      `;
      if (!record) return { ok: false, code: 'expired' };
      const owner = await tx.user.findUnique({
        where: { id: record.userId },
        select: { status: true, blockReason: true },
      });
      if (!owner) return { ok: false, code: 'expired' };
      if (owner.status === 'BLOCKED') return { ok: false, code: 'blocked', reason: owner.blockReason ?? '' };
      const byTelegram = await tx.telegramAccount.findUnique({ where: { telegramId } });
      if (byTelegram && byTelegram.userId !== record.userId) return { ok: false, code: 'taken' };
      if (chatId !== telegramId) throw new BadRequestException();
      const byUser = await tx.telegramAccount.findUnique({ where: { userId: record.userId } });
      const bot = { botState: 'OK' as const, lastBotError: null, lastBotCheckAt: now };
      if (byUser && byUser.telegramId !== telegramId) {
        await syncTelegram(tx, record.userId, 'reset');
        await tx.telegramSettings.deleteMany({ where: { userId: record.userId } });
        await tx.telegramSnooze.deleteMany({ where: { userId: record.userId } });
      }
      if (byUser) {
        await tx.telegramAccount.update({
          where: { userId: record.userId },
          data: { telegramId, chatId, username, firstName, lastSeenAt: now, ...bot },
        });
      } else {
        await tx.telegramAccount.create({
          data: { userId: record.userId, telegramId, chatId, username, firstName, lastSeenAt: now, ...bot },
        });
      }
      await tx.telegramLinkToken.update({
        where: { tokenHash: hash },
        data: { usedAt: now },
      });
      // После привязки прежние ссылки становятся недействительными.
      await tx.telegramLinkToken.deleteMany({ where: { userId: record.userId } });
      // Сообщения старому чату больше не отправляем.
      await tx.telegramDelivery.deleteMany({
        where: { userId: record.userId, status: { in: ['PENDING', 'RESERVED'] } },
      });
      await auditSecurity(tx, {
        actorId: record.userId,
        targetUserId: record.userId,
        category: 'telegram',
        action: 'telegram.link',
        metadata: { telegramId },
      });
      return { ok: true };
    });
  }

  @Post('login/confirm')
  @HttpCode(200)
  async confirmLogin(
    @Headers('x-mintyflow-internal') internal: string | undefined,
    @Body() input: TelegramLoginConfirmInput,
  ) {
    this.guard(internal);
    const rawToken = /^[A-Za-z0-9_-]{20,100}$/.test(input.token) ? input.token : '';
    if (!rawToken) throw new BadRequestException();
    const telegramId = digits(input.telegramId);
    const hash = tokenHash(rawToken);
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      const [request] = await tx.$queryRaw<{ status: string; expiresAt: Date }[]>`
        SELECT status, "expiresAt" FROM "TelegramLoginRequest"
        WHERE "tokenHash" = ${hash}
        FOR UPDATE
      `;
      if (!request || request.status !== 'PENDING' || request.expiresAt <= now)
        return { ok: false, code: 'expired' };
      const account = await tx.telegramAccount.findUnique({ where: { telegramId } });
      if (!account) return { ok: false, code: 'not_linked' };
      const owner = await tx.user.findUnique({
        where: { id: account.userId },
        select: { status: true, blockReason: true },
      });
      if (!owner) return { ok: false, code: 'expired' };
      if (owner.status === 'BLOCKED') {
        await tx.telegramLoginRequest.update({
          where: { tokenHash: hash },
          data: { status: 'BLOCKED', userId: account.userId, approvedAt: now },
        });
        return { ok: false, code: 'blocked', reason: owner.blockReason ?? '' };
      }
      await tx.telegramAccount.update({
        where: { telegramId },
        data: { lastSeenAt: now, botState: 'OK', lastBotError: null, lastBotCheckAt: now },
      });
      await tx.telegramLoginRequest.update({
        where: { tokenHash: hash },
        data: { status: 'APPROVED', userId: account.userId, approvedAt: now },
      });
      return { ok: true };
    });
  }

  @Post('action')
  @HttpCode(200)
  async action(@Headers('x-mintyflow-internal') internal: string | undefined, @Body() input: TelegramActionInput) {
    this.guard(internal);
    const telegramId = digits(input.telegramId);
    const deliveryId = input.deliveryId;
    const action = input.action;
    if (!deliveryId || (action !== 'CONFIRM' && action !== 'SNOOZE')) throw new BadRequestException();
    const account = await this.db.telegramAccount.findUnique({ where: { telegramId } });
    if (!account) return { ok: false, message: 'Telegram ещё не привязан к аккаунту MintyFlow.' };
    const delivery = await this.db.telegramDelivery.findFirst({
      where: {
        id: deliveryId,
        userId: account.userId,
        chatId: account.chatId,
        status: { in: ['SENT', 'SENDING'] },
        NOT: { dedupeKey: { startsWith: 'snoozed:' } },
      },
    });
    if (!delivery) return { ok: false, message: 'Уведомление уже обработано или устарело.' };
    const user = await this.db.user.findUnique({
      where: { id: account.userId },
      select: { timezone: true, status: true, blockReason: true },
    });
    if (user?.status === 'BLOCKED') {
      return {
        ok: false,
        message: `Аккаунт заблокирован администратором.${user.blockReason ? ` Причина: ${user.blockReason}` : ''}`,
      };
    }
    const day = todayIn(user?.timezone ?? 'Europe/Moscow', new Date());
    if (action === 'SNOOZE') {
      if (!user || !delivery.portfolioId || ['test', 'ownership', 'roleChanged'].includes(delivery.kind))
        return { ok: false, message: 'Напоминание недоступно.' };
      const until = nextDay(day);
      const success = await this.db.$transaction(async (tx) => {
        const { userId } = account;
        const portfolio = await tx.portfolio.findFirst({
          where: { id: delivery.portfolioId!, ...accessible(userId), archived: false },
        });
        if (!portfolio) return false;
        if (delivery.operationId) {
          const op = await tx.operation.findFirst({
            where: {
              id: delivery.operationId,
              portfolioId: portfolio.id,
              suspended: false,
              purgeAt: null,
              cancelled: false,
              closed: false,
            },
            include: { payments: true },
          });
          if (
            !op ||
            progressOf(op).outstanding <= 0n ||
            (delivery.dedupeKey.startsWith('payer:') && op.payerId !== userId)
          )
            return false;
        }
        const updated = await tx.telegramDelivery.updateMany({
          where: { id: delivery.id, dedupeKey: delivery.dedupeKey },
          data: { dedupeKey: 'snoozed:' + delivery.id, confirmable: false, status: 'SENT', lockedUntil: null },
        });
        if (!updated.count) return false;
        await tx.telegramSnooze.upsert({
          where: { userId_dedupeKey: { userId, dedupeKey: delivery.dedupeKey } },
          create: { userId, dedupeKey: delivery.dedupeKey, until },
          update: { until },
        });
        const [date] = await tx.$queryRaw<
          { wake: Date }[]
        >`SELECT ${until}::date::timestamp AT TIME ZONE ${user.timezone} AS wake`;
        const cards = await tx.notification.findMany({
          where: { userId, portfolioId: portfolio.id, status: 'active' },
        });
        for (const card of cards)
          if (matchesSource(card, delivery.dedupeKey))
            await tx.notification.updateMany({
              where: { id: card.id, status: 'active' },
              data: { placement: 'snoozed', snoozedUntil: date!.wake, version: { increment: 1 } },
            });
        return true;
      });
      if (!success) return { ok: false, message: 'Уведомление уже обработано или устарело.' };
      return { ok: true, message: 'Напомним об этом завтра.' };
    }
    if (!delivery.confirmable || !delivery.operationId || !delivery.portfolioId)
      return { ok: false, message: 'Эту операцию нельзя подтвердить из Telegram. Откройте её в приложении.' };
    const portfolioId = delivery.portfolioId;
    const operationId = delivery.operationId;
    try {
      return await writePortfolio({
        db: this.db,
        actorId: account.userId,
        mutate: async (tx, write) => {
          await writable(tx, portfolioId, account.userId);
          const operation = await tx.operation.findFirst({
            where: { id: operationId, portfolioId, suspended: false, purgeAt: null },
            include: { payments: true },
          });
          if (!operation) {
            write.declareNoAudit();
            return { ok: false, message: 'Операция не найдена. Откройте приложение.' };
          }
          if (delivery.dedupeKey.startsWith('payer:') && operation.payerId !== account.userId) {
            write.declareNoAudit();
            return { ok: false, message: 'Ответственный изменился.' };
          }
          if (operation.cancelled) {
            write.declareNoAudit();
            return { ok: false, message: 'Операция отменена. Откройте приложение.' };
          }
          if (operation.closed) {
            write.declareNoAudit();
            return { ok: false, message: 'Операция уже выполнена.' };
          }
          if (
            operation.group ||
            operation.creditKey ||
            !operation.accountId ||
            (operation.kind !== 'INCOME' && operation.kind !== 'EXPENSE')
          ) {
            write.declareNoAudit();
            return {
              ok: false,
              message: 'Подтвердите операцию в приложении — для неё нужны дополнительные данные.',
            };
          }
          const { outstanding } = progressOf(operation);
          if (outstanding <= 0n) {
            write.declareNoAudit();
            return { ok: false, message: 'Операция уже выполнена.' };
          }
          const accountId = await accountFor(
            tx,
            portfolioId,
            { accountId: operation.accountId, date: day, amount: String(outstanding) },
            operation.kind,
            true,
          );
          if (!accountId) {
            write.declareNoAudit();
            return { ok: false, message: 'Не удалось определить счёт операции.' };
          }
          await tx.operation.update({
            where: { id: operation.id },
            data: {
              closed: true,
              payments: {
                create: { authorId: account.userId, accountId, date: day, amount: outstanding },
              },
            },
          });
          await clearOperationDeliveries(tx, [operation.id]);
          write.declareAudit({
            category: 'operations',
            action: 'operation.confirm',
            entityId: operation.id,
          });
          return {
            ok: true,
            message: 'Подтверждено.',
          };
        },
      });
    } catch (error) {
      if (error instanceof ForbiddenException)
        return { ok: false, message: 'Недостаточно прав для подтверждения в этом портфеле.' };
      if (error instanceof HttpException)
        return { ok: false, message: 'Не удалось подтвердить операцию. Проверьте счёт и остаток в приложении.' };
      throw error;
    }
  }

  @Post('status')
  @HttpCode(200)
  async status(
    @Headers('x-mintyflow-internal') internal: string | undefined,
    @Body() input: TelegramInternalStatusInput,
  ) {
    this.guard(internal);
    const telegramId = digits(input.telegramId);
    const account = await this.db.telegramAccount.findUnique({
      where: { telegramId },
      include: {
        user: { select: { email: true, status: true, blockReason: true, telegramSettings: true } },
      },
    });
    if (!account) return { linked: false };
    const now = new Date();
    await this.db.telegramAccount.update({
      where: { telegramId },
      data: { lastSeenAt: now, botState: 'OK', lastBotError: null, lastBotCheckAt: now },
    });
    return {
      linked: true,
      blocked: account.user.status === 'BLOCKED',
      ...(account.user.status === 'BLOCKED' ? { blockReason: account.user.blockReason ?? '' } : {}),
      label: account.user.email ?? (account.username ? `@${account.username}` : 'Telegram'),
      notificationsEnabled: account.user.telegramSettings?.enabled ?? false,
    };
  }
}
