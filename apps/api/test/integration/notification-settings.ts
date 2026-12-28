import { randomUUID } from 'node:crypto';
import {
  invitationResponse,
  notificationSettingsSchema,
  portfolioPresentSchema,
  registerResponseSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, origin, post } from './http';

function request(cookie: string, body?: object, portfolioId?: string, requestOrigin = origin) {
  return fetch(origin + '/api/notification-settings' + (portfolioId ? '?portfolioId=' + portfolioId : ''), {
    method: body ? 'PATCH' : 'GET',
    headers: { cookie, origin: requestOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function notificationSettingsTests(ownerCookie: () => string) {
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
    expect(await read()).toMatchObject({ version: 4, preferences: [] });
  });
}
