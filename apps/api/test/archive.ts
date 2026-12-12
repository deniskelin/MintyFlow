import { test, expect } from 'vitest';
import { api } from './portfolios';

export function archiveTests(cookie: () => string) {
  test('archive excludes balances, trash requires a name and a second confirmation for permanent deletion', async () => {
    const password = 'Archive test fixture 2026';
    const initial = await (await api(cookie(), '', { name: 'Доступ' })).json();
    const link = await (await api(cookie(), '/' + initial.id + '/invitations', { role: 'MANAGER' })).json();
    const origin = 'http://web:8080';
    const registration = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'archive@family.test', password, invite: link.token }),
    });
    const token = registration.headers.get('set-cookie')!.split(';')[0];
    const call = (path: string, data?: object) => api(token, path, data);
    expect((await call('/' + initial.id + '/lifecycle', { action: 'ARCHIVE' })).status).toBe(403);
    const name = 'Запас';
    const { id, types } = await (await call('', { name })).json();
    const path = '/' + id;
    const account = { name: 'Мой счёт', opening: '2026-01-01', typeId: types[0].id, balance: '350000' };
    const state = async () => await (await call('?date=2026-02-01')).json();
    const manage = (action: string, extra = {}) => call(path + '/lifecycle', { action, ...extra });
    expect((await call(path + '/accounts', account)).ok).toBe(true);
    expect(
      (await call('/' + initial.id + '/accounts', { ...account, typeId: initial.types[0].id, balance: '-90000' }))
        .ok,
    ).toBe(true);
    expect((await state()).summary.free).toBe('260000');
    expect((await call('/selection', { ids: [initial.id, id] })).ok).toBe(true);
    expect((await state()).summary.free).toBe('260000');
    expect((await call('/selection', { ids: [id, id] })).status).toBe(400);
    expect((await call('/selection', { ids: [id] })).ok).toBe(true);
    expect((await state()).selection).toEqual([id]);
    expect((await state()).summary.free).toBe('350000');
    expect((await manage('ARCHIVE')).ok).toBe(true);
    expect((await state()).summary.free).toBe('0');
    expect((await call(path + '/accounts', account)).status).toBe(403);
    expect((await manage('RESTORE')).ok).toBe(true);
    expect((await state()).summary.free).toBe('350000');
    expect((await manage('TRASH', { name: 'Ошибка' })).status).toBe(400);
    expect((await manage('TRASH', { name })).ok).toBe(true);
    const deleted = await state();
    expect(deleted.portfolios.some((p: { id: string }) => p.id === id)).toBe(false);
    const entry = deleted.trash.find((p: { id: string }) => p.id === id);
    expect(Math.round((Date.parse(entry.purgeAt) - Date.now()) / 86400000)).toBe(30);
    expect((await manage('RESTORE')).ok).toBe(true);
    expect((await state()).summary.free).toBe('350000');
    expect((await manage('PURGE', { name, confirm: true, password })).status).toBe(400);
    expect((await manage('TRASH', { name })).ok).toBe(true);
    expect((await manage('PURGE', { name })).status).toBe(400);
    expect((await manage('PURGE', { name, confirm: true, password: 'wrong' })).status).toBe(401);
    expect((await manage('PURGE', { name, confirm: true, password })).ok).toBe(true);
    expect((await manage('RESTORE')).status).toBe(404);
    expect((await state()).trash).toHaveLength(0);
  });
}
