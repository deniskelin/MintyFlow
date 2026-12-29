import { deliveryPageSchema } from '@mintyflow/contracts';
import { recordAttempt } from '../../src/notification-deliveries.js';
import { randomUUID } from 'node:crypto';
import {
  notificationCardSchema,
  notificationPageSchema,
  notificationResultSchema,
  notificationSummarySchema,
} from '@mintyflow/contracts';
import { test, expect, onTestFinished } from 'vitest';
import { newSession, cookieName } from '../../src/access.js';
import { Database } from '../../src/database.js';
import { maintainNotifications } from '../../src/notifications.js';
import { origin, json, post } from './http';

const path = '/api/notifications';
const get = (cookie: string, suffix = '') => fetch(origin + path + suffix, { headers: { cookie } });
const act = (cookie: string, body: object) => post(path + '/actions', body, cookie);
const readPage = async (cookie: string, suffix = '') => json(await get(cookie, suffix), notificationPageSchema);
const summary = async (cookie: string) => json(await get(cookie, '/summary'), notificationSummarySchema);
const detail = async (cookie: string, id: string) => json(await get(cookie, '/' + id), notificationCardSchema);
const item = (id: string, version = 1) => ({ items: [{ id, version }] });

async function fixture() {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: { isAdmin: true } });
  const owner = await db.user.create({ data: {} });
  const { id: portfolioId } = await db.portfolio.create({
    data: { ownerId: owner.id, name: 'Закрытые данные', color: '#123456' },
  });
  onTestFinished(async () => {
    await db.portfolio.delete({ where: { id: portfolioId } });
    await db.user.deleteMany({ where: { id: { in: [userId, owner.id] } } });
    await db.$disconnect();
  });
  async function client(id: string) {
    const session = newSession();
    await db.device.create({
      data: { userId: id, clientHash: randomUUID(), sessions: { create: { ...session.data, userId: id } } },
    });
    return cookieName + '=' + session.token;
  }
  const base = {
    userId,
    sourceVersion: 1,
    importance: 'important',
    type: 'accessRevoked',
    status: 'informational',
  };
  const add = () => db.notification.create({ data: { ...base, cardKey: randomUUID() } });
  return {
    db,
    base,
    add,
    portfolioId,
    userId,
    first: await client(userId),
    second: await client(userId),
    other: await client(owner.id),
  };
}

test('снимок нескольких страниц исключает новые и изменённые записи, повтор безопасен между сеансами', async () => {
  const { first, second, other, add } = await fixture();
  await Promise.all([add(), add(), add()]);
  const page = await readPage(first, '?section=unread&limit=2');
  expect(page.total).toBe(3);
  const latest = await add();
  const next = await readPage(second, '?section=unread&limit=2&cursor=' + page.nextCursor);
  expect(next.snapshot).toBe(page.snapshot);
  expect(new Set([...page.items, ...next.items].map((c) => c.id)).size).toBe(3);
  expect(next.nextCursor).toBeNull();
  const { id } = page.items[0]!;
  expect((await detail(second, id)).readAt).toBeNull();
  const save = { requestId: randomUUID(), command: 'save', targets: item(id) };
  expect((await act(other, save)).status).toBe(404);
  expect((await get(other, '/' + id)).status).toBe(404);
  expect((await act(first, save)).ok).toBe(true);
  expect((await act(first, { ...save, requestId: randomUUID() })).status).toBe(409);
  const body = {
    requestId: randomUUID(),
    command: 'read',
    targets: { filter: { section: 'unread' }, snapshot: page.snapshot },
  };
  expect((await act(other, body)).status).toBe(404);
  expect((await act(first, { ...body, targets: { ...body.targets, filter: {} } })).status).toBe(400);
  const [a, b] = await Promise.all(
    [first, second].map(async (c) => json(await act(c, body), notificationResultSchema)),
  );
  expect(a).toEqual(b);
  expect(a).toMatchObject({ changed: 2, skipped: 1, summary: { unread: 2 } });
  expect((await act(first, { ...body, command: 'archive' })).status).toBe(409);
  expect((await detail(first, latest.id)).readAt).toBeNull();
  expect((await act(second, { command: 'read', requestId: randomUUID(), targets: item(id, 2) })).ok).toBe(true);
  expect((await act(first, { command: 'archive', requestId: randomUUID(), targets: item(id, 3) })).ok).toBe(true);
  expect((await readPage(second, '?section=saved')).items).toMatchObject([
    { id, placement: { kind: 'archive' }, version: 4 },
  ]);
  expect(await summary(second)).toMatchObject({ unread: 1, important: 1, attention: 0 });
  expect(await json(await act(first, body), notificationResultSchema)).toEqual(a);
  expect((await get('')).status).toBe(401);
  expect((await post(path + '/actions', save, first, 'https://invalid.test')).status).toBe(403);
  expect((await get(first, '?from=2026-12-01&to=2026-01-01')).status).toBe(400);
});

