import {
  exportRowListSchema,
  historyRowListSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  registerResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json, post } from './http';

const password = 'MintyFlow test fixture 2026';

export function sharingTests(cookie: () => string) {
  test('invites are single-use, roles are scoped and ownership moves atomically', async () => {
    const admin = cookie();
    const initial = await json(await api(admin, '', { name: 'Дом' }), portfolioPresentSchema);
    const link = await json(
      await api(admin, '/' + initial.id + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const registered = await post('/api/auth/register', {
      email: 'owner@family.test',
      password,
      invite: link.token,
    });
    const owner = registered.headers.get('set-cookie')!.split(';')[0]!;
    const { id } = await json(await api(owner, '', { name: 'Общие' }), portfolioPresentSchema);
    const path = '/' + id;
    expect((await api(admin, path + '/settings', { name: 'Чужой' })).status).toBe(404);
    const invite = async (role: string) =>
      await json(await api(owner, path + '/invitations', { role }), invitationResponse);
    expect((await api(owner, path + '/invitations', { role: 'OWNER' })).status).toBe(400);
    const { token, expiresAt } = await invite('VIEWER');
    expect(Math.round((Date.parse(expiresAt) - Date.now()) / 3600000)).toBe(24);
    const attempts = await Promise.all(
      ['a@family.test', 'b@family.test'].map((email) =>
        post('/api/auth/register', { email, password, invite: token }),
      ),
    );
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 410]);
    const accepted = attempts.find((r) => r.ok)!;
    const guest = accepted.headers.get('set-cookie')!.split(';')[0]!;
    const { user } = await json(accepted, registerResponseSchema);
    expect(user.isAdmin).toBe(false);
    const shared = async () => (await json(await api(guest), workspaceDataSchema)).portfolios;
    expect(await shared()).toEqual([expect.objectContaining({ id, role: 'VIEWER' })]);
    const intro = (body: object) => api(guest, '/intro', body);

    async function workspace() {
      return json(await api(guest), workspaceDataSchema);
    }
    expect(await workspace()).toMatchObject({ welcomeId: id, onboarded: true, seenHints: [] });
    expect((await intro({ action: 'welcome', id: initial.id })).status).toBe(204);
    expect((await workspace()).welcomeId).toBe(id);
    expect((await intro({ action: 'welcome', id })).status).toBe(204);
    expect((await workspace()).welcomeId).toBeUndefined();
    expect(await shared()).toHaveLength(1);
    expect((await intro({ action: 'hint', hint: 'unknown' })).status).toBe(400);
    await Promise.all(['accounts', 'accounts', 'disabled'].map((hint) => intro({ action: 'hint', hint })));
    expect((await workspace()).seenHints?.sort()).toEqual(['accounts', 'disabled']);
    expect((await json(await api(owner), workspaceDataSchema)).seenHints).toEqual([]);
    expect((await intro({ action: 'start', revision: 0 })).status).toBe(204);
    expect((await intro({ action: 'goals', goals: ['family'], revision: 1 })).status).toBe(204);
    const choose = { action: 'portfolio', family: true, id, revision: 2 };
    expect((await intro(choose)).status).toBe(403);
    const settings = { name: 'Наш общий', color: '#114422', minimum: '110' };
    expect((await api(guest, path + '/settings', settings)).status).toBe(403);
    expect((await api(guest, path + '/operations/batch', { items: [{ id }], action: 'CANCEL' })).status).toBe(403);
    expect((await api(guest, path + '/categories', { name: 'Бензин' })).status).toBe(403);
    const member = path + '/members/' + user.id;
    const ops = path + '/operations';
    const plan = await json(
      await api(owner, ops, { kind: 'EXPENSE', date: '2026-12-11', amount: '1000' }),
      idResponse,
    );
    const filter = { portfolios: [id], from: '2026-12-01', to: '2026-12-31' };
    expect(await json(await api(guest, '/exchange/export', filter), exportRowListSchema)).toHaveLength(1);
    expect(
      (await api(guest, ops + '/import', { rows: [{ kind: 'INCOME', date: '2026-12-12', amount: '100' }] })).status,
    ).toBe(403);
    const remove = { action: 'TRASH', ids: [plan.id] };
    expect((await api(guest, ops + '/lifecycle', remove)).status).toBe(403);
    expect((await api(owner, member, { action: 'MANAGER' })).ok).toBe(true);
    expect((await intro(choose)).status).toBe(204);
    expect((await json(await api(guest), workspaceDataSchema)).intro?.portfolioId).toBe(id);
    expect((await api(guest, path + '/settings', settings)).ok).toBe(true);
    expect((await api(guest, path + '/categories', { name: 'Бензин' })).ok).toBe(true);
    expect((await api(guest, ops + '/lifecycle', remove)).status).toBe(204);
    expect((await api(guest, path + '/invitations', { role: 'VIEWER' })).status).toBe(403);
    expect((await api(owner, member, { action: 'REVOKE' })).ok).toBe(true);
    expect(await shared()).toEqual([]);
    const revoked = (await json(await api(guest), workspaceDataSchema)).intro;
    expect(revoked?.portfolioId).toBeUndefined();
    expect(revoked?.links).toEqual({});
    expect((await intro({ action: 'next', revision: 3 })).status).toBe(409);
    expect((await api(guest, '/exchange/export', filter)).status).toBe(404);
    expect((await api(guest, ops + '/history')).status).toBe(404);
    const [audit] = await json(await api(owner, ops + '/history'), historyRowListSchema);
    expect(audit!.author).toBe('owner@family.test');
    expect(audit!.changes[0]!.author).toBe(user.email);
    expect((await api(guest, path + '/settings', settings)).status).toBe(404);
    const second = await invite('MANAGER');
    const accept = () => api(guest, '/accept', { token: second.token });
    expect((await Promise.all([accept(), accept()])).map((r) => r.status).sort()).toEqual([201, 410]);
    expect(await workspace()).toMatchObject({ welcomeId: id, portfolios: [{ role: 'MANAGER' }] });
    expect((await api(owner, member, { action: 'TRANSFER', password: 'incorrect' })).status).toBe(401);
    const stale = await invite('VIEWER');
    expect((await api(owner, member, { action: 'TRANSFER', password })).ok).toBe(true);
    expect((await shared())[0]!.role).toBe('OWNER');
    expect((await workspace()).welcomeId).toBeUndefined();
    expect(
      (await post('/api/auth/register', { email: 'c@family.test', password, invite: stale.token })).status,
    ).toBe(410);
    expect((await api(owner, path + '/invitations', { role: 'VIEWER' })).status).toBe(403);
    expect((await api(owner, path + '/leave', {})).ok).toBe(true);
    expect((await api(owner, path + '/settings', settings)).status).toBe(404);
    expect((await api(guest, path + '/leave', {})).status).toBe(403);
  });
}
