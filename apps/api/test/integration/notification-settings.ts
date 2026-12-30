import { randomUUID } from 'node:crypto';
import {
  channelConnectionsSchema,
  invitationResponse,
  notificationSettingsSchema,
  portfolioPresentSchema,
  registerResponseSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { cookieName, newSession } from '../../src/access.js';
import { Database } from '../../src/database.js';
import { api, json, origin, post } from './http';

function request(cookie: string, body?: object, portfolioId?: string, requestOrigin = origin) {
  return fetch(origin + '/api/notification-settings' + (portfolioId ? '?portfolioId=' + portfolioId : ''), {
    method: body ? 'PATCH' : 'GET',
    headers: { cookie, origin: requestOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function notificationSettingsTests(ownerCookie: () => string) {
  test('16. Смена почты отменяет подтверждение, выход отключает Push только на текущем устройстве', async () => {
    const db = new Database();
    const email = randomUUID() + '@example.test';
    const { id: userId } = await db.user.create({
      data: { email, emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: new Date() } } },
    });
    const path = '/api/notification-channels';
    const list = (cookie: string) => fetch(origin + path, { headers: { cookie } });
    const connections = async (cookie: string) => json(await list(cookie), channelConnectionsSchema);
    const device = async (name: string) => {
      const login = newSession();
      const { id: deviceId } = await db.device.create({ data: { userId, clientHash: randomUUID() } });
      const { id: sessionId } = await db.session.create({ data: { userId, deviceId, ...login.data } });
      const { id, version } = await db.pushSubscription.create({ data: { userId, sessionId, name } });
      return { cookie: cookieName + '=' + login.token, id, version };
    };
    try {
      const phone = await device('Телефон');
      const desktop = await device('Компьютер');
      const initial = await connections(phone.cookie);
      expect(initial.email.verified).toBe(true);
      expect(initial.devices).toHaveLength(2);
      expect(initial.devices.find((d) => d.current)?.id).toBe(phone.id);
      const command = { action: 'disablePush', id: desktop.id, version: desktop.version };
      expect((await post(path, command, ownerCookie())).status).toBe(404);
      expect((await connections(ownerCookie())).devices.some((d) => d.id === desktop.id)).toBe(false);

      await db.user.update({ where: { id: userId }, data: { email: randomUUID() + '@example.test' } });
      expect((await connections(desktop.cookie)).email.verified).toBe(false);
      await db.user.update({ where: { id: userId }, data: { email } });
      expect((await connections(phone.cookie)).email.verified).toBe(false);
      for (let i = 0; i < 2; i++) expect((await post('/api/auth/logout', {}, phone.cookie)).status).toBe(204);
      expect((await list(phone.cookie)).status).toBe(401);
      expect((await connections(desktop.cookie)).devices).toEqual([
        { id: desktop.id, version: desktop.version, name: 'Компьютер', current: true, state: 'active' },
      ]);
      expect(await db.pushSubscription.count({ where: { userId } })).toBe(1);
      await db.user.delete({ where: { id: userId } });
      expect(await db.pushSubscription.count({ where: { userId } })).toBe(0);
    } finally {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  });

  test('notification settings protect concurrent edits and revoked portfolio exceptions', async () => {
    const owner = ownerCookie();
    const { id: portfolioId } = await json(
      await api(owner, '', { name: 'Настройки уведомлений' }),
      portfolioPresentSchema,
    );
    const invite = await json(
      await api(owner, '/' + portfolioId + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const registration = await post('/api/auth/register', {
      email: randomUUID() + '@example.test',
      password: 'MintyFlow settings 2026',
      invite: invite.token,
    });
    const guest = registration.headers.get('set-cookie')!.split(';')[0]!;
    const { user } = await json(registration, registerResponseSchema);
    const read = async (id?: string) => json(await request(guest, undefined, id), notificationSettingsSchema);
    expect((await request('')).status).toBe(401);
    expect((await request(guest, {}, undefined, 'https://invalid.test')).status).toBe(403);
    expect(await read()).toMatchObject({ version: 0, preferences: [] });
    const scope = { portfolioId, type: 'upcoming' };
    const save = (version: number, daysBefore: number | null) =>
      request(guest, { version, changes: [{ scope, values: { daysBefore } }] });
    for (const version of [0, 1]) {
      const results = await Promise.all([save(version, 5), save(version, 6)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const saved = await json(
        results.find((r) => r.ok)!,
        notificationSettingsSchema,
      );
      expect(saved.version).toBe(version + 1);
      expect(await read(portfolioId)).toEqual(saved);
    }
    expect((await json(await request(owner), notificationSettingsSchema)).preferences).toEqual([]);
    const reset = await json(await save(2, null), notificationSettingsSchema);
    expect(reset.preferences).toEqual([]);
    expect(
      reset.effective.find((item) => item.type === 'upcoming' && item.channel === 'center')?.values.daysBefore,
    ).toBe(2);
    for (const values of [{ pause: '2000-01-01T00:00:00Z' }, { quiet: { start: '22:00', end: '22:00' } }]) {
      expect((await request(guest, { version: 3, changes: [{ scope: {}, values }] })).status).toBe(400);
    }
    expect((await post('/api/auth/timezone', { timezone: 'Asia/Tokyo' }, guest)).ok).toBe(true);
    expect((await read()).timezone).toBe('Asia/Tokyo');
    expect((await save(3, 5)).ok).toBe(true);
    expect((await api(owner, '/' + portfolioId + '/members/' + user.id, { action: 'REVOKE' })).ok).toBe(true);
    expect((await request(guest, undefined, portfolioId)).status).toBe(404);
    expect(
      (
        await request(guest, {
          version: 4,
          changes: [
            { scope: {}, values: { enabled: false } },
            { scope, values: { daysBefore: 7 } },
          ],
        })
      ).status,
    ).toBe(404);
    expect(await read()).toMatchObject({ version: 5, preferences: [] });
  });
}
