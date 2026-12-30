import { allowTelegramDetails } from './telegram-details.js';
import { createHmac } from 'node:crypto';
import {
  historyRowListSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  telegramActionResponseSchema,
  telegramInternalLinkResponseSchema,
  telegramLinkTokenSchema,
  telegramPollResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, internalOrigin, json, origin, post } from './http';

const internalSecret = 'test-telegram-internal-secret';

function token() {
  return createHmac('sha256', internalSecret).update('mintyflow:telegram-internal').digest('hex');
}

function internal(path: string, body: object = {}) {
  return fetch(internalOrigin + '/api/internal/telegram/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mintyflow-internal': token() },
    body: JSON.stringify(body),
  });
}

function sessionCookie(response: Response) {
  const raw = response.headers.get('set-cookie') ?? '';
  const match = raw.split(/,(?=\s*mintyflow_session=)/).find((part) => part.includes('mintyflow_session='));
  if (!match) throw new Error('No session cookie');
  return match.trim().split(';')[0]!;
}

export function telegramActionTests(adminCookie: () => string) {
  test('Telegram inline actions confirm simple plans, snooze reminders and reject unsafe plans', async () => {
    const admin = (path = '', data?: object) => api(adminCookie(), path, data);
    const portfolio = await json(await admin('', { name: 'Telegram Actions' }), portfolioPresentSchema);
    const invite = await json(
      await admin('/' + portfolio.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    const registered = await post('/api/auth/register', {
      email: `telegram-action-${Date.now()}@example.test`,
      password: 'MintyFlow telegram action password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const cookie = sessionCookie(registered);
    const call = (path: string, data?: object) => api(cookie, path, data);
    const root = '/' + portfolio.id;
    const typeId = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await call(root + '/accounts', {
          name: 'Кошелёк',
          typeId,
          opening: '2026-12-01',
          balance: '10000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const state = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const accountId = state.portfolios.find((p) => p.id === portfolio.id)!.accounts[0]!.id;
    const operation = await json(
      await call(root + '/operations', {
        name: 'Интернет',
        kind: 'EXPENSE',
        amount: '500000',
        date: '2026-12-13',
        accountId,
      }),
      idResponse,
    );

    const telegramCall = (path: string, data?: object) =>
      fetch(origin + '/api/telegram' + path, {
        method: data ? 'POST' : 'GET',
        headers: { origin, cookie, ...(data ? { 'content-type': 'application/json' } : {}) },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    const link = await json(await telegramCall('/link-token', {}), telegramLinkTokenSchema);
    const telegramId = String(700000000 + Math.floor(Math.random() * 99999999));
    const chatId = telegramId;
    expect(
      (
        await json(
          await internal('link', {
            token: link.token,
            telegramId,
            chatId,
            username: 'tg_actions',
            firstName: 'Actions',
          }),
          telegramInternalLinkResponseSchema,
        )
      ).ok,
    ).toBe(true);
    expect(
      (
        await telegramCall('/settings', {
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
    const poll = async () => {
      const data = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
      for (const message of data.messages) {
        if (message.chatId !== chatId) await internal('result', { id: message.id, ok: true });
      }
      return data.messages.filter((message) => message.chatId === chatId);
    };

    const first = await poll();
    const upcoming = first.find((message) => message.kind === 'upcoming')!;
    expect(upcoming).toMatchObject({
      portfolioId: portfolio.id,
      operationId: operation.id,
      confirmable: true,
    });
    expect(upcoming.text).toContain('Интернет');
    const confirmed = await json(
      await internal('action', { telegramId, action: 'CONFIRM', deliveryId: upcoming.id }),
      telegramActionResponseSchema,
    );
    expect(confirmed.ok).toBe(true);
    expect(confirmed.message).toContain('Подтверждено');
    const history = async () => await json(await call(root + '/operations/history'), historyRowListSchema);
    const closed = (await history()).find((row) => row.id === operation.id)!;
    expect(closed).toMatchObject({ closed: true });
    expect(closed.payments).toHaveLength(1);
    expect(closed.payments[0]).toMatchObject({ amount: '500000', date: '2026-12-12', accountId });
    const duplicate = await json(
      await internal('action', { telegramId, action: 'CONFIRM', deliveryId: upcoming.id }),
      telegramActionResponseSchema,
    );
    expect(duplicate).toMatchObject({ ok: false });
    expect(duplicate.message).toContain('выполнена');

    // Операция без счёта не подтверждается кнопкой, но попадает в уведомление.
    const unsafe = await json(
      await call(root + '/operations', {
        name: 'Без счёта',
        kind: 'EXPENSE',
        amount: '100000',
        date: '2026-12-13',
      }),
      idResponse,
    );
    const second = await poll();
    const unsafeMessage = second.find((message) => message.operationId === unsafe.id)!;
    expect(unsafeMessage).toMatchObject({ confirmable: false });
    expect(
      (
        await json(
          await internal('action', { telegramId, action: 'CONFIRM', deliveryId: unsafeMessage.id }),
          telegramActionResponseSchema,
        )
      ).ok,
    ).toBe(false);

    // Отложенное уведомление не создаётся повторно в тот же день.
    const reminder = await json(
      await call(root + '/operations', {
        name: 'Подписка',
        kind: 'EXPENSE',
        amount: '100000',
        date: '2026-12-13',
        accountId,
      }),
      idResponse,
    );
    const third = await poll();
    const reminded = third.find((message) => message.operationId === reminder.id)!;
    expect(reminded).toMatchObject({ confirmable: true });
    const snoozed = await json(
      await internal('action', { telegramId, action: 'SNOOZE', deliveryId: reminded.id }),
      telegramActionResponseSchema,
    );
    expect(snoozed).toEqual({ ok: true, message: 'Напомним об этом завтра.' });
    const fourth = await poll();
    expect(fourth.some((message) => message.text.includes('Подписка'))).toBe(false);

    // Чужой Telegram и старая доставка отклоняются.
    expect(
      (
        await json(
          await internal('action', {
            telegramId: '799999999',
            action: 'CONFIRM',
            deliveryId: upcoming.id,
          }),
          telegramActionResponseSchema,
        )
      ).ok,
    ).toBe(false);
    expect(
      (
        await json(
          await internal('action', { telegramId, action: 'SNOOZE', deliveryId: reminded.id }),
          telegramActionResponseSchema,
        )
      ).ok,
    ).toBe(false);
  });
}
