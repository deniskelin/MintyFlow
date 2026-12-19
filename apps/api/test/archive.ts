import { invitationResponse, portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json, post } from './http';

export function archiveTests(cookie: () => string) {
  test('archive excludes balances, trash requires a name and a second confirmation for permanent deletion', async () => {
    const password = 'Archive test fixture 2026';
    const initial = await json(await api(cookie(), '', { name: 'Доступ' }), portfolioPresentSchema);
    const link = await json(
      await api(cookie(), '/' + initial.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    const registration = await post('/api/auth/register', {
      email: 'archive@family.test',
      password,
      invite: link.token,
    });
    const token = registration.headers.get('set-cookie')!.split(';')[0];
    const call = (path: string, data?: object) => api(token, path, data);
    expect((await call('/' + initial.id + '/lifecycle', { action: 'ARCHIVE' })).status).toBe(403);
    const name = 'Запас';
    const { id, types } = await json(await call('', { name }), portfolioPresentSchema);
    const path = '/' + id;
    const account = { name: 'Мой счёт', opening: '2026-01-01', typeId: types[0]!.id, balance: '350000' };
    const state = async () => await json(await call('?date=2026-02-01'), workspaceDataSchema);
    const manage = (action: string, extra = {}) => call(path + '/lifecycle', { action, ...extra });
    expect((await call(path + '/accounts', account)).ok).toBe(true);
    expect(
      (await call('/' + initial.id + '/accounts', { ...account, typeId: initial.types[0]!.id, balance: '-90000' }))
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
    expect(deleted.portfolios.some((p) => p.id === id)).toBe(false);
    const entry = deleted.trash.find((p) => p.id === id)!;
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
