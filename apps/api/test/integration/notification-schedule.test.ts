import { randomUUID } from 'node:crypto';
import { notificationSettingsSchema } from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { cookieName, newSession } from '../../src/access.js';
import { Database } from '../../src/database.js';
import { forgetPortfolio } from '../../src/membership-notifications.js';
import { json, origin } from './http';

test('расписание и матрица используют общую версию, доступ и очередь пересчёта', async () => {
  const db = new Database();
  const { id: userId } = await db.user.create({ data: {} });
  try {
    const login = newSession();
    const { id: deviceId } = await db.device.create({ data: { userId, clientHash: randomUUID() } });
    await db.session.create({ data: { userId, deviceId, ...login.data } });
    const { id: portfolioId } = await db.portfolio.create({
      data: { ownerId: userId, name: 'План', color: '#123456' },
    });
    const request = (body?: object) =>
      fetch(origin + '/api/notification-settings', {
        method: body ? 'PATCH' : 'GET',
        headers: { cookie: cookieName + '=' + login.token, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const settings = async (body?: object) => json(await request(body), notificationSettingsSchema);
    const digest = {
      frequency: 'daily',
      time: '09:00',
      channels: ['center', 'push'],
      sections: ['today'],
      portfolioIds: [portfolioId],
      splitByPortfolio: false,
      skipEmpty: true,
    };
    const initial = await settings();
    expect(initial.schedule).toBeUndefined();
    for (const type of ['digest', 'news'] as const) {
      expect(initial.catalog).not.toContain(type);
      const changes = [{ scope: { type, channel: 'center' }, values: { mode: 'immediate' } }];
      expect((await request({ version: 0, changes })).status).toBe(400);
    }
    const save = (schedule: object) => request({ version: 0, changes: [], schedule });
    expect((await save({ digests: [{ ...digest, portfolioIds: [randomUUID()] }] })).status).toBe(404);
    expect((await save({ vacation: { until: '2000-01-01T00:00:00Z', allowedTypes: [] } })).status).toBe(400);
    const schedule = { digests: [digest], quietExit: 'digest' };
    const responses = await Promise.all([save(schedule), save(schedule)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await settings()).toMatchObject({ version: 1, schedule, channels: initial.channels });
    expect(await db.notificationJob.findUnique({ where: { portfolioId } })).toMatchObject({
      pending: true,
      sourceVersion: 1,
    });
    const changes = [{ scope: { channel: 'center', type: 'upcoming' }, values: { mode: 'off' } }];
    const profile = await settings({ version: 1, changes, schedule: { profile: 'minimal', quietExit: null } });
    expect(profile.schedule).toEqual({ profile: 'minimal', digests: [digest] });
    expect(profile.channels).toEqual(initial.channels);
    expect(profile.preferences).toEqual(changes);
    expect((await request({ version: 1, changes })).status).toBe(409);
    const vacation = { until: new Date(Date.now() + 60000).toISOString(), allowedTypes: ['overdue'] };
    const away = await settings({ version: 2, changes: [], schedule: { vacation } });
    expect(away.schedule).toMatchObject({ profile: 'minimal', vacation });
    expect(away.effective.find((r) => r.channel === 'center' && r.type === 'credit')?.mode).toBe('off');
    expect(away.preferences).toEqual(changes);
    await db.portfolio.update({ where: { id: portfolioId }, data: { archived: true } });
    expect((await settings()).schedule?.digests).toEqual([]);
    const reset = await settings({
      version: 3,
      changes: [{ scope: {}, values: { counter: 'important' } }],
      schedule: { vacation: null, digests: null },
    });
    expect(reset.schedule).toEqual({ profile: 'custom' });
    expect(reset.effective.find((r) => r.channel === 'center' && r.type === 'credit')?.mode).toBe('immediate');
    expect(await settings()).toEqual(reset);
    await db.portfolio.update({ where: { id: portfolioId }, data: { archived: false } });
    await settings({ version: reset.version, changes: [], schedule: { digests: [digest] } });
    await db.$transaction((tx) => forgetPortfolio(tx, portfolioId, userId));
    // Доступ снова есть, но ранее отозванная подписка не должна восстановиться.
    const restored = await settings();
    expect(restored.schedule?.digests).toEqual([]);
    expect(restored.preferences).toEqual(reset.preferences);
    expect(restored.version).toBe(reset.version + 2);
  } finally {
    await db.portfolio.deleteMany({ where: { ownerId: userId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
