import { test, expect } from 'vitest';
import { api } from './portfolios';

const origin = 'http://web:8080';
const password = 'MintyFlow test fixture 2026';

export function sharingTests(cookie: () => string) {
  test('invites are single-use, roles are scoped and ownership moves atomically', async () => {
    const register = (token: string, email: string) =>
      fetch(origin + '/api/auth/register', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, invite: token }),
      });
    const admin = cookie();
    const initial = await (await api(admin, '', { name: 'Дом' })).json();
    const link = await (await api(admin, '/' + initial.id + '/invitations', { role: 'VIEWER' })).json();
    const registered = await register(link.token, 'owner@family.test');
    const owner = registered.headers.get('set-cookie')!.split(';')[0];
    const { id } = await (await api(owner, '', { name: 'Общие' })).json();
    const path = '/' + id;
    expect((await api(admin, path + '/settings', { name: 'Чужой' })).status).toBe(404);
    const invite = async (role: string) => (await api(owner, path + '/invitations', { role })).json();
    expect((await api(owner, path + '/invitations', { role: 'OWNER' })).status).toBe(400);
    const { token, expiresAt } = await invite('VIEWER');
    expect(Math.round((Date.parse(expiresAt) - Date.now()) / 3600000)).toBe(24);
    const attempts = await Promise.all(['a@family.test', 'b@family.test'].map((email) => register(token, email)));
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 410]);
    const accepted = attempts.find((r) => r.ok)!;
    const guest = accepted.headers.get('set-cookie')!.split(';')[0];
    const { user } = await accepted.json();
    expect(user.isAdmin).toBe(false);
    const shared = async () => (await (await api(guest)).json()).portfolios;
    expect(await shared()).toEqual([expect.objectContaining({ id, role: 'VIEWER' })]);
    const settings = { name: 'Наш общий', color: '#114422', minimum: '110' };
    expect((await api(guest, path + '/settings', settings)).status).toBe(403);
    expect((await api(guest, path + '/operations/batch', { items: [{ id }], action: 'CANCEL' })).status).toBe(403);
    expect((await api(guest, path + '/categories', { name: 'Бензин' })).status).toBe(403);
    const member = path + '/members/' + user.id;
    const ops = path + '/operations';
    const plan = await (await api(owner, ops, { kind: 'EXPENSE', date: '2026-12-11', amount: '1000' })).json();
    const filter = { portfolios: [id], from: '2026-12-01', to: '2026-12-31' };
    expect(await (await api(guest, '/exchange/export', filter)).json()).toHaveLength(1);
    expect(
      (await api(guest, ops + '/import', { rows: [{ kind: 'INCOME', date: '2026-12-12', amount: '100' }] })).status,
    ).toBe(403);
    const remove = { action: 'TRASH', ids: [plan.id] };
    expect((await api(guest, ops + '/lifecycle', remove)).status).toBe(403);
    expect((await api(owner, member, { action: 'MANAGER' })).ok).toBe(true);
    expect((await api(guest, path + '/settings', settings)).ok).toBe(true);
    expect((await api(guest, path + '/categories', { name: 'Бензин' })).ok).toBe(true);
    expect((await api(guest, ops + '/lifecycle', remove)).status).toBe(204);
    expect((await api(guest, path + '/invitations', { role: 'VIEWER' })).status).toBe(403);
    expect((await api(owner, member, { action: 'REVOKE' })).ok).toBe(true);
    expect(await shared()).toEqual([]);
    expect((await api(guest, '/exchange/export', filter)).status).toBe(404);
    expect((await api(guest, ops + '/history')).status).toBe(404);
    const [audit] = await (await api(owner, ops + '/history')).json();
    expect(audit.author).toBe('owner@family.test');
    expect(audit.changes[0].author).toBe(user.email);
    expect((await api(guest, path + '/settings', settings)).status).toBe(404);
    const second = await invite('MANAGER');
    const accept = () => api(guest, '/accept', { token: second.token });
    expect((await Promise.all([accept(), accept()])).map((r) => r.status).sort()).toEqual([201, 410]);
    expect((await api(owner, member, { action: 'TRANSFER', password: 'incorrect' })).status).toBe(401);
    const stale = await invite('VIEWER');
    expect((await api(owner, member, { action: 'TRANSFER', password })).ok).toBe(true);
    expect((await shared())[0].role).toBe('OWNER');
    expect((await register(stale.token, 'c@family.test')).status).toBe(410);
    expect((await api(owner, path + '/invitations', { role: 'VIEWER' })).status).toBe(403);
    expect((await api(owner, path + '/leave', {})).ok).toBe(true);
    expect((await api(owner, path + '/settings', settings)).status).toBe(404);
    expect((await api(guest, path + '/leave', {})).status).toBe(403);
  });
}
