import { notificationCategories } from '@mintyflow/contracts';
import { notifyMember } from '../../src/membership-notifications.js';
import { randomUUID } from 'node:crypto';
import { test, expect, vi } from 'vitest';
import { Database } from '../../src/database.js';
import { migrateTelegram, preferencesSchema } from '../../src/telegram-preferences.js';
import { notificationRules } from '../../src/notification-rules.js';
import { notificationSettings } from '../../src/notification-settings.js';
import { mergeEvents } from '../../src/telegram-config.js';
import {
  generateDeliveries,
  reserveDeliveries,
  prepareDelivery,
  recordDelivery,
} from '../../src/telegram-delivery.js';
import { financialRules } from '../../src/financial-notification-rules.js';
import { recalculateFinancialNotifications } from '../../src/financial-notifications.js';
import { command } from '../../src/notification-center.js';

export function telegramBridgeTests() {
  test('03,04,08–11,14: перенос Telegram, сравнение без отправки, откат, конкуренция и потерянный ответ', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'mock');
    vi.stubEnv('TEST_PLANNING_DATE', '2026-12-12');
    const db = new Database();
    const chatId = randomUUID();
    const { id: userId } = await db.user.create({
      data: {
        timezone: 'UTC',
        telegramAccount: {
          create: { telegramId: chatId, chatId, botState: 'OK', linkedAt: new Date('2026-12-11T12:00:00Z') },
        },
      },
    });
    const { id: portfolioId } = await db.portfolio.create({
      data: { ownerId: userId, name: 'Секрет', color: '#123456' },
    });
    const where = { userId, portfolioId };
    const at = (time: string) => new Date('2026-12-12T' + time + ':00Z');
    const now = at('08:00');
    const state = () => db.notificationSettings.findUniqueOrThrow({ where: { userId } });
    const settings = await db.telegramSettings.create({
      data: {
        userId,
        enabled: true,
        quietStart: '22:00',
        quietEnd: '08:00',
        events: { upcoming: { daysBefore: 2 }, credit: { enabled: false }, cashGap: { enabled: false } },
      },
    });
    const override = await db.telegramPortfolioSettings.create({
      data: { ...where, events: { upcoming: { daysBefore: 5 } } },
    });
    try {
      const account = await db.account.create({
        data: {
          name: 'Карта',
          opening: '2026-12-01',
          balance: 900000n,
          type: { create: { portfolioId, base: 'DEBIT' } },
        },
      });
      const due = '2026-12-16';
      const operation = await db.operation.create({
        data: {
          portfolioId,
          accountId: account.id,
          name: 'Секрет',
          comment: '',
          kind: 'EXPENSE',
          due,
          planned: due,
          amount: 600000n,
          payerId: userId,
        },
      });
      const key = ['payer', 'upcoming', userId, portfolioId, operation.id, due, 0].join(':');
      await db.telegramSnooze.create({ data: { userId, dedupeKey: key, until: '2026-12-13' } });
      await migrateTelegram(db);
      const first = await state();
      await migrateTelegram(db);
      expect(await state()).toEqual(first);
      const preferences = preferencesSchema.parse(first.preferences);
      for (const local of [false, true]) {
        const old = mergeEvents(settings.events, local ? override.events : {});
        const { resolve } = notificationRules({
          preferences,
          now,
          timezone: 'UTC',
          telegram: { connected: true, available: true },
          ...(local && { portfolioId }),
        });
        for (const type of Object.keys(old) as (keyof typeof old)[])
          expect(resolve(type, 'telegram').mode === 'immediate').toBe(old[type].enabled);
        expect(resolve('upcoming', 'telegram').values.daysBefore).toBe(old.upcoming.daysBefore);
        for (const type of Object.keys(notificationCategories) as (keyof typeof notificationCategories)[]) {
          if (!(type in old)) expect(resolve(type, 'telegram').mode, type).toBe('off');
        }
      }
      const generate = (time = now) => generateDeliveries(db, time, userId);
      const reserve = (time = now) => reserveDeliveries(db, 10, time, userId);
      const rows = () => db.telegramDelivery.findMany({ where: { userId } });
      await generate();
      expect(await rows()).toEqual([]);
      await db.$transaction((tx) =>
        recalculateFinancialNotifications(tx, {
          portfolioId,
          now,
          rulesFor: () => financialRules({ preferences: [], timezone: 'UTC', now }),
        }),
      );
      const card = await db.notification.findFirstOrThrow({ where: { ...where, operationId: operation.id } });
      expect(card.snoozedUntil).toEqual(new Date('2026-12-13T00:00:00Z'));
      const act = (action: 'restore' | 'snooze', version: number) =>
        db.$transaction((tx) =>
          command(
            tx,
            userId,
            'UTC',
            {
              requestId: randomUUID(),
              targets: { items: [{ id: card.id, version }] },
              ...(action === 'restore'
                ? { command: 'restore' }
                : { command: 'snooze', until: at('09:00').toISOString() }),
            },
            now,
          ),
        );
      await act('restore', card.version);
      await generate(at('07:59'));
      await generate(at('22:00'));
      expect(await rows()).toEqual([]);
      await generate();
      const [row] = await rows();
      expect(row?.dedupeKey).toBe(key);
      const concurrent = (await Promise.all([reserve(), reserve()])).flat();
      expect(concurrent).toHaveLength(1);
      const [replacement] = await reserve(at('08:03'));
      expect(await prepareDelivery(db, concurrent[0]!, at('08:03'))).toBeUndefined();
      const send = (token: string, time: Date) => prepareDelivery(db, token, time);
      const message = await send(replacement!, at('08:03'));
      expect(message).toMatchObject({
        portfolioId: null,
        operationId: null,
        text: 'В MintyFlow есть важное уведомление',
        confirmable: false,
      });
      await recordDelivery(db, { id: row!.id, reservation: replacement!, ok: false, retryAfter: 90 }, at('08:03'));
      expect(await reserve(at('08:04'))).toHaveLength(0);
      const [retry] = await reserve(at('08:05'));
      await send(retry!, at('08:05'));
      await recordDelivery(db, { id: row!.id, reservation: replacement!, ok: true });
      expect((await rows())[0]?.status).toBe('SENDING');
      await recordDelivery(db, { id: row!.id, reservation: retry!, ok: true }, at('08:05'));
      expect(
        await db.deliveryAttempt.findMany({
          where: { userId, deliveryId: row!.id },
          orderBy: { attempt: 'asc' },
          select: { status: true, reason: true },
        }),
      ).toEqual([
        { status: 'failed', reason: 'retry' },
        { status: 'accepted', reason: null },
      ]);
      await generate(at('21:59'));
      expect(await reserve(at('21:59'))).toHaveLength(0);
      await act('snooze', card.version + 1);
      await generate(at('08:59'));
      expect(await reserve(at('08:59'))).toHaveLength(0);
      await generate(at('09:00'));
      const [wake] = await reserve(at('09:00'));
      expect(await send(wake!, at('09:00'))).toBeDefined();
      expect(await reserve(at('09:03'))).toHaveLength(0);
      expect((await rows()).find((r) => r.dedupeKey === key)?.status).toBe('UNKNOWN');
      const save = async (enabled: boolean) => {
        const { version } = await state();
        return db.$transaction((tx) =>
          notificationSettings(tx, userId, portfolioId, {
            version,
            changes: [{ scope: { channel: 'telegram' }, values: { enabled } }],
          }),
        );
      };
      await save(false);
      expect((await db.telegramSettings.findUniqueOrThrow({ where: { userId } })).enabled).toBe(false);
      expect(
        mergeEvents((await db.telegramSettings.findUniqueOrThrow({ where: { userId } })).events).upcoming.enabled,
      ).toBe(true);
      await save(true);
      await migrateTelegram(db);
      await generate(at('10:00'));
      expect(await reserve(at('10:00'))).toHaveLength(0);
      expect(await db.telegramSettings.findUnique({ where: { userId } })).toMatchObject({
        enabled: true,
        quietStart: '22:00',
        quietEnd: '08:00',
      });
      await db.payment.create({
        data: {
          operationId: operation.id,
          amount: 200000n,
          accountId: account.id,
          date: '2026-12-12',
          authorId: userId,
        },
      });
      await generate(at('21:59'));
      const [night] = await reserve(at('21:59'));
      expect(await send(night!, at('22:00'))).toBeUndefined();
      await db.operation.update({ where: { id: operation.id }, data: { closed: true } });
      const morning = new Date('2026-12-13T08:00:00Z');
      const [paid] = await reserve(morning);
      expect(await send(paid!, morning)).toBeUndefined();
      const reset = await db.$transaction(async (tx) => {
        const { version } = await tx.notificationSettings.findUniqueOrThrow({ where: { userId } });
        return notificationSettings(tx, userId, portfolioId, {
          version,
          changes: [
            { scope: { portfolioId, type: 'upcoming', channel: 'telegram' }, values: { daysBefore: null } },
          ],
        });
      });
      expect(
        reset.effective.find((r) => r.type === 'upcoming' && r.channel === 'telegram')?.values.daysBefore,
      ).toBe(2);
      expect(await db.telegramPortfolioSettings.count({ where })).toBe(0);
      // После отключения центра приглашение всё равно идёт по явной внешней подписке.
      await db.$transaction(async (tx) => {
        const { version } = await tx.notificationSettings.findUniqueOrThrow({ where: { userId } });
        await notificationSettings(tx, userId, portfolioId, {
          version,
          changes: [
            { scope: { channel: 'telegram', type: 'invitation' }, values: { mode: 'immediate' } },
            { scope: { channel: 'center', type: 'invitation' }, values: { mode: 'off' } },
          ],
        });
        const invitation = await tx.invitation.create({
          data: { portfolioId, recipientId: userId, role: 'VIEWER', expiresAt: morning, tokenHash: randomUUID() },
        });
        // Проверка возраста события и планирование работают в одних тестовых сутках.
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
        try {
          await notifyMember(tx, userId, { type: 'invitation', id: invitation.id, expiresAt: morning }, now);
        } finally {
          clock.mockRestore();
        }
        await tx.invitation.delete({ where: { id: invitation.id } });
      });
      const [revoked] = await reserve();
      expect(revoked).toBeDefined();
      expect(await send(revoked!, now)).toBeUndefined();

      const test = await db.telegramDelivery.create({
        data: { userId, chatId, kind: 'test', dedupeKey: randomUUID(), text: 'Проверка' },
      });
      let time = now;
      for (const minutes of [1, 5, 30, 0]) {
        const [reservation] = await reserve(time);
        expect((await send(reservation!, time))?.id).toBe(test.id);
        await recordDelivery(
          db,
          { id: test.id, reservation: reservation!, ok: false, error: 'private detail' },
          time,
        );
        const result = await db.telegramDelivery.findUniqueOrThrow({ where: { id: test.id } });
        expect(result.error).not.toContain('private detail');
        time = new Date(time.getTime() + minutes * 60000);
        expect(result.nextAttemptAt).toEqual(minutes ? time : null);
        expect(result.status).toBe(minutes ? 'PENDING' : 'FAILED');
      }
      expect(await reserve(time)).toHaveLength(0);
      // Старый обработчик рассматривает только PENDING и просроченные SENDING.
      expect(await db.telegramDelivery.count({ where: { userId, status: { in: ['PENDING', 'SENDING'] } } })).toBe(
        0,
      );
    } finally {
      await db.telegramDelivery.deleteMany({ where: { userId } });
      await db.portfolio.delete({ where: { id: portfolioId } });
      await db.user.delete({ where: { id: userId } });
      await db.$disconnect();
      vi.unstubAllEnvs();
    }
  });
}
