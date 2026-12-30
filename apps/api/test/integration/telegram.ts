import { withTestDatabase } from './database.js';
import { allowTelegramDetails } from './telegram-details.js';
import { test, expect } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import {
  credentialsResponseSchema,
  grantSchema,
  invitationResponse,
  portfolioPresentSchema,
  sessionSchema,
  telegramConfigSchema,
  notificationTestResultSchema,
  telegramInternalLinkResponseSchema,
  telegramInternalStatusResponseSchema,
  telegramLinkTokenSchema,
  telegramLoginConfirmResponseSchema,
  telegramPollResponseSchema,
  telegramSettingsViewSchema,
  telegramStartResponseSchema,
  telegramStatusResponseSchema,
  telegramUnlinkedSchema,
  telegramWebAppResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { api, internalOrigin, json, origin, post } from './http';

const botToken = '123456:TEST-bot-token';
const internalSecret = 'test-telegram-internal-secret';

function internalToken() {
  return createHmac('sha256', internalSecret).update('mintyflow:telegram-internal').digest('hex');
}

function internal(path: string, body: object = {}) {
  return fetch(internalOrigin + '/api/internal/telegram/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mintyflow-internal': internalToken() },
    body: JSON.stringify(body),
  });
}

export function initData(
  user: Record<string, unknown>,
  authDate = Math.floor(Date.now() / 1000),
  extra: Record<string, string> = {},
  token = botToken,
) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'AAEAAQ',
    user: JSON.stringify(user),
    ...extra,
  });
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

function webapp(initDataValue: string, extra: object = {}) {
  return fetch(origin + '/api/auth/telegram/webapp', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ initData: initDataValue, ...extra }),
  });
}

function randomTelegramId(prefix = 600000000) {
  return String(prefix + Math.floor(Math.random() * 99999999));
}

function cookieFrom(response: Response, fallback = '') {
  const raw = response.headers.get('set-cookie');
  if (!raw) return fallback;
  const minty = raw.split(/,(?=\s*mintyflow_session=)/).find((part) => part.includes('mintyflow_session='));
  expect(minty, 'сессионная cookie').toBeTruthy();
  return minty!.trim().split(';')[0];
}

