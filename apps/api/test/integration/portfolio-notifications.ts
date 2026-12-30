import { allowTelegramDetails } from './telegram-details.js';
import { createHmac, randomUUID } from 'node:crypto';
import {
  invitationResponse,
  portfolioPresentSchema,
  registerResponseSchema,
  telegramInternalLinkResponseSchema,
  telegramLinkTokenSchema,
  telegramPollResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, internalOrigin, json, origin, post } from './http';

const password = 'MintyFlow portfolio notifications 2026';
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

async function join(inviter: string, portfolioId: string, member: { cookie: string }, role = 'VIEWER') {
  const invite = await json(await api(inviter, '/' + portfolioId + '/invitations', { role }), invitationResponse);
  expect((await api(member.cookie, '/accept', { token: invite.token })).status).toBe(201);
}

async function linkTelegram(cookie: string, base: number) {
  const link = await json(await telegramCall(cookie, '/link-token', {}), telegramLinkTokenSchema);
  const telegramId = String(base + Math.floor(Math.random() * 99999999));
  const chatId = telegramId;
  expect(
    await json(
      await internal('link', { token: link.token, telegramId, chatId, username: 'notify_' + telegramId }),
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
          upcoming: { enabled: false },
          overdue: { enabled: false },
          cashGap: { enabled: false },
          credit: { enabled: false },
          ownership: { enabled: true },
          portfolioDeleted: { enabled: true },
        },
      })
    ).status,
  ).toBe(204);
  await allowTelegramDetails(cookie);
  return { chatId, telegramId };
}

async function drain() {
  const messages: {
    id: string;
    chatId: string;
    kind: string;
    text: string;
    portfolioId: string | null;
    operationId: string | null;
    confirmable: boolean;
  }[] = [];
  for (let batch = 0; batch < 10; batch++) {
    const data = await json(await internal('poll', { limit: 100 }), telegramPollResponseSchema);
    if (!data.messages.length) break;
    messages.push(...data.messages);
    for (const message of data.messages) {
      expect((await internal('result', { id: message.id, ok: true })).status).toBe(204);
    }
  }
  return messages;
}