test('смена роли, назначения и отзыв доступа действуют до отмены карточек, отсрочка не меняет план', async () => {
  const { db, base, userId, portfolioId, first, second } = await fixture();
  const where = { portfolioId_userId: { portfolioId, userId } };
  await db.membership.create({ data: { portfolioId, userId, role: 'MANAGER' } });
  const due = '2026-12-29';
  const account = await db.account.create({
    data: { name: 'Карта', opening: due, balance: 600000n, type: { create: { portfolioId, base: 'DEBIT' } } },
  });
  const operation = await db.operation.create({
    data: {
      portfolioId,
      kind: 'EXPENSE',
      name: 'План',
      comment: '',
      planned: due,
      due,
      payerId: userId,
      accountId: account.id,
      amount: 600000n,
    },
  });
  const { id } = await db.notification.create({
    data: {
      ...base,
      cardKey: randomUUID(),
      portfolioId,
      type: 'upcoming',
      status: 'active',
      operationId: operation.id,
      date: due,
      assigned: true,
      remaining: 600000n,
    },
  });
  expect((await detail(first, id)).actions).toContain('confirm');
  const snooze = {
    command: 'snooze',
    targets: item(id),
    requestId: randomUUID(),
    until: new Date(Date.now() + 3600000).toISOString(),
  };
  expect((await act(first, { ...snooze, until: '2020-01-01T00:00:00Z' })).status).toBe(400);
  expect((await act(first, snooze)).ok).toBe(true);
  expect(await summary(second)).toMatchObject({ attention: 0, unread: 0 });
  expect((await readPage(second, '?section=snoozed')).items).toMatchObject([
    { id, placement: { until: snooze.until } },
  ]);
  expect(await db.operation.findUnique({ where: { id: operation.id } })).toEqual(operation);
  await db.notification.update({ where: { id }, data: { snoozedUntil: new Date(0), readAt: new Date() } });
  expect(await detail(second, id)).toMatchObject({ placement: { kind: 'inbox' }, version: 3, readAt: null });
  await db.membership.update({ where, data: { role: 'VIEWER' } });
  expect((await detail(first, id)).actions).toEqual(['open', 'snooze']);
  await db.notification.update({ where: { id }, data: { type: 'assigned' } });
  expect((await get(first, '/' + id)).status).toBe(404);
  await db.notification.update({ where: { id }, data: { type: 'upcoming' } });
  const { snapshot } = await readPage(first);
  await db.membership.delete({ where });
  const result = await act(second, {
    command: 'archive',
    requestId: randomUUID(),
    targets: { filter: {}, snapshot },
  });
  expect(await json(result, notificationResultSchema)).toMatchObject({ changed: 0, skipped: 1 });
  expect((await get(first, '/' + id)).status).toBe(404);
  expect((await readPage(second, '?section=all')).total).toBe(0);
  expect(await summary(first)).toMatchObject({ unread: 0, attention: 0 });
  expect((await act(first, { command: 'read', targets: item(id, 3), requestId: randomUUID() })).status).toBe(404);
});

