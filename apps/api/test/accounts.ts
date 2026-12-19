import { portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function accountTests(cookie: () => string) {
  test('accounts stay in one portfolio and retain dated rules and exact initial balances', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Бюджет' }), portfolioPresentSchema);
    expect(types).toHaveLength(8);
    const { id: other } = await json(await call('', { name: 'Другой' }), portfolioPresentSchema);
    const path = '/' + id;
    const at = async (date: string) =>
      (await json(await call('?date=' + date), workspaceDataSchema)).portfolios.find((item) => item.id === id)!;
    const custom = {
      name: 'Резерв',
      base: 'SAVINGS',
      free: false,
      savings: true,
      net: true,
      icon: '🪙',
      color: '#118855',
      since: '2026-01-01',
    };
    expect((await call(path + '/types', custom)).ok).toBe(true);
    const typeId = (await at(custom.since)).types.find((t) => t.name === custom.name)!.id;
    const create = { name: 'Ремонт', balance: '50000000', opening: custom.since, typeId };
    expect((await call('/' + other + '/accounts', create)).status).toBe(404);
    expect((await call(path + '/accounts', { ...create, currency: 'USD' })).status).toBe(400);
    expect((await call(path + '/accounts', { ...create, opening: '2026-02-29' })).status).toBe(400);
    expect((await call(path + '/accounts', create)).ok).toBe(true);
    expect((await call(path + '/accounts', { ...create, name: 'Отдых', free: false })).ok).toBe(true);
    expect((await call(path + '/types/' + typeId, { ...custom, since: '2026-07-01', free: true })).ok).toBe(true);
    expect((await at('2026-06-30')).totals).toMatchObject({ free: '0', savings: '100000000', net: '100000000' });
    const july = await at('2026-07-01');
    expect(july.totals.free).toBe('50000000');
    const account = july.accounts.find((a) => a.name === 'Отдых')!;
    expect(account.flags.free).toBe(false);
    const endpoint = path + '/accounts/' + account.id;
    expect((await call(endpoint, { ...create, free: null, since: '2025-12-01' })).status).toBe(400);
    expect((await call(endpoint, { ...create, free: null, since: '2026-08-01' })).ok).toBe(true);
    expect((await at('2026-08-01')).totals.free).toBe('100000000');
    expect((await at('2026-07-31')).totals.free).toBe('50000000');
  });
}
