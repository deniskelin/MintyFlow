import { invitationResponse, portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json, post } from './http';

export function transferTests(cookie: () => string) {
  test('issued loans keep capital, support scheduled partial returns and non-cash write-off', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Частные займы' }), portfolioPresentSchema);
    const date = '2026-12-13';
    const at = async () =>
      (await json(await call('?date=' + date + '&today=' + date), workspaceDataSchema)).portfolios.find(
        (p) => p.id === id,
      )!;
    const add = async (base: string, balance: string) => {
      const typeId = types.find((t) => t.base === base)!.id;
      expect((await call('/' + id + '/accounts', { name: base, opening: date, typeId, balance })).ok).toBe(true);
      return (await at()).accounts.find((a) => a.typeId === typeId)!.id;
    };
    const cash = await add('CASH', '10000000');
    const loan = await add('RECEIVABLE', '0');
    const transfer = { date, from: cash, to: loan, transfer: 'TRANSFER', amount: '10000000', done: true };
    expect((await call('/transfers', transfer)).ok).toBe(true);
    const before = await at();
    expect(before.totals).toMatchObject({ free: '0', net: '10000000' });
    expect(before.rows.filter((r) => !r.actual)).toHaveLength(0);
    const back = { ...transfer, from: loan, to: cash };
    expect((await call('/transfers', { ...back, amount: '10000001', allowNegative: true })).ok).toBe(false);
    expect((await call('/transfers', { ...back, done: false })).ok).toBe(true);
    const group = (await at()).rows.find((r) => !r.actual)!.group!;
    const path = '/transfers/' + group + '/confirm';
    expect((await call(path, { date, amount: '3000000', remainder: 'KEEP' })).ok).toBe(true);
    const partial = await at();
    expect(partial.totals).toMatchObject({ free: '3000000', net: '10000000' });
    expect(partial.rows.find((r) => !r.actual)?.outstanding).toBe('7000000');
    expect(
      (await call('/' + id + '/accounts/' + loan + '/reconcile', { date, balance: '0', expected: '7000000' }))
        .status,
    ).toBe(409);
    expect((await call(path, { date, amount: '7000000', cancelRemainder: true, expectedPaid: '3000000' })).ok).toBe(
      true,
    );
    expect(
      (
        await call('/' + id + '/accounts/' + loan + '/reconcile', {
          date,
          balance: '0',
          expected: '7000000',
          comment: 'Списание долга',
        })
      ).ok,
    ).toBe(true);
    expect((await at()).totals).toMatchObject({ free: '3000000', net: '3000000' });
  });
  test('linked payments require access to both sides, survive portfolio deletion and charge fees once', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const create = async (name: string) => await json(await call('', { name }), portfolioPresentSchema);
    const a = await create('Кошелёк');
    const b = await create('Семейный');
    const date = '2026-12-13';
    const at = async (id: string, token = cookie()) =>
      (await json(await api(token, '?date=' + date + '&today=2026-12-01'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === id,
      )!;
    const add = async (p: typeof a, base: string, balance: string, limit = '0') => {
      const typeId = p.types.find((t) => t.base === base)!.id;
      await call('/' + p.id + '/accounts', { name: base, opening: '2026-12-01', typeId, balance, limit });
      return (await at(p.id)).accounts.find((t) => t.typeId === typeId)!.id;
    };
    const from = await add(a, 'DEBIT', '30000000');
    const to = await add(b, 'CREDIT', '-20000000', '50000000');
    const loan = await add(a, 'LOAN', '-10000000');
    const data = { from, to, date, amount: '20000000', transfer: 'REPAY', fee: '30000', rate: '100' };
    const { token } = await json(await call('/' + a.id + '/invitations', { role: 'MANAGER' }), invitationResponse);
    const registration = await post('/api/auth/register', {
      email: 'transfer@example.test',
      password: 'Transfer account 2026',
      invite: token,
    });
    const guest = registration.headers.get('set-cookie')!.split(';')[0];
    expect((await api(guest, '/transfers', data)).status).toBe(404);
    expect((await call('/transfers', data)).status).toBe(201);
    const before = await at(a.id);
    expect(before.rows[0]!.free).toBe('9770000');
    expect(before.totals.free).toBe('30000000');
    const endpoint = '/transfers/' + before.rows[0]!.group + '/confirm';
    const lifecycle = '/' + a.id + '/operations/lifecycle';
    const ids = [before.rows[0]!.id];
    expect((await api(guest, lifecycle, { action: 'TRASH', ids })).status).toBe(404);
    expect((await call(lifecycle, { action: 'TRASH', ids })).status).toBe(204);
    expect((await at(b.id)).rows).toHaveLength(0);
    expect((await call(endpoint, data)).ok).toBe(false);
    expect((await api(guest, lifecycle, { action: 'RESTORE', ids })).status).toBe(404);
    expect((await call(lifecycle, { action: 'RESTORE', ids })).status).toBe(204);
    expect((await at(b.id)).rows).toHaveLength(1);
    expect((await api(guest, endpoint, data)).status).toBe(404);
    expect((await call(endpoint, data)).ok).toBe(true);
    expect((await call(endpoint, data)).status).toBe(409);
    const view = await at(a.id, guest);
    expect(view.totals.free).toBe('9770000');
    expect(JSON.stringify(view)).not.toContain(to);
    expect((await at(b.id)).totals.net).toBe('0');
    expect(
      (await call('/transfers', { from: to, to: from, date, amount: '10000000', transfer: 'WITHDRAW', done: true }))
        .ok,
    ).toBe(true);
    expect((await at(a.id)).totals.free).toBe('19770000');
    expect((await at(b.id)).totals.net).toBe('-10000000');
    expect(
      (
        await call('/transfers', {
          from,
          to: loan,
          date,
          amount: '2500000',
          interest: '1000000',
          transfer: 'LOAN_PAYMENT',
          done: true,
        })
      ).ok,
    ).toBe(true);
    expect((await at(a.id)).totals.net).toBe('8770000');
    expect((await call('/transfers', data)).ok).toBe(true);
    await call('/' + b.id + '/lifecycle', { action: 'TRASH', name: b.name });
    const remaining = await at(a.id);
    expect(remaining.totals.net).toBe('8770000');
    expect(remaining.rows.length).toBe(3);
    expect(remaining.rows[0]!.detached).toBe(true);
  });
}
