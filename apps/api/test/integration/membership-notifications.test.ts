import { initData } from './telegram';
import { randomUUID } from 'node:crypto';
import { invitationResponse } from '@mintyflow/contracts';
import { afterAll, expect, test } from 'vitest';
import { cookieName, newSession, tokenHash } from '../../src/access.js';
import { Database } from '../../src/database.js';
import { recalculateFinancialNotifications } from '../../src/financial-notifications.js';
import { forgetPortfolio, notifyMember } from '../../src/membership-notifications.js';
import { api, json, origin, post } from './http';

const db = new Database();
const users: string[] = [];
const portfolios: string[] = [];
afterAll(async () => {
  await db.portfolio.deleteMany({ where: { id: { in: portfolios } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function participant() {
  const { id } = await db.user.create({ data: {} });
  users.push(id);
  const device = await db.device.create({ data: { userId: id, clientHash: randomUUID() } });
  const { token, data } = newSession();
  await db.session.create({ data: { ...data, userId: id, deviceId: device.id } });
  return { id, cookie: cookieName + '=' + token };
}
async function fixture() {
  const owner = await participant(),
    guest = await participant(),
    other = await participant();
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: owner.id, name: 'Секрет 12345', color: '#123456' },
  });
  portfolios.push(portfolioId);
  const invite = async (recipientId?: string) => {
    const { token } = await json(
      await api(owner.cookie, '/' + portfolioId + '/invitations', { role: 'MANAGER', recipientId }),
      invitationResponse,
    );
    const { id } = await db.invitation.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) } });
    return { id, token };
  };
  const reply = (cookie: string, invitationId: string, decision = 'accept') =>
    api(cookie, '/invitations/reply', { invitationId, decision });
  const change = (action: string) => api(owner.cookie, '/' + portfolioId + '/members/' + guest.id, { action });
  const where = { userId: guest.id, portfolioId };
  const patch = (version: number) =>
    fetch(origin + '/api/notification-settings', {
      method: 'PATCH',
      headers: { origin, cookie: guest.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        version,
        changes: [{ scope: { portfolioId, type: 'upcoming' }, values: { daysBefore: 5 } }],
      }),
    });
  const settings = () => db.notificationSettings.findUniqueOrThrow({ where: { userId: guest.id } });
  return { owner, guest, other, portfolioId, invite, reply, change, where, patch, settings };
}

test('только адресат отвечает по UUID или токену, обычная ссылка не создаёт карточку', async () => {
  const { owner, guest, other, portfolioId, invite, reply } = await fixture();
  const plain = await invite();
  expect((await reply(guest.cookie, plain.id)).status).toBe(410);
  expect(await db.notification.count({ where: { reason: plain.id } })).toBe(0);
  expect((await api(other.cookie, '/accept', { token: plain.token })).ok).toBe(true);
  const first = await invite(guest.id);
  const cards = await db.notification.findMany({ where: { reason: first.id }, include: { events: true } });
  expect(cards).toMatchObject([
    {
      type: 'invitation',
      portfolioId: null,
      userId: guest.id,
      status: 'active',
    },
  ]);
  expect(cards[0]?.events[0]?.expiresAt).toBeInstanceOf(Date);
  expect(JSON.stringify(cards)).not.toContain(first.token);
  expect((await reply(other.cookie, first.id, 'decline')).status).toBe(410);
  expect((await api(other.cookie, '/accept', { token: first.token })).status).toBe(410);
  expect(
    (
      await post('/api/auth/register', {
        email: randomUUID() + '@example.test',
        password: 'MintyFlow invite 2026',
        invite: first.token,
      })
    ).status,
  ).toBe(410);
  const telegram = initData({ id: 7931000467 }, undefined, { start_param: 'invite_' + first.token });
  expect((await post('/api/auth/telegram/webapp', { initData: telegram, create: true })).status).toBe(410);
  expect(await (await reply(guest.cookie, first.id, 'decline')).json()).toEqual({ ok: true });
  expect((await api(guest.cookie, '/accept', { token: first.token })).status).toBe(410);
  const revoked = await invite(guest.id);
  expect((await api(owner.cookie, '/' + portfolioId + '/revoke-invitations', {})).ok).toBe(true);
  expect((await reply(guest.cookie, revoked.id)).status).toBe(410);
  expect(await db.notification.count({ where: { userId: guest.id } })).toBe(0);
  const expired = await invite(guest.id);
  await db.invitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
  expect((await reply(guest.cookie, expired.id)).status).toBe(410);
  const last = await invite(guest.id);
  const responses = await Promise.all([reply(guest.cookie, last.id), reply(guest.cookie, last.id)]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 410]);
  expect(await responses.find((r) => r.ok)!.json()).toEqual({ portfolioId });
  expect(await db.notification.count({ where: { userId: guest.id, type: 'invitation' } })).toBe(0);
});