test('приглашение доступно только адресату до отзыва, служебные сообщения обезличены, очистка сохраняет активные задачи', async () => {
  const { db, base, userId, portfolioId, first } = await fixture();
  const invitation = await db.invitation.create({
    data: {
      portfolioId,
      role: 'VIEWER',
      tokenHash: randomUUID(),
      recipientId: userId,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const old = new Date(Date.now() - 91 * 86400000);
  const { id } = await db.notification.create({
    data: {
      ...base,
      cardKey: randomUUID(),
      type: 'invitation',
      reason: invitation.id,
      status: 'active',
      updatedAt: old,
    },
  });
  const card = await detail(first, id);
  expect(card.invitationId).toBe(invitation.id);
  expect(card.actions).toContain('accept');
  expect(card).not.toHaveProperty('portfolioId');
  expect(JSON.stringify(card)).not.toContain('Закрытые данные');
  await maintainNotifications(db, new Date());
  expect(await db.notification.count({ where: { id } })).toBe(1);
  await db.invitation.update({ where: { id: invitation.id }, data: { recipientId: null } });
  expect((await get(first, '/' + id)).status).toBe(404);
  await db.invitation.update({ where: { id: invitation.id }, data: { recipientId: userId, expiresAt: old } });
  expect((await get(first, '/' + id)).status).toBe(404);
  await db.invitation.delete({ where: { id: invitation.id } });
  expect((await get(first, '/' + id)).status).toBe(404);
  const safe = await db.notification.create({
    data: { ...base, cardKey: randomUUID(), portfolioId, operationId: randomUUID(), remaining: 4000n },
  });
  const message = await detail(first, safe.id);
  expect(message.actions).toEqual([]);
  for (const key of ['portfolioId', 'operationId', 'remaining']) expect(message).not.toHaveProperty(key);
  await db.notification.update({ where: { id: safe.id }, data: { updatedAt: old } });
  await maintainNotifications(db, new Date());
  expect(await db.notification.findUnique({ where: { id: safe.id } })).toBeNull();
  expect(await db.notification.count({ where: { id } })).toBe(1);
});

test('история ограничена получателем и 30 днями, результат не возвращается в очередь', async () => {
  const { first, other, db, userId } = await fixture();
  const row = {
    deliveryId: randomUUID(),
    attempt: 1,
    userId,
    channel: 'telegram' as const,
    at: new Date(),
    status: 'processing' as const,
    reason: null,
  };
  await recordAttempt(db, { ...row, status: 'pending' });
  await recordAttempt(db, row);
  await recordAttempt(db, { ...row, status: 'failed', reason: 'blocked' });
  await recordAttempt(db, row);
  await recordAttempt(db, { ...row, attempt: 2, at: new Date(Date.now() - 31 * 86400000) });
  const history = async (cookie: string) =>
    json(
      await fetch(origin + '/api/notification-deliveries?channel=telegram', { headers: { cookie } }),
      deliveryPageSchema,
    );
  expect((await history(other)).items).toEqual([]);
  const id = row.deliveryId;
  expect((await history(first)).items).toEqual([
    { id, channel: 'telegram', at: row.at.toISOString(), status: 'failed', reason: 'blocked' },
  ]);
  await maintainNotifications(db, new Date());
  expect(await db.deliveryAttempt.count({ where: { userId } })).toBe(1);
});
test('очистка по снимку сохраняет активные и непрочитанные, срок индивидуален', async () => {
  const { first, db, base, userId, add } = await fixture();
  await add();
  const old = new Date(Date.now() - 40 * 86400000);
  await db.notificationSettings.create({ data: { userId, historyDays: 30 } });
  await db.notification.createMany({
    data: [
      { ...base, cardKey: randomUUID(), updatedAt: old },
      { ...base, cardKey: randomUUID(), readAt: old },
      { ...base, cardKey: randomUUID(), updatedAt: old, readAt: old, status: 'active' },
    ],
  });
  const filter = { section: 'all', clearable: 'true', search: 'ДОСТУП' };
  const { snapshot, total } = await readPage(first, '?' + new URLSearchParams(filter).toString());
  expect(total).toBe(1);
  const body = { command: 'clear', requestId: randomUUID(), targets: { filter, snapshot } };
  expect(await json(await act(first, body), notificationResultSchema)).toMatchObject({ changed: 1 });
  expect(await json(await act(first, body), notificationResultSchema)).toMatchObject({ changed: 1 });
  await maintainNotifications(db, new Date());
  expect(await db.notification.count({ where: { userId } })).toBe(2);
});