export function portfolioNotificationTests(adminCookie: () => string) {
  test('ownership transfer and portfolio deletion notify only current or former participants and respect settings', async () => {
    const admin = adminCookie();
    const suffix = randomUUID().slice(0, 8);
    const hub = await json(await api(admin, '', { name: 'Notify Hub ' + suffix }), portfolioPresentSchema);
    const owner = await register(admin, hub.id, 'MANAGER', `notify-owner-${suffix}@family.test`);
    const recipient = await register(admin, hub.id, 'MANAGER', `notify-recipient-${suffix}@family.test`);
    const viewer = await register(admin, hub.id, 'MANAGER', `notify-viewer-${suffix}@family.test`);
    const outsider = await register(admin, hub.id, 'MANAGER', `notify-outsider-${suffix}@family.test`);
    const ownerTg = await linkTelegram(owner.cookie, 810000000);
    const recipientTg = await linkTelegram(recipient.cookie, 820000000);
    const viewerTg = await linkTelegram(viewer.cookie, 830000000);
    const outsiderTg = await linkTelegram(outsider.cookie, 840000000);

    // Передача владения через «Участники»: уведомление получает только новый владелец.
    const shared = await json(
      await api(owner.cookie, '', { name: 'Передаваемый портфель' }),
      portfolioPresentSchema,
    );
    await join(owner.cookie, shared.id, recipient, 'MANAGER');
    await join(owner.cookie, shared.id, viewer, 'VIEWER');
    expect(
      (
        await api(owner.cookie, '/' + shared.id + '/members/' + recipient.user.id, {
          action: 'TRANSFER',
          password,
        })
      ).ok,
    ).toBe(true);
    let messages = await drain();
    const transfer = messages.find((message) => message.chatId === recipientTg.chatId);
    expect(transfer).toMatchObject({
      kind: 'ownership',
      portfolioId: shared.id,
      operationId: null,
      confirmable: false,
    });
    expect(transfer!.text).toContain('Передаваемый портфель');
    expect(transfer!.text).toContain(owner.email);
    expect(transfer!.text).toContain('Передал:');
    expect(transfer!.text).toContain('Когда:');
    expect(messages.filter((message) => message.chatId === ownerTg.chatId)).toEqual([]);
    expect(messages.filter((message) => message.chatId === viewerTg.chatId)).toEqual([]);
    expect(messages.filter((message) => message.chatId === outsiderTg.chatId)).toEqual([]);
    expect((await drain()).filter((message) => message.chatId === recipientTg.chatId)).toEqual([]);

    // Отключённые события портфеля подавляют уведомление о передаче.
    const muted = await json(await api(owner.cookie, '', { name: 'Тихая передача' }), portfolioPresentSchema);
    await join(owner.cookie, muted.id, recipient, 'MANAGER');
    expect(
      (
        await telegramCall(recipient.cookie, '/portfolios/' + muted.id, {
          enabled: true,
          custom: true,
          events: {
            upcoming: { enabled: false },
            overdue: { enabled: false },
            cashGap: { enabled: false },
            credit: { enabled: false },
            ownership: { enabled: false },
            portfolioDeleted: { enabled: false },
          },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await api(owner.cookie, '/' + muted.id + '/members/' + recipient.user.id, {
          action: 'TRANSFER',
          password,
        })
      ).ok,
    ).toBe(true);
    expect((await drain()).filter((message) => message.chatId === recipientTg.chatId)).toEqual([]);

    // Безвозвратное удаление из корзины уведомляет бывших участников, но не выключенный портфель и посторонних.
    const removed = await json(await api(owner.cookie, '', { name: 'Удаляемый общий' }), portfolioPresentSchema);
    await join(owner.cookie, removed.id, recipient, 'MANAGER');
    await join(owner.cookie, removed.id, viewer, 'VIEWER');
    const debit = removed.types.find((type) => type.base === 'DEBIT')!;
    expect(
      (
        await api(owner.cookie, '/' + removed.id + '/accounts', {
          name: 'Секретный счёт',
          typeId: debit.id,
          opening: '2026-12-01',
          balance: '1234567',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    expect(
      (await telegramCall(viewer.cookie, '/portfolios/' + removed.id, { enabled: false, custom: false })).status,
    ).toBe(204);
    expect(
      (await api(owner.cookie, '/' + removed.id + '/lifecycle', { action: 'TRASH', name: removed.name })).status,
    ).toBe(204);
    expect(
      (
        await api(owner.cookie, '/' + removed.id + '/lifecycle', {
          action: 'PURGE',
          name: removed.name,
          confirm: true,
          password,
        })
      ).status,
    ).toBe(204);
    messages = await drain();
    const deletion = messages.find((message) => message.chatId === recipientTg.chatId);
    expect(deletion).toMatchObject({
      kind: 'portfolioDeleted',
      portfolioId: null,
      operationId: null,
      confirmable: false,
    });
    expect(deletion!.text).toBe('Портфель, к которому у вас был доступ, удалён.');
    expect(deletion!.text).not.toContain(removed.name);
    expect(deletion!.text).not.toContain(owner.email);
    expect(deletion!.text).not.toMatch(/https?:|tg:|\/portfolios/);
    expect(deletion!.text).not.toContain('Секретный счёт');
    expect(deletion!.text).not.toContain('1234567');
    expect(messages.filter((message) => message.chatId === viewerTg.chatId)).toEqual([]);
    expect(messages.filter((message) => message.chatId === outsiderTg.chatId)).toEqual([]);
    expect(
      (await json(await api(recipient.cookie), workspaceDataSchema)).portfolios.some(
        (portfolio) => portfolio.id === removed.id,
      ),
    ).toBe(false);
    expect((await drain()).filter((message) => message.chatId === recipientTg.chatId)).toEqual([]);

    // Сброс данных: переданный портфель и удалённый портфель с участниками тоже создают события.
    const resetTransfer = await json(
      await api(owner.cookie, '', { name: 'Передача при сбросе' }),
      portfolioPresentSchema,
    );
    const resetDelete = await json(
      await api(owner.cookie, '', { name: 'Удаление при сбросе' }),
      portfolioPresentSchema,
    );
    await join(owner.cookie, resetTransfer.id, recipient, 'MANAGER');
    await join(owner.cookie, resetDelete.id, viewer, 'VIEWER');
    const reset = await fetch(origin + '/api/auth/danger/reset', {
      method: 'POST',
      headers: { cookie: owner.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        phrase: 'СБРОСИТЬ',
        password,
        transfers: [{ portfolioId: resetTransfer.id, recipientId: recipient.user.id }],
      }),
    });
    expect(reset.status).toBe(204);
    messages = await drain();
    expect(messages.find((message) => message.chatId === recipientTg.chatId)).toMatchObject({
      kind: 'ownership',
      portfolioId: resetTransfer.id,
    });
    expect(messages.find((message) => message.chatId === viewerTg.chatId)).toMatchObject({
      kind: 'portfolioDeleted',
      portfolioId: null,
    });
    expect(messages.find((message) => message.chatId === viewerTg.chatId)!.text).not.toContain(
      'Удаление при сбросе',
    );
    expect(messages.filter((message) => message.chatId === outsiderTg.chatId)).toEqual([]);
  });
}