test('назначение объединено со сроком, смена плательщика и понижение роли отменяют действия', async () => {
  const { owner, guest, portfolioId, invite, reply, where, change } = await fixture();
  await reply(guest.cookie, (await invite(guest.id)).id);
  const due = '2026-12-14';
  const { id: accountId } = await db.account.create({
    data: {
      name: 'Карта',
      opening: '2026-12-01',
      balance: 900000n,
      type: { create: { portfolioId, base: 'DEBIT' } },
    },
  });
  const { id: operationId } = await db.operation.create({
    data: {
      portfolioId,
      accountId,
      kind: 'EXPENSE',
      name: 'План',
      comment: '',
      planned: due,
      due,
      amount: 600000n,
    },
  });
  const path = '/' + portfolioId + '/operations/' + operationId;
  const assign = (payerId: string) => api(owner.cookie, path + '/payer', { payerId });
  const run = () =>
    db.$transaction((tx) =>
      recalculateFinancialNotifications(tx, {
        portfolioId,
        now: new Date('2026-12-12T12:00Z'),
        rulesFor: () => ({
          daysBefore: 2,
          daysAhead: 7,
          dueTime: '09:00',
          onlyAssigned: false,
          enabled: { upcoming: true, dueToday: true, overdue: true, assigned: true, cashGap: false, credit: false },
        }),
      }),
    );
  const cards = () => db.notification.findMany({ where: { ...where, operationId } });
  expect((await assign(guest.id)).ok).toBe(true);
  await run();
  expect(await cards()).toMatchObject([{ type: 'upcoming', assigned: true, remaining: 600000n }]);
  const payment = { amount: '200000', remainder: 'KEEP', date: '2026-12-12', accountId };
  expect((await api(guest.cookie, path + '/confirm', payment)).status).toBe(204);
  await run();
  expect(await cards()).toMatchObject([{ assigned: true, remaining: 400000n }]);
  await db.notification.updateMany({
    where: { ...where, operationId },
    data: { placement: 'snoozed', snoozedUntil: new Date('2026-12-14') },
  });
  await assign(owner.id);
  expect(await cards()).toMatchObject([{ assigned: false, status: 'stale', snoozedUntil: null }]);
  await run();
  expect(await cards()).toMatchObject([{ assigned: false, status: 'active' }]);
  await assign(guest.id);
  await run();
  expect((await change('VIEWER')).ok).toBe(true);
  await change('VIEWER');
  expect(await db.notification.count({ where: { ...where, type: 'roleChanged' } })).toBe(1);
  expect(await cards()).toMatchObject([{ assigned: false, status: 'stale' }]);
  expect((await api(guest.cookie, path + '/confirm', payment)).status).toBe(403);
  expect((await assign(guest.id)).status).toBe(400);
});

test('отзыв и выход удаляют очередь и исключения даже при одновременном PATCH и повторном входе', async () => {
  const { guest, portfolioId, invite, reply, where, change, patch, settings } = await fixture();
  const accept = async () => expect((await reply(guest.cookie, (await invite(guest.id)).id)).ok).toBe(true);
  await accept();
  await change('VIEWER');
  await db.telegramDelivery.create({
    data: { ...where, kind: 'upcoming', chatId: '1', dedupeKey: randomUUID(), text: '12345' },
  });
  const [save, revoke] = await Promise.all([patch(0), change('REVOKE')]);
  expect([200, 404, 409]).toContain(save.status);
  expect(revoke.status).toBe(204);
  expect(await db.telegramDelivery.count({ where })).toBe(0);
  expect(await db.notification.count({ where })).toBe(0);
  const safe = await db.notification.findMany({ where: { userId: guest.id }, include: { events: true } });
  expect(safe).toMatchObject([
    { type: 'accessRevoked', portfolioId: null, remaining: null, operationId: null, accountId: null, reason: null },
  ]);
  expect(JSON.stringify(safe)).not.toContain(portfolioId);
  const version = save.ok ? 2 : 1;
  expect(await settings()).toMatchObject({ version, preferences: [] });
  await accept();
  expect((await patch(version - 1)).status).toBe(409);
  expect((await patch(version)).ok).toBe(true);
  await expect(
    db.$transaction(async (tx) => {
      await forgetPortfolio(tx, portfolioId, guest.id);
      await notifyMember(tx, guest.id, { type: 'accessRevoked' });
      throw new Error('откат');
    }),
  ).rejects.toThrow('откат');
  expect((await settings()).preferences).toHaveLength(1);
  expect(await db.notification.count({ where: { userId: guest.id, type: 'accessRevoked' } })).toBe(1);
  expect((await api(guest.cookie, '/' + portfolioId + '/leave', {})).ok).toBe(true);
  expect(await settings()).toMatchObject({ version: version + 2, preferences: [] });
  const link = await invite(guest.id);
  expect((await api(guest.cookie, '/accept', { token: link.token })).ok).toBe(true);
  expect((await settings()).preferences).toEqual([]);
});

test('передача и удаление оставляют служебные события только законным получателям', async () => {
  const { guest, owner, other, portfolioId, invite, reply, change, patch, settings } = await fixture();
  await reply(guest.cookie, (await invite(guest.id)).id);
  await patch(0);
  expect((await change('TRANSFER')).ok).toBe(true);
  expect(await db.notification.findMany({ where: { portfolioId, type: 'ownership' } })).toMatchObject([
    { userId: guest.id },
  ]);
  const path = '/' + portfolioId + '/lifecycle';
  const name = 'Секрет 12345';
  expect((await api(guest.cookie, path, { action: 'TRASH', name })).ok).toBe(true);
  expect((await api(guest.cookie, path, { action: 'PURGE', name, confirm: true })).ok).toBe(true);
  const cards = await db.notification.findMany({
    where: { userId: { in: [owner.id, guest.id, other.id] } },
    include: { events: true },
  });
  expect(cards).toMatchObject([
    {
      userId: owner.id,
      type: 'portfolioDeleted',
      portfolioId: null,
      operationId: null,
      accountId: null,
      remaining: null,
      reason: null,
    },
  ]);
  expect(JSON.stringify(cards)).not.toContain(name);
  expect(JSON.stringify(cards)).not.toContain(portfolioId);
  expect(await settings()).toMatchObject({ version: 2, preferences: [] });
});