function telegramCall(cookie: string, path = '', data?: object) {
  return fetch(origin + '/api/telegram' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin, cookie, ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
}

function acceptedInvitations(portfolioId: string) {
  return withTestDatabase(async (db) => {
    const result = await db.query(
      `SELECT n.id FROM "Notification" n JOIN "Portfolio" p ON p.id = n."portfolioId"
       WHERE p.id = $1 AND n."userId" = p."ownerId" AND n.type = 'invitationAccepted'`,
      [portfolioId],
    );
    return result.rows.length;
  });
}

export function telegramTests(adminCookie: () => string) {
  test('Telegram links a user, sends configured notifications and authenticates via WebApp', async () => {
    const admin = (path = '', data?: object) => api(adminCookie(), path, data);
    const portfolio = await json(await admin('', { name: 'Telegram Family' }), portfolioPresentSchema);
    const invite = await json(
      await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'telegram-user@example.test',
        password: 'MintyFlow telegram user password',
        invite: invite.token,
      }),
    });
    expect(registered.status).toBe(201);
    expect(await acceptedInvitations(portfolio.id)).toBe(1);
    const userCookie = cookieFrom(registered);
    const userCall = (path: string, data?: object) => api(userCookie, path, data);
    const root = '/' + portfolio.id;

    const config = await json(await fetch(origin + '/api/telegram/config'), telegramConfigSchema);
    expect(config).toMatchObject({ enabled: true, botUsername: 'mintyflow_test_bot' });

    const settings = await json(await telegramCall(userCookie), telegramSettingsViewSchema);
    expect(settings.account).toBeNull();
    expect(settings.settings.enabled).toBe(false);

    const link = await json(await telegramCall(userCookie, '/link-token', {}), telegramLinkTokenSchema);
    expect(link.deepLink).toContain('https://t.me/mintyflow_test_bot?start=link_');
    const telegramId = String(900000000 + Math.floor(Math.random() * 99999999));
    const chatId = telegramId;
    const linkResult = await json(
      await internal('link', {
        token: link.token,
        telegramId,
        chatId,
        username: 'minty_user',
        firstName: 'Minty',
      }),
      telegramInternalLinkResponseSchema,
    );
    expect(linkResult).toMatchObject({ ok: true });
    expect(
      (
        await json(
          await internal('link', { token: link.token, telegramId: randomTelegramId(910000000), chatId }),
          telegramInternalLinkResponseSchema,
        )
      ).ok,
    ).toBe(false);

    const linked = await json(await telegramCall(userCookie), telegramSettingsViewSchema);
    expect(linked.account).toMatchObject({ telegramId, username: 'minty_user' });
    expect(linked.delivery).toMatchObject({ failed: 0, lastError: null });
    expect(
      await json(await internal('status', { telegramId }), telegramInternalStatusResponseSchema),
    ).toMatchObject({
      linked: true,
      label: 'telegram-user@example.test',
    });

    const endpoint = '/api/notification-channels/telegram/test';
    expect((await post(endpoint, { connectionId: randomUUID() }, userCookie)).status).toBe(404);
    const results = await Promise.all([post(endpoint, {}, userCookie), post(endpoint, {}, userCookie)]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 429]);
    const queued = await json(
      results.find((r) => r.ok)!,
      notificationTestResultSchema,
    );
    expect(queued.status).toBe('pending');
    const { reservations } = await json(await internal('poll', { reserve: true }), telegramPollResponseSchema);
    expect(reservations).toHaveLength(1);
    const reservation = reservations![0]!;
    const test = await json(await internal('poll', { reservation }), telegramPollResponseSchema);
    expect(test.messages).toMatchObject([
      {
        id: queued.id,
        chatId,
        kind: 'test',
        text: 'Тестовое сообщение MintyFlow.',
        operationId: null,
        portfolioId: null,
      },
    ]);
    expect((await internal('result', { id: queued.id, reservation, ok: true })).status).toBe(204);

    // Второй аккаунт не может привязать тот же Telegram.
    const otherInvite = await json(
      await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    const otherUser = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'telegram-other@example.test',
        password: 'MintyFlow telegram user password',
        invite: otherInvite.token,
      }),
    });
    const otherCookie = cookieFrom(otherUser);
    const otherLink = await json(await telegramCall(otherCookie, '/link-token', {}), telegramLinkTokenSchema);
    const taken = await json(
      await internal('link', { token: otherLink.token, telegramId, chatId }),
      telegramInternalLinkResponseSchema,
    );
    expect(taken).toMatchObject({ ok: false, code: 'taken' });

    // Внутренние маршруты не публикуются через Caddy.
    expect((await fetch(origin + '/api/internal/telegram/poll', { method: 'POST' })).status).toBe(404);
    expect((await fetch(internalOrigin + '/api/internal/telegram/poll', { method: 'POST' })).status).toBe(404);

    expect(
      (
        await userCall(root + '/accounts', {
          name: 'Кошелёк',
          typeId: portfolio.types.find((type: { base: string }) => type.base === 'DEBIT').id,
          opening: '2026-12-01',
          balance: '30000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    for (const [name, date] of [
      ['Скорый платёж', '2026-12-13'],
      ['Просроченный платёж', '2026-12-10'],
    ] as const) {
      expect((await userCall(root + '/operations', { name, kind: 'EXPENSE', amount: '10000', date })).status).toBe(
        201,
      );
    }
    const saved = await telegramCall(userCookie, '/settings', {
      enabled: true,
      timezone: 'Europe/Moscow',
      quietStart: null,
      quietEnd: null,
      events: {
        upcoming: { enabled: true, daysBefore: 2 },
        overdue: { enabled: true },
        cashGap: { enabled: false },
        credit: { enabled: true },
      },
    });
    expect(saved.status).toBe(204);
    await allowTelegramDetails(userCookie);
    const savedProfile = async () =>
      (await json(await fetch(origin + '/api/auth/session', { headers: { cookie: userCookie } }), sessionSchema))
        .user;
    expect((await savedProfile())?.timezone).toBe('Europe/Moscow');
    const zoneEvents = {
      upcoming: { enabled: true, daysBefore: 2 },
      overdue: { enabled: true },
      cashGap: { enabled: false },
      credit: { enabled: true },
    };
    expect(
      (
        await telegramCall(userCookie, '/settings', {
          enabled: true,
          timezone: 'Asia/Vladivostok',
          quietStart: null,
          quietEnd: null,
          events: zoneEvents,
        })
      ).status,
    ).toBe(204);
    expect((await savedProfile())?.timezone).toBe('Asia/Vladivostok');
    expect((await json(await telegramCall(userCookie), telegramSettingsViewSchema)).settings.timezone).toBe(
      'Asia/Vladivostok',
    );
    expect(
      (
        await telegramCall(userCookie, '/settings', {
          enabled: true,
          timezone: 'Europe/Moscow',
          quietStart: null,
          quietEnd: null,
          events: zoneEvents,
        })
      ).status,
    ).toBe(204);
    expect((await savedProfile())?.timezone).toBe('Europe/Moscow');

    // Некорректные настройки не сохраняются.
    const invalidSettings: object[] = [
      { enabled: 'yes' },
      { enabled: true, timezone: 'Mars/Olympus' },
      { enabled: true, quietStart: '25:00', quietEnd: '07:00' },
      { enabled: true, quietStart: '23:00', quietEnd: null },
      { enabled: true, events: { upcoming: { enabled: true, daysBefore: 15 } } },
      { enabled: true, events: { cashGap: { enabled: true, daysAhead: 0 } } },
    ];
    for (const invalid of invalidSettings) {
      expect((await telegramCall(userCookie, '/settings', invalid)).status).toBe(400);
    }
    expect((await savedProfile()).timezone).toBe('Europe/Moscow');

    const poll = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
    const mine = poll.messages.filter((message) => message.chatId === chatId);
    expect(mine.map((message) => message.kind)).toEqual(expect.arrayContaining(['upcoming', 'overdue']));
    expect(mine.find((message) => message.kind === 'upcoming')!.text).toContain('Скорый платёж');
    for (const message of poll.messages) {
      expect((await internal('result', { id: message.id, ok: true })).status).toBe(204);
    }
    const secondPoll = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
    expect(
      secondPoll.messages.filter((message) => message.chatId === chatId && message.text.includes('Скорый платёж')),
    ).toHaveLength(0);

    // Выключенный портфель не присылает уведомления.
    const secondPortfolio = await json(await userCall('', { name: 'Тихий портфель' }), portfolioPresentSchema);
    await userCall('/' + secondPortfolio.id + '/operations', {
      name: 'Тихая оплата',
      kind: 'EXPENSE',
      amount: '5000',
      date: '2026-12-12',
    });
    expect(
      (await telegramCall(userCookie, '/portfolios/' + secondPortfolio.id, { enabled: false, custom: false }))
        .status,
    ).toBe(204);
    const mutedPoll = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
    expect(
      mutedPoll.messages.some((message) => message.chatId === chatId && message.text.includes('Тихая оплата')),
    ).toBe(false);

    // Тихие часы в часовом поясе пользователя задерживают доставку.
    const now = new Date();
    const timeIn = (zone: string, time: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(time);
    for (const zone of ['Europe/Moscow', 'Asia/Kamchatka']) {
      expect(
        (
          await telegramCall(userCookie, '/settings', {
            enabled: true,
            timezone: zone,
            quietStart: timeIn(zone, new Date(now.getTime() - 3600_000)),
            quietEnd: timeIn(zone, new Date(now.getTime() + 3600_000)),
            events: {
              upcoming: { enabled: true, daysBefore: 2 },
              overdue: { enabled: true },
              cashGap: { enabled: false },
              credit: { enabled: true },
            },
          })
        ).status,
      ).toBe(204);
      expect((await savedProfile())?.timezone).toBe(zone);
      const quietPoll = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
      expect(quietPoll.messages.filter((message) => message.chatId === chatId)).toHaveLength(0);
    }
    await telegramCall(userCookie, '/settings', {
      enabled: true,
      timezone: 'Europe/Moscow',
      quietStart: null,
      quietEnd: null,
      events: {
        upcoming: { enabled: true, daysBefore: 2 },
        overdue: { enabled: true },
        cashGap: { enabled: false },
        credit: { enabled: true },
      },
    });
    expect((await savedProfile()).timezone).toBe('Europe/Moscow');

    // Вход через WebApp по подписанному initData.
    const user = { id: Number(telegramId), first_name: 'Minty', username: 'minty_user' };
    const appLogin = await webapp(initData(user));
    expect(appLogin.status).toBe(200);
    expect((await json(appLogin, grantSchema)).user.email).toBe('telegram-user@example.test');
    expect(cookieFrom(appLogin).length).toBeGreaterThan(10);
    const broken = await webapp('auth_date=1&user=%7B%7D&hash=' + '0'.repeat(64));
    expect(broken.status).toBe(401);
    const old = await webapp(initData(user, Math.floor(Date.now() / 1000) - 90000));
    expect(old.status).toBe(401);
    const future = await webapp(initData(user, Math.floor(Date.now() / 1000) + 3600));
    expect(future.status).toBe(401);
    const tampered = new URLSearchParams(initData(user));
    tampered.set('auth_date', String(Number(tampered.get('auth_date')) + 1));
    expect((await webapp(tampered.toString())).status).toBe(401);
    expect((await webapp(initData(user, undefined, {}, '654321:OTHER-bot-token'))).status).toBe(401);
    expect((await webapp(initData({ ...user, is_bot: true }))).status).toBe(401);
    expect((await webapp(initData({ id: 'not-a-number' }))).status).toBe(401);
    expect((await webapp('user=%7B%7D&auth_date=' + Math.floor(Date.now() / 1000))).status).toBe(401);
    expect((await webapp('x'.repeat(9000))).status).toBe(400);

    // Вход через бота: заявка подтверждается из привязанного Telegram и тратится один раз.
    const start = await json(
      await fetch(origin + '/api/auth/telegram/start', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: '{}',
      }),
      telegramStartResponseSchema,
    );
    const loginStatus = (token: string) =>
      fetch(origin + '/api/auth/telegram/status', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
    expect(
      (
        await json(
          await fetch(origin + '/api/auth/telegram/status', {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ token: start.token }),
          }),
          telegramStatusResponseSchema,
        )
      ).status,
    ).toBe('pending');
    const unknownLogin = await json(await loginStatus('A'.repeat(43)), telegramStatusResponseSchema);
    expect(unknownLogin).toEqual({ status: 'expired' });
    const notLinked = await json(
      await internal('login/confirm', { token: start.token, telegramId: randomTelegramId(920000000) }),
      telegramLoginConfirmResponseSchema,
    );
    expect(notLinked).toMatchObject({ ok: false, code: 'not_linked' });
    expect(await json(await loginStatus(start.token), telegramStatusResponseSchema)).toEqual({ status: 'pending' });
    const confirmed = await json(
      await internal('login/confirm', { token: start.token, telegramId }),
      telegramLoginConfirmResponseSchema,
    );
    expect(confirmed).toMatchObject({ ok: true });
    const statusResponse = await loginStatus(start.token);
    const status = await json(statusResponse, telegramStatusResponseSchema);
    expect(status).toMatchObject({ status: 'approved', user: { email: 'telegram-user@example.test' } });
    expect(cookieFrom(statusResponse).length).toBeGreaterThan(10);
    expect(await json(await loginStatus(start.token), telegramStatusResponseSchema)).toEqual({ status: 'expired' });

    // Новый Telegram-пользователь создаёт аккаунт в WebApp по приглашению и позже задаёт email и пароль.
    const newTelegramId = String(800000000 + Math.floor(Math.random() * 99999999));
    const beforeRegistration = await acceptedInvitations(portfolio.id);
    const newInvite = await json(
      await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    const unlinkedResponse = await webapp(initData({ id: Number(newTelegramId), first_name: 'Новый' }));
    expect(await json(unlinkedResponse, telegramUnlinkedSchema)).toMatchObject({ status: 'unlinked' });
    const closedCreate = await webapp(initData({ id: Number(newTelegramId) }), { create: true });
    expect(closedCreate.status).toBe(409);
    const createdResponse = await webapp(initData({ id: Number(newTelegramId), first_name: 'Новый' }), {
      create: true,
      invite: newInvite.token,
    });
    expect(createdResponse.status).toBe(200);
    expect(await acceptedInvitations(portfolio.id)).toBe(beforeRegistration + 1);
    const created = await json(createdResponse, grantSchema);
    expect(created.user).toMatchObject({ email: null });
    const newCookie = cookieFrom(createdResponse);
    expect(await json(await api(newCookie), workspaceDataSchema)).toMatchObject({
      welcomeId: portfolio.id,
      onboarded: true,
      portfolios: [{ role: 'MANAGER' }],
    });
    expect((await telegramCall(newCookie, '/unlink', {})).status).toBe(409);
    const newEmail = `tg-${randomUUID().slice(0, 8)}@example.test`;
    const badCredential = await fetch(origin + '/api/auth/credentials', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: newCookie },
      body: JSON.stringify({ email: newEmail, password: 'short' }),
    });
    expect(badCredential.status).toBe(400);
    const duplicateCredential = await fetch(origin + '/api/auth/credentials', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: newCookie },
      body: JSON.stringify({ email: 'telegram-user@example.test', password: 'MintyFlow telegram new password' }),
    });
    expect(duplicateCredential.status).toBe(409);
    const credentials = await fetch(origin + '/api/auth/credentials', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: newCookie },
      body: JSON.stringify({ email: newEmail, password: 'MintyFlow telegram new password' }),
    });
    expect(credentials.status).toBe(200);
    expect((await json(credentials, credentialsResponseSchema)).user.email).toBe(newEmail);
    expect(
      (
        await fetch(origin + '/api/auth/credentials', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json', cookie: newCookie },
          body: JSON.stringify({ email: `other-${newEmail}`, password: 'MintyFlow telegram new password' }),
        })
      ).status,
    ).toBe(409);
    const passwordLogin = await fetch(origin + '/api/auth/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email: newEmail, password: 'MintyFlow telegram new password' }),
    });
    expect(passwordLogin.status).toBe(200);

    // Отвязка требует пароль, выключает уведомления и переживает повторную привязку.
    expect(
      (
        await telegramCall(newCookie, '/settings', {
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
    expect((await telegramCall(newCookie, '/unlink', { password: 'MintyFlow wrong password' })).status).toBe(401);
    expect((await telegramCall(newCookie, '/unlink', { password: 'MintyFlow telegram new password' })).status).toBe(
      204,
    );
    const afterUnlink = await json(await telegramCall(newCookie), telegramSettingsViewSchema);
    expect(afterUnlink.account).toBeNull();
    expect(afterUnlink.settings.enabled).toBe(false);
    expect(
      await json(
        await webapp(initData({ id: Number(newTelegramId), first_name: 'Новый' })),
        telegramWebAppResponseSchema,
      ),
    ).toMatchObject({
      status: 'unlinked',
    });
    const relink = await json(await telegramCall(newCookie, '/link-token', {}), telegramLinkTokenSchema);
    expect(
      (
        await json(
          await internal('link', {
            token: relink.token,
            telegramId: newTelegramId,
            chatId: newTelegramId,
            username: 'new_tg',
          }),
          telegramInternalLinkResponseSchema,
        )
      ).ok,
    ).toBe(true);
    const afterRelink = await json(await telegramCall(newCookie), telegramSettingsViewSchema);
    expect(afterRelink.account).toMatchObject({ telegramId: newTelegramId });
    expect(afterRelink.settings.enabled).toBe(false);
  });

  test('Telegram notifications follow events, portfolio overrides, credit alerts and retry cleanup', async () => {
    const admin = (path = '', data?: object) => api(adminCookie(), path, data);
    const adminPortfolio = await json(await admin('', { name: 'Notify Admin' }), portfolioPresentSchema);
    const invite = await json(
      await admin('/' + adminPortfolio.id + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const telegramId = randomTelegramId(700000000);
    const chatId = telegramId;
    // Приглашение передаётся подписанным start_param, а не body запроса.
    const creation = await webapp(
      initData({ id: Number(telegramId), first_name: 'Notify', username: 'notify_user' }, undefined, {
        start_param: 'invite_' + invite.token,
      }),
      { create: true },
    );
    expect(creation.status).toBe(200);
    const created = await json(creation, grantSchema);
    expect(created.user).toMatchObject({ email: null });
    const cookie = cookieFrom(creation);
    expect(await json(await api(cookie), workspaceDataSchema)).toMatchObject({
      welcomeId: adminPortfolio.id,
      onboarded: true,
      portfolios: [{ role: 'VIEWER' }],
    });
    const call = (path = '', data?: object) => api(cookie, path, data);
    const portfolio = await json(await call('', { name: 'Уведомления' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const typeId = (base: string) => portfolio.types.find((type) => type.base === base)!.id;
    const state = async () => {
      const data = await json(await call('?date=2026-12-12'), workspaceDataSchema);
      return data.portfolios.find((item) => item.id === portfolio.id)!;
    };
    const accountId = async (name: string) => (await state()).accounts.find((item) => item.name === name)!.id;
    expect(
      (
        await call(root + '/accounts', {
          name: 'Кошелёк',
          typeId: typeId('DEBIT'),
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).status,
    ).toBe(200);
    for (const [name, date, amount] of [
      ['Завтра', '2026-12-13', '10000'],
      ['Через три дня', '2026-12-15', '20000'],
      ['Вчера', '2026-12-11', '30000'],
      ['Большой', '2026-12-16', '10000000'],
    ] as const) {
      expect((await call(root + '/operations', { name, kind: 'EXPENSE', amount, date })).status).toBe(201);
    }
    const settings = (events: object, extra: object = {}) =>
      telegramCall(cookie, '/settings', {
        enabled: true,
        timezone: 'Europe/Moscow',
        quietStart: null,
        quietEnd: null,
        events,
        ...extra,
      });
    const poll = async (ack = true) => {
      const data = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
      const all = data.messages;
      const mine = all.filter((message) => message.chatId === chatId);
      if (ack)
        for (const message of all)
          expect((await internal('result', { id: message.id, ok: true })).status).toBe(204);
      return { all, mine };
    };

    expect(
      (
        await settings({
          upcoming: { enabled: true, daysBefore: 1 },
          overdue: { enabled: true },
          cashGap: { enabled: true, daysAhead: 5 },
          credit: { enabled: false },
        })
      ).status,
    ).toBe(204);
    await internal('status', { telegramId });
    await allowTelegramDetails(cookie);
    const initial = await poll(false);
    expect(initial.mine.map((message) => message.kind)).toEqual(
      expect.arrayContaining(['upcoming', 'overdue', 'cashGap']),
    );
    const upcoming = initial.mine.find((message) => message.kind === 'upcoming')!;
    expect(upcoming.text).toContain('Завтра');
    expect(initial.mine.some((message) => message.text.includes('Через три дня'))).toBe(false);
    expect(initial.mine.find((message) => message.kind === 'overdue')!.text).toContain('Вчера');
    const gap = initial.mine.find((message) => message.kind === 'cashGap')!;
    expect(gap.text).toContain('2026-12-16');
    expect(gap.text).toContain('не хватит');
    for (const message of initial.all)
      expect((await internal('result', { id: message.id, ok: true })).status).toBe(204);

    // Выключенное событие не присылает новые уведомления, включённое снова — присылает.
    expect(
      (
        await call(root + '/operations', {
          name: 'Ещё просрочка',
          kind: 'EXPENSE',
          amount: '5000',
          date: '2026-12-10',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await settings({
          upcoming: { enabled: true, daysBefore: 3 },
          overdue: { enabled: false },
          cashGap: { enabled: false },
          credit: { enabled: false },
        })
      ).status,
    ).toBe(204);
    const toggled = await poll();
    expect(toggled.mine.length).toBeGreaterThan(0);
    expect(toggled.mine.every((message) => message.kind === 'upcoming')).toBe(true);
    expect(toggled.mine.some((message) => message.text.includes('Через три дня'))).toBe(true);
    expect(toggled.mine.some((message) => message.text.includes('Завтра'))).toBe(false);
    expect(toggled.mine.some((message) => message.text.includes('Ещё просрочка'))).toBe(false);
    expect(
      (
        await settings({
          upcoming: { enabled: true, daysBefore: 3 },
          overdue: { enabled: true },
          cashGap: { enabled: false },
          credit: { enabled: false },
        })
      ).status,
    ).toBe(204);
    const overdue = await poll();
    expect(
      overdue.mine.some((message) => message.kind === 'overdue' && message.text.includes('Ещё просрочка')),
    ).toBe(true);

    // Таймаут оставляет результат неизвестным даже после повторного сохранения настроек.
    expect(
      (await call(root + '/operations', { name: 'Повтор', kind: 'EXPENSE', amount: '7000', date: '2026-12-13' }))
        .status,
    ).toBe(201);
    const firstAttempt = await poll(false);
    const repeat = firstAttempt.mine.find((message) => message.text.includes('Повтор'));
    expect(repeat).toBeTruthy();
    for (const message of firstAttempt.all) {
      expect(
        (
          await internal(
            'result',
            message.id === repeat!.id
              ? { id: message.id, ok: false, error: 'network timeout' }
              : { id: message.id, ok: true },
          )
        ).status,
      ).toBe(204);
    }
    const immediate = await poll();
    expect(immediate.mine.some((message) => message.text.includes('Повтор'))).toBe(false);
    expect(
      (
        await settings({
          upcoming: { enabled: true, daysBefore: 3 },
          overdue: { enabled: true },
          cashGap: { enabled: false },
          credit: { enabled: false },
        })
      ).status,
    ).toBe(204);
    const afterSettings = await poll();
    expect(afterSettings.mine.some((message) => message.text.includes('Повтор'))).toBe(false);
    expect((await json(await telegramCall(cookie), telegramSettingsViewSchema)).delivery.lastError).toContain(
      'неизвестен',
    );

    // Постоянная ошибка Telegram (бот заблокирован) не повторяется, а предупреждение снимается после успешной отправки.
    expect(
      (
        await call(root + '/operations', {
          name: 'Блокировка',
          kind: 'EXPENSE',
          amount: '1500',
          date: '2026-12-13',
        })
      ).status,
    ).toBe(201);
    const blocked = await poll(false);
    const blockedMessage = blocked.mine.find((message) => message.text.includes('Блокировка'))!;
    expect(blockedMessage).toBeTruthy();
    for (const message of blocked.all) {
      expect(
        (
          await internal(
            'result',
            message.id === blockedMessage.id
              ? { id: message.id, ok: false, error: 'Forbidden: bot was blocked by the user', permanent: true }
              : { id: message.id, ok: true },
          )
        ).status,
      ).toBe(204);
    }
    const failedView = await json(await telegramCall(cookie), telegramSettingsViewSchema);
    expect(failedView.delivery.failed).toBeGreaterThan(0);
    expect(failedView.delivery.lastError).toContain('bot was blocked');
    expect(
      (
        await call(root + '/operations', {
          name: 'После блокировки',
          kind: 'EXPENSE',
          amount: '500',
          date: '2026-12-13',
        })
      ).status,
    ).toBe(201);
    expect((await poll()).mine).toHaveLength(0);
    await internal('status', { telegramId });
    const recovered = await poll();
    expect(recovered.mine.some((message) => message.text.includes('После блокировки'))).toBe(true);
    const recoveredView = await json(await telegramCall(cookie), telegramSettingsViewSchema);
    expect(recoveredView.delivery).toMatchObject({ failed: 1, lastError: 'Результат отправки неизвестен' });

    // Уведомление по кредитному счёту.
    expect(
      (
        await call(root + '/accounts', {
          name: 'Кредитка',
          typeId: typeId('CREDIT'),
          opening: '2026-12-01',
          balance: '-1000000',
          limit: '3000000',
        })
      ).status,
    ).toBe(200);
    const creditId = await accountId('Кредитка');
    expect(
      (
        await call(root + '/credit/' + creditId, {
          source: await accountId('Кошелёк'),
          start: '2026-12-01',
          manual: [{ due: '2026-12-13', amount: '1000000' }],
          revision: 0,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await settings({
          upcoming: { enabled: false },
          overdue: { enabled: false },
          cashGap: { enabled: false },
          credit: { enabled: true },
        })
      ).status,
    ).toBe(204);
    const credit = await poll();
    expect(credit.mine.some((message) => message.kind === 'credit' && message.text.includes('Кредитка'))).toBe(
      true,
    );

    // Свои события портфеля переопределяют события профиля.
    const secondPortfolio = await json(await call('', { name: 'Второй портфель' }), portfolioPresentSchema);
    const secondRoot = '/' + secondPortfolio.id;
    expect(
      (
        await call(secondRoot + '/accounts', {
          name: 'Кошелёк 2',
          typeId: secondPortfolio.types.find((type: { base: string }) => type.base === 'DEBIT').id,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).status,
    ).toBe(200);
    for (const [name, date] of [
      ['Свой портфель', '2026-12-13'],
      ['Сегодня в портфеле', '2026-12-12'],
    ] as const) {
      expect((await call(secondRoot + '/operations', { name, kind: 'EXPENSE', amount: '1000', date })).status).toBe(
        201,
      );
    }
    expect(
      (
        await settings({
          upcoming: { enabled: true, daysBefore: 3 },
          overdue: { enabled: true },
          cashGap: { enabled: false },
          credit: { enabled: false },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await telegramCall(cookie, '/portfolios/' + secondPortfolio.id, {
          enabled: true,
          custom: true,
          events: {
            upcoming: { enabled: true, daysBefore: 0 },
            overdue: { enabled: false },
            cashGap: { enabled: false },
            credit: { enabled: false },
          },
        })
      ).status,
    ).toBe(204);
    const custom = await poll();
    expect(
      custom.mine.some((message) => message.kind === 'upcoming' && message.text.includes('Сегодня в портфеле')),
    ).toBe(true);
    expect(custom.mine.some((message) => message.text.includes('Свой портфель'))).toBe(false);

    // Выключенный канал не создаёт доставок.
    expect(
      (
        await settings(
          {
            upcoming: { enabled: true, daysBefore: 3 },
            overdue: { enabled: true },
            cashGap: { enabled: false },
            credit: { enabled: false },
          },
          { enabled: false },
        )
      ).status,
    ).toBe(204);
    expect(
      (await call(root + '/operations', { name: 'Выключено', kind: 'EXPENSE', amount: '1000', date: '2026-12-12' }))
        .status,
    ).toBe(201);
    const disabled = await poll();
    expect(disabled.mine).toHaveLength(0);
  });

  test('Telegram link and browser login tokens expire with time', async () => {
    const link = await json(await telegramCall(adminCookie(), '/link-token', {}), telegramLinkTokenSchema);
    const start = await json(
      await fetch(origin + '/api/auth/telegram/start', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: '{}',
      }),
      telegramStartResponseSchema,
    );
    expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThanOrEqual(5000);
    expect(Date.parse(start.expiresAt) - Date.now()).toBeLessThanOrEqual(5000);
    await new Promise((resolve) => setTimeout(resolve, 4500));

    const telegramId = randomTelegramId(930000000);
    expect(
      await json(
        await internal('link', { token: link.token, telegramId, chatId: telegramId, username: 'late_user' }),
        telegramInternalLinkResponseSchema,
      ),
    ).toEqual({ ok: false, code: 'expired' });
    expect(
      await json(
        await internal('login/confirm', { token: start.token, telegramId }),
        telegramLoginConfirmResponseSchema,
      ),
    ).toEqual({
      ok: false,
      code: 'expired',
    });
    const status = await fetch(origin + '/api/auth/telegram/status', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ token: start.token }),
    });
    expect(await json(status, telegramStatusResponseSchema)).toEqual({ status: 'expired' });
  }, 15000);
}
