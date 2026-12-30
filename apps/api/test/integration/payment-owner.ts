import { allowTelegramDetails } from './telegram-details.js';
import { createHmac, randomUUID } from 'node:crypto';
import {
  historyRowListSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  registerResponseSchema,
  sessionSchema,
  telegramInternalLinkResponseSchema,
  telegramLinkTokenSchema,
  telegramPollResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, internalOrigin, json, origin, post } from './http';
import { withTestDatabase } from './database';

const password = 'MintyFlow payment owner fixture 2026';
const internalSecret = 'test-telegram-internal-secret';

function internal(path: string, body: object = {}) {
  return fetch(internalOrigin + '/api/internal/telegram/' + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mintyflow-internal': createHmac('sha256', internalSecret)
        .update('mintyflow:telegram-internal')
        .digest('hex'),
    },
    body: JSON.stringify(body),
  });
}

function sessionCookie(response: Response) {
  const raw = response.headers.get('set-cookie');
  expect(raw).toBeTruthy();
  return raw!.split(';')[0]!;
}

function telegramCall(cookie: string, path = '', data?: object) {
  return fetch(origin + '/api/telegram' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin, cookie, ...(data ? { 'content-type': 'application/json' } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
}

async function register(inviter: string, portfolioId: string, role: string, email: string) {
  const invite = await json(await api(inviter, '/' + portfolioId + '/invitations', { role }), invitationResponse);
  const response = await post('/api/auth/register', { email, password, invite: invite.token });
  expect(response.status).toBe(201);
  const { user } = await json(response, registerResponseSchema);
  return { cookie: sessionCookie(response), user, email };
}

async function linkTelegram(cookie: string, base: number) {
  const link = await json(await telegramCall(cookie, '/link-token', {}), telegramLinkTokenSchema);
  const telegramId = String(base + Math.floor(Math.random() * 99999999));
  const chatId = telegramId;
  expect(
    await json(
      await internal('link', { token: link.token, telegramId, chatId, username: 'payer_' + telegramId }),
      telegramInternalLinkResponseSchema,
    ),
  ).toEqual({ ok: true });
  expect(
    (
      await telegramCall(cookie, '/settings', {
        enabled: true,
        timezone: 'Europe/Moscow',
        quietStart: null,
        quietEnd: null,
        events: {
          upcoming: { enabled: true, daysBefore: 2 },
          overdue: { enabled: true },
          cashGap: { enabled: false },
          credit: { enabled: false },
        },
      })
    ).status,
  ).toBe(204);
  await allowTelegramDetails(cookie);
  return { chatId, telegramId };
}

async function pendingCount(operationId: string) {
  return withTestDatabase(async (pool) => {
    const result = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM "TelegramDelivery" WHERE "operationId" = $1 AND status <> \'SENT\'',
      [operationId],
    );
    return Number(result.rows[0]?.count ?? 0);
  });
}

export function paymentOwnerTests(adminCookie: () => string) {
  test('payment owner assignment enforces roles, follows partial payments and preserves history authors', async () => {
    const admin = adminCookie();
    const suffix = randomUUID().slice(0, 8);
    const hub = await json(await api(admin, '', { name: 'Платежи ' + suffix }), portfolioPresentSchema);
    const anna = await register(admin, hub.id, 'MANAGER', `anna-${suffix}@family.test`);
    const boris = await register(admin, hub.id, 'MANAGER', `boris-${suffix}@family.test`);
    const vera = await register(admin, hub.id, 'VIEWER', `vera-${suffix}@family.test`);
    const other = await json(await api(admin, '', { name: 'Чужой ' + suffix }), portfolioPresentSchema);
    const outsider = await register(admin, other.id, 'MANAGER', `outsider-${suffix}@family.test`);
    const debitType = hub.types.find((type) => type.base === 'DEBIT')!;
    expect(
      (
        await api(admin, '/' + hub.id + '/accounts', {
          name: 'Кошелёк',
          typeId: debitType.id,
          opening: '2026-12-01',
          balance: '10000000',
          limit: '0',
        })
      ).status,
    ).toBe(200);
    const state = async (cookie: string, date = '2026-12-21') =>
      (await json(await api(cookie, '?date=' + date + '&today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (portfolio) => portfolio.id === hub.id,
      )!;
    const accountId = (await state(admin)).accounts.find((account) => account.name === 'Кошелёк')!.id;
    const adminId = (
      await json(await fetch(origin + '/api/auth/session', { headers: { cookie: admin } }), sessionSchema)
    ).user!.id;

    // Список ответственных видят все участники, но только владелец и управляющие могут платить.
    for (const member of [admin, anna.cookie, boris.cookie, vera.cookie]) {
      const portfolio = await state(member);
      expect(portfolio.payers?.map((payer) => payer.id).sort()).toEqual(
        [adminId, anna.user.id, boris.user.id].sort(),
      );
    }
    expect((await state(anna.cookie)).payers?.some((payer) => payer.name === anna.email)).toBe(true);

    const operations = '/' + hub.id + '/operations';
    const plan = await json(
      await api(admin, operations, {
        name: 'Коммуналка',
        kind: 'EXPENSE',
        amount: '600000',
        date: '2026-12-20',
        accountId,
        payerId: anna.user.id,
      }),
      idResponse,
    );
    const planned = (await state(anna.cookie)).rows.find((row) => row.id === plan.id && !row.actual)!;
    expect(planned).toMatchObject({ payerId: anna.user.id, kind: 'EXPENSE', actual: false });
    expect((await state(vera.cookie)).rows.find((row) => row.id === plan.id)!.payerId).toBe(anna.user.id);

    // Наблюдатель и посторонний не могут быть ответственными; доход и выполненный расход тоже отклоняются.
    expect(
      (
        await api(admin, operations, {
          name: 'Наблюдатель',
          kind: 'EXPENSE',
          amount: '1000',
          date: '2026-12-20',
          payerId: vera.user.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(admin, operations, {
          name: 'Посторонний',
          kind: 'EXPENSE',
          amount: '1000',
          date: '2026-12-20',
          payerId: outsider.user.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(admin, operations, {
          name: 'Доход',
          kind: 'INCOME',
          amount: '1000',
          date: '2026-12-20',
          payerId: anna.user.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(admin, operations, {
          name: 'Факт',
          kind: 'EXPENSE',
          amount: '1000',
          date: '2026-12-20',
          accountId,
          done: true,
          payerId: anna.user.id,
        })
      ).status,
    ).toBe(400);

    // Назначать может владелец или управляющий, но не наблюдатель и не посторонний.
    const payerPath = operations + '/' + plan.id + '/payer';
    expect((await api(anna.cookie, payerPath, { payerId: boris.user.id })).status).toBe(204);
    expect((await state(admin)).rows.find((row) => row.id === plan.id)!.payerId).toBe(boris.user.id);
    expect((await api(vera.cookie, payerPath, { payerId: anna.user.id })).status).toBe(403);
    expect((await api(outsider.cookie, payerPath, { payerId: anna.user.id })).status).toBe(404);
    expect((await api(boris.cookie, payerPath, { payerId: vera.user.id })).status).toBe(400);
    expect((await api(admin, payerPath, { payerId: anna.user.id })).status).toBe(204);

    // Смена роли на наблюдателя снимает назначение, возврат роли позволяет назначить снова.
    expect((await api(admin, '/' + hub.id + '/members/' + anna.user.id, { action: 'VIEWER' })).status).toBe(204);
    expect((await state(admin)).rows.find((row) => row.id === plan.id)!.payerId).toBeNull();
    expect((await state(anna.cookie)).role).toBe('VIEWER');
    expect((await api(anna.cookie, payerPath, { payerId: anna.user.id })).status).toBe(403);
    expect((await api(admin, '/' + hub.id + '/members/' + anna.user.id, { action: 'MANAGER' })).status).toBe(204);
    expect((await api(admin, payerPath, { payerId: anna.user.id })).status).toBe(204);

    // Частичная оплата Борисом оставляет в плане открытый остаток 4 000 ₽ и ответственного Анну.
    expect(
      (
        await api(boris.cookie, operations + '/' + plan.id + '/confirm', {
          date: '2026-12-12',
          amount: '200000',
          accountId,
          expectedPaid: '0',
          remainder: 'KEEP',
        })
      ).status,
    ).toBe(204);
    const afterPartial = (await state(anna.cookie)).rows.filter((row) => row.id === plan.id);
    expect(afterPartial).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ actual: true, delta: '-200000', paid: '200000', outstanding: '400000' }),
        expect.objectContaining({ actual: false, delta: '-400000', paid: '200000', outstanding: '400000' }),
      ]),
    );
    expect(afterPartial.filter((row) => !row.actual)).toHaveLength(1);
    expect(afterPartial.find((row) => !row.actual)!.payerId).toBe(anna.user.id);
    const history = async () => await json(await api(admin, operations + '/history'), historyRowListSchema);
    const partialHistory = (await history()).find((row) => row.id === plan.id)!;
    expect(partialHistory).toMatchObject({
      payerId: anna.user.id,
      payer: anna.email,
    });
    expect(partialHistory.author).not.toBe(anna.email);
    expect(partialHistory.payments).toEqual([expect.objectContaining({ amount: '200000', author: boris.email })]);

    // Полная оплата закрывает остаток и сохраняет различие ответственного и авторов платежей.
    expect(
      (
        await api(anna.cookie, operations + '/' + plan.id + '/confirm', {
          date: '2026-12-12',
          amount: '400000',
          accountId,
          expectedPaid: '200000',
        })
      ).status,
    ).toBe(204);
    const closedRows = (await state(anna.cookie)).rows.filter((row) => row.id === plan.id);
    expect(closedRows.every((row) => row.actual || row.cancelled)).toBe(true);
    const fullHistory = (await history()).find((row) => row.id === plan.id)!;
    expect(fullHistory.payer).toBe(anna.email);
    expect(fullHistory.payments.map((payment) => payment.author)).toEqual([boris.email, anna.email]);

    // Отмена убирает открытое назначение, но история сохраняется.
    const cancelled = await json(
      await api(admin, operations, {
        name: 'Отмена',
        kind: 'EXPENSE',
        amount: '100000',
        date: '2026-12-20',
        payerId: boris.user.id,
      }),
      idResponse,
    );
    expect((await api(admin, operations + '/' + cancelled.id + '/cancel', { expectedPaid: '0' })).status).toBe(204);
    expect((await state(admin)).rows.some((row) => row.id === cancelled.id && !row.actual)).toBe(false);
    expect((await history()).find((row) => row.id === cancelled.id)).toMatchObject({ cancelled: true });

    // Регулярный расход хранит ответственного в версии плана и меняет его при редактировании.
    const series = await json(
      await api(admin, '/' + hub.id + '/series', {
        name: 'Интернет',
        kind: 'EXPENSE',
        amount: '600000',
        accountId,
        payerId: anna.user.id,
        schedule: { unit: 'MONTH', start: '2026-12-15', count: 2 },
      }),
      idResponse,
    );
    const seriesRows = async () =>
      (await state(admin)).rows.filter((row) => row.seriesId === series.id && !row.actual);
    expect(await seriesRows()).toHaveLength(2);
    expect((await seriesRows()).every((row) => row.payerId === anna.user.id)).toBe(true);
    expect(
      (
        await api(admin, '/' + hub.id + '/series/' + series.id + '/change', {
          revision: 1,
          action: 'EDIT',
          scope: 'ALL',
          payerId: boris.user.id,
        })
      ).status,
    ).toBe(201);
    expect((await seriesRows()).every((row) => row.payerId === boris.user.id)).toBe(true);

    // В архивном портфеле назначать ответственного нельзя.
    const archived = await json(await api(admin, '', { name: 'Архив ' + suffix }), portfolioPresentSchema);
    expect((await api(admin, '/' + archived.id + '/lifecycle', { action: 'ARCHIVE' })).status).toBe(204);
    expect(
      (
        await api(admin, '/' + archived.id + '/operations', {
          name: 'Архивный платёж',
          kind: 'EXPENSE',
          amount: '1000',
          date: '2026-12-20',
          payerId: adminId,
        })
      ).status,
    ).toBe(403);
  });

  test('payer reminders are targeted, updated after partial payment and invalidated by changes', async () => {
    const admin = adminCookie();
    const suffix = randomUUID().slice(0, 8);
    const hub = await json(await api(admin, '', { name: 'Напоминания ' + suffix }), portfolioPresentSchema);
    const anna = await register(admin, hub.id, 'MANAGER', `anna-tg-${suffix}@family.test`);
    const boris = await register(admin, hub.id, 'MANAGER', `boris-tg-${suffix}@family.test`);
    const gleb = await register(admin, hub.id, 'MANAGER', `gleb-tg-${suffix}@family.test`);
    const debitType = hub.types.find((type) => type.base === 'DEBIT')!;
    expect(
      (
        await api(admin, '/' + hub.id + '/accounts', {
          name: 'Кошелёк',
          typeId: debitType.id,
          opening: '2026-12-01',
          balance: '10000000',
          limit: '0',
        })
      ).status,
    ).toBe(200);
    const state = async (cookie: string) =>
      (await json(await api(cookie, '?date=2026-12-13&today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (portfolio) => portfolio.id === hub.id,
      );
    const accountId = (await state(admin))!.accounts[0]!.id;
    const annaTg = await linkTelegram(anna.cookie, 850000000);
    const borisTg = await linkTelegram(boris.cookie, 860000000);
    const operations = '/' + hub.id + '/operations';
    const create = async (name: string, amount: string, payerId: string) =>
      await json(
        await api(admin, operations, {
          name,
          kind: 'EXPENSE',
          amount,
          date: '2026-12-13',
          accountId,
          payerId,
        }),
        idResponse,
      );
    const poll = async (limit = 100) => {
      const data = await json(await internal('poll', { limit }), telegramPollResponseSchema);
      for (const message of data.messages) {
        expect((await internal('result', { id: message.id, ok: true })).status).toBe(204);
      }
      return data.messages;
    };
    const mine = (messages: Awaited<ReturnType<typeof poll>>, chatId: string, name: string) =>
      messages.filter((message) => message.chatId === chatId && message.text.includes(name));

    // Адресное напоминание получает только ответственный; остальные видят обычное событие без дубля.
    const utilities = await create('Коммуналка', '600000', anna.user.id);
    let messages = await poll();
    const annaFirst = mine(messages, annaTg.chatId, 'Коммуналка');
    expect(annaFirst).toHaveLength(1);
    expect(annaFirst[0]).toMatchObject({ kind: 'upcoming', operationId: utilities.id, confirmable: true });
    expect(annaFirst[0]!.text).toContain('6 000 ₽');
    expect(annaFirst[0]!.text).toContain('ответственным');
    const borisFirst = mine(messages, borisTg.chatId, 'Коммуналка');
    expect(borisFirst).toHaveLength(1);
    expect(borisFirst[0]!.text).toContain('6 000 ₽');
    expect(borisFirst[0]!.text).not.toContain('ответственным');
    expect(mine(await poll(), annaTg.chatId, 'Коммуналка')).toEqual([]);

    // После частичной оплаты ответственный получает напоминание об открытом остатке 4 000 ₽.
    expect(
      (
        await api(boris.cookie, operations + '/' + utilities.id + '/confirm', {
          date: '2026-12-12',
          amount: '200000',
          accountId,
          expectedPaid: '0',
          remainder: 'KEEP',
        })
      ).status,
    ).toBe(204);
    messages = await poll();
    const annaPartial = mine(messages, annaTg.chatId, 'Коммуналка');
    expect(annaPartial).toHaveLength(1);
    expect(annaPartial[0]!.text).toContain('4 000 ₽');
    expect(annaPartial[0]!.text).not.toContain('6 000 ₽');
    expect(annaPartial[0]!.confirmable).toBe(true);

    // Переназначение удаляет ожидающую доставку прежнему ответственному.
    const internet = await create('Интернет', '100000', anna.user.id);
    await poll(1);
    expect(await pendingCount(internet.id)).toBeGreaterThan(0);
    expect((await api(admin, operations + '/' + internet.id + '/payer', { payerId: boris.user.id })).status).toBe(
      204,
    );
    expect(await pendingCount(internet.id)).toBe(0);
    messages = await poll();
    const annaInternet = mine(messages, annaTg.chatId, 'Интернет');
    expect(annaInternet.every((message) => !message.text.includes('ответственным'))).toBe(true);
    const borisInternet = mine(messages, borisTg.chatId, 'Интернет');
    expect(borisInternet).toHaveLength(1);
    expect(borisInternet[0]!.text).toContain('ответственным');
    expect(borisInternet[0]!.text).toContain('1 000 ₽');

    // Отмена и полная оплата не оставляют устаревших напоминаний.
    const cancelled = await create('Отмена', '150000', anna.user.id);
    await poll(1);
    expect(await pendingCount(cancelled.id)).toBeGreaterThan(0);
    expect((await api(admin, operations + '/' + cancelled.id + '/cancel', { expectedPaid: '0' })).status).toBe(204);
    expect(await pendingCount(cancelled.id)).toBe(0);
    messages = await poll();
    expect(mine(messages, annaTg.chatId, 'Отмена')).toEqual([]);
    expect(mine(messages, borisTg.chatId, 'Отмена')).toEqual([]);

    const paid = await create('Полная', '600000', anna.user.id);
    await poll(1);
    expect(await pendingCount(paid.id)).toBeGreaterThan(0);
    expect(
      (
        await api(boris.cookie, operations + '/' + paid.id + '/confirm', {
          date: '2026-12-12',
          amount: '600000',
          accountId,
          expectedPaid: '0',
        })
      ).status,
    ).toBe(204);
    expect(await pendingCount(paid.id)).toBe(0);
    messages = await poll();
    expect(mine(messages, annaTg.chatId, 'Полная')).toEqual([]);
    expect(mine(messages, borisTg.chatId, 'Полная')).toEqual([]);

    // Смена роли на наблюдателя и отзыв доступа снимают назначение и не раскрывают данные.
    const role = await create('Роль', '120000', anna.user.id);
    await poll(1);
    expect(await pendingCount(role.id)).toBeGreaterThan(0);
    expect((await api(admin, '/' + hub.id + '/members/' + anna.user.id, { action: 'VIEWER' })).status).toBe(204);
    expect(await pendingCount(role.id)).toBe(0);
    expect((await state(admin))!.rows.find((row) => row.id === role.id)!.payerId).toBeNull();
    messages = await poll();
    expect(mine(messages, annaTg.chatId, 'Роль').every((message) => !message.text.includes('ответственным'))).toBe(
      true,
    );
    expect((await api(admin, '/' + hub.id + '/members/' + anna.user.id, { action: 'MANAGER' })).status).toBe(204);
    expect((await api(admin, operations + '/' + role.id + '/payer', { payerId: anna.user.id })).status).toBe(204);
    await poll(1);
    expect((await api(admin, '/' + hub.id + '/members/' + anna.user.id, { action: 'REVOKE' })).status).toBe(204);
    expect(await pendingCount(role.id)).toBe(0);
    expect((await state(admin))!.rows.find((row) => row.id === role.id)!.payerId).toBeNull();
    expect(await state(anna.cookie)).toBeUndefined();
    messages = await poll();
    expect(mine(messages, annaTg.chatId, 'Роль')).toEqual([]);

    // Тихие часы и часовой пояс получателя задерживают адресное напоминание.
    const zone = 'Asia/Vladivostok';
    const timeIn = (time: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(time);
    const now = new Date();
    expect(
      (
        await telegramCall(boris.cookie, '/settings', {
          enabled: true,
          timezone: zone,
          quietStart: timeIn(new Date(now.getTime() - 3600_000)),
          quietEnd: timeIn(new Date(now.getTime() + 3600_000)),
          events: {
            upcoming: { enabled: true, daysBefore: 2 },
            overdue: { enabled: true },
            cashGap: { enabled: false },
            credit: { enabled: false },
          },
        })
      ).status,
    ).toBe(204);
    await create('Тишина', '70000', boris.user.id);
    messages = await poll();
    expect(mine(messages, borisTg.chatId, 'Тишина')).toEqual([]);
    expect(
      (
        await telegramCall(boris.cookie, '/settings', {
          enabled: true,
          timezone: zone,
          quietStart: null,
          quietEnd: null,
          events: {
            upcoming: { enabled: true, daysBefore: 2 },
            overdue: { enabled: true },
            cashGap: { enabled: false },
            credit: { enabled: false },
          },
        })
      ).status,
    ).toBe(204);
    messages = await poll();
    const quietDelivered = mine(messages, borisTg.chatId, 'Тишина');
    expect(quietDelivered).toHaveLength(1);
    expect(quietDelivered[0]!.text).toContain('ответственным');
    expect(quietDelivered[0]!.text).toContain('700 ₽');
    expect(quietDelivered[0]!.kind).toBe('upcoming');

    // Выключенные уведомления портфеля не мешают платежу оставаться в приложении.
    expect(
      (
        await telegramCall(boris.cookie, '/portfolios/' + hub.id, {
          enabled: true,
          custom: true,
          events: { upcoming: { enabled: false, daysBefore: 2 } },
        })
      ).status,
    ).toBe(204);
    const muted = await create('Без звука', '80000', boris.user.id);
    messages = await poll();
    expect(mine(messages, borisTg.chatId, 'Без звука')).toEqual([]);
    expect((await state(admin))!.rows.find((row) => row.id === muted.id)!.payerId).toBe(boris.user.id);

    // Без привязанного Telegram платёж остаётся доступен в приложении.
    const withoutTelegram = await create('Без Telegram', '90000', gleb.user.id);
    messages = await poll();
    expect(messages.filter((message) => message.text.includes('Без Telegram'))).toEqual([]);
    expect((await state(admin))!.rows.find((row) => row.id === withoutTelegram.id)!.payerId).toBe(gleb.user.id);
    const quietPollMessages = await poll();
    expect(mine(quietPollMessages, annaTg.chatId, 'Коммуналка')).toEqual([]);
  });
}
