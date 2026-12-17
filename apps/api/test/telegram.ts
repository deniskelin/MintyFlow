import { test, expect } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import { api } from './portfolios';

const origin = 'http://web:8080';
const internalOrigin = 'http://api:3000';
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

function initData(user: Record<string, unknown>, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'AAEAAQ',
    user: JSON.stringify(user),
  });
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

async function cookieFrom(response: Response, fallback = '') {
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

export function telegramTests(adminCookie: () => string) {
  test('Telegram links a user, sends configured notifications and authenticates via WebApp', async () => {
    const admin = (path = '', data?: object) => api(adminCookie(), path, data);
    const portfolio = await (await admin('', { name: 'Telegram Family' })).json();
    const invite = await (await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' })).json();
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
    const userCookie = await cookieFrom(registered);
    const userCall = (path: string, data?: object) => api(userCookie, path, data);
    const root = '/' + portfolio.id;

    const config = await (await fetch(origin + '/api/telegram/config')).json();
    expect(config).toMatchObject({ enabled: true, botUsername: 'mintyflow_test_bot' });

    const settings = await (await telegramCall(userCookie)).json();
    expect(settings.account).toBeNull();
    expect(settings.settings.enabled).toBe(false);

    const link = await (await telegramCall(userCookie, '/link-token', {})).json();
    expect(link.deepLink).toContain('https://t.me/mintyflow_test_bot?start=link_');
    const telegramId = String(900000000 + Math.floor(Math.random() * 99999999));
    const chatId = telegramId;
    const linkResult = await (
      await internal('link', {
        token: link.token,
        telegramId,
        chatId,
        username: 'minty_user',
        firstName: 'Minty',
      })
    ).json();
    expect(linkResult).toMatchObject({ ok: true });

    const linked = await (await telegramCall(userCookie)).json();
    expect(linked.account).toMatchObject({ telegramId, username: 'minty_user' });
    expect(await (await internal('status', { telegramId })).json()).toMatchObject({ linked: true });

    // Второй аккаунт не может привязать тот же Telegram.
    const otherInvite = await (await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' })).json();
    const otherUser = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'telegram-other@example.test',
        password: 'MintyFlow telegram user password',
        invite: otherInvite.token,
      }),
    });
    const otherCookie = await cookieFrom(otherUser);
    const otherLink = await (await telegramCall(otherCookie, '/link-token', {})).json();
    const taken = await (await internal('link', { token: otherLink.token, telegramId, chatId })).json();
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

    const poll = await (await internal('poll', { limit: 100 })).json();
    const mine = poll.messages.filter((message: { chatId: string }) => message.chatId === chatId);
    expect(mine.map((message: { kind: string }) => message.kind)).toEqual(
      expect.arrayContaining(['upcoming', 'overdue']),
    );
    expect(mine.find((message: { kind: string }) => message.kind === 'upcoming').text).toContain('Скорый платёж');
    for (const message of poll.messages) {
      expect((await internal('result', { id: message.id, ok: true })).status).toBe(204);
    }
    const secondPoll = await (await internal('poll', { limit: 100 })).json();
    expect(
      secondPoll.messages.filter(
        (message: { chatId: string; text: string }) =>
          message.chatId === chatId && message.text.includes('Скорый платёж'),
      ),
    ).toHaveLength(0);

    // Выключенный портфель не присылает уведомления.
    const secondPortfolio = await (await userCall('', { name: 'Тихий портфель' })).json();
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
    const mutedPoll = await (await internal('poll', { limit: 100 })).json();
    expect(
      mutedPoll.messages.some(
        (message: { chatId: string; text: string }) =>
          message.chatId === chatId && message.text.includes('Тихая оплата'),
      ),
    ).toBe(false);

    // Тихие часы задерживают доставку.
    const now = new Date();
    const local = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Moscow',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    const quietStart = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Moscow',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(now.getTime() - 3600_000));
    const quietEnd = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Moscow',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(now.getTime() + 3600_000));
    expect(local).toBeTruthy();
    expect(
      (
        await telegramCall(userCookie, '/settings', {
          enabled: true,
          timezone: 'Europe/Moscow',
          quietStart,
          quietEnd,
          events: {
            upcoming: { enabled: true, daysBefore: 2 },
            overdue: { enabled: true },
            cashGap: { enabled: false },
            credit: { enabled: true },
          },
        })
      ).status,
    ).toBe(204);
    const quietPoll = await (await internal('poll', { limit: 100 })).json();
    expect(quietPoll.messages.filter((message: { chatId: string }) => message.chatId === chatId)).toHaveLength(0);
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

    // Вход через WebApp по подписанному initData.
    const appLogin = await fetch(origin + '/api/auth/telegram/webapp', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        initData: initData({ id: Number(telegramId), first_name: 'Minty', username: 'minty_user' }),
      }),
    });
    expect(appLogin.status).toBe(200);
    expect((await appLogin.json()).user.email).toBe('telegram-user@example.test');
    expect((await cookieFrom(appLogin)).length).toBeGreaterThan(10);
    const broken = await fetch(origin + '/api/auth/telegram/webapp', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ initData: 'auth_date=1&user=%7B%7D&hash=' + '0'.repeat(64) }),
    });
    expect(broken.status).toBe(401);
    const old = await fetch(origin + '/api/auth/telegram/webapp', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        initData: initData(
          { id: Number(telegramId), username: 'minty_user' },
          Math.floor(Date.now() / 1000) - 90000,
        ),
      }),
    });
    expect(old.status).toBe(401);

    // Вход через бота: заявка подтверждается /start login_... и обменивается на сессию.
    const start = await (
      await fetch(origin + '/api/auth/telegram/start', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: '{}',
      })
    ).json();
    expect(
      (
        await (
          await fetch(origin + '/api/auth/telegram/status', {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ token: start.token }),
          })
        ).json()
      ).status,
    ).toBe('pending');
    const confirmed = await (await internal('login/confirm', { token: start.token, telegramId })).json();
    expect(confirmed).toMatchObject({ ok: true });
    const statusResponse = await fetch(origin + '/api/auth/telegram/status', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ token: start.token }),
    });
    const status = await statusResponse.json();
    expect(status).toMatchObject({ status: 'approved', user: { email: 'telegram-user@example.test' } });
    expect((await cookieFrom(statusResponse)).length).toBeGreaterThan(10);

    // Новый Telegram-пользователь создаёт аккаунт в WebApp по приглашению и позже задаёт email и пароль.
    const newTelegramId = String(800000000 + Math.floor(Math.random() * 99999999));
    const newInvite = await (await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' })).json();
    const unlinkedResponse = await fetch(origin + '/api/auth/telegram/webapp', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ initData: initData({ id: Number(newTelegramId), first_name: 'Новый' }) }),
    });
    expect(await unlinkedResponse.json()).toMatchObject({ status: 'unlinked' });
    const closedCreate = await fetch(origin + '/api/auth/telegram/webapp', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ initData: initData({ id: Number(newTelegramId) }), create: true }),
    });
    expect(closedCreate.status).toBe(409);
    const createdResponse = await fetch(origin + '/api/auth/telegram/webapp', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        initData: initData({ id: Number(newTelegramId), first_name: 'Новый' }),
        create: true,
        invite: newInvite.token,
      }),
    });
    expect(createdResponse.status).toBe(200);
    const created = await createdResponse.json();
    expect(created.user).toMatchObject({ email: null });
    const newCookie = await cookieFrom(createdResponse);
    const newEmail = `tg-${randomUUID().slice(0, 8)}@example.test`;
    const credentials = await fetch(origin + '/api/auth/credentials', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: newCookie },
      body: JSON.stringify({ email: newEmail, password: 'MintyFlow telegram new password' }),
    });
    expect(credentials.status).toBe(200);
    expect((await credentials.json()).user.email).toBe(newEmail);
    const passwordLogin = await fetch(origin + '/api/auth/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email: newEmail, password: 'MintyFlow telegram new password' }),
    });
    expect(passwordLogin.status).toBe(200);
  });
}
