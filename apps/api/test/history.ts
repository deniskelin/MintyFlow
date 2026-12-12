import { test, expect } from 'vitest';
import { api } from './portfolios';

export function historyTests(cookie: () => string) {
  test('reconciliation, history, linked trash, restore and account closing never rewrite earlier balances', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await (await call('', { name: 'Сверка' })).json();
    const path = '/' + p.id,
      ops = path + '/operations';
    const date = '2026-12-10',
      later = '2026-12-15';
    const state = async (asOf = later) =>
      (await (await call('?date=' + asOf + '&today=' + date)).json()).portfolios.find(
        (x: { id: string }) => x.id === p.id,
      );
    const typeId = p.types.find((t: { base: string }) => t.base === 'CASH').id;
    for (const name of ['А', 'Б'])
      await call(path + '/accounts', {
        name,
        typeId,
        balance: name === 'А' ? '10345000' : '0',
        opening: '2026-01-01',
      });
    const [a, b] = (await state()).accounts;
    const adjust = path + '/accounts/' + a.id + '/reconcile';
    const reconcile = { date, balance: '10000000', expected: '10345000', comment: 'Банк' };
    const concurrent = await Promise.all([call(adjust, reconcile), call(adjust, reconcile)]);
    expect(concurrent.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await state('2026-12-09')).totals.free).toBe('10345000');
    const adjusted = await state();
    expect(adjusted.totals.free).toBe('10000000');
    expect(adjusted.rows[0]).toMatchObject({ delta: '-345000', expense: '0', income: '0', kind: 'ADJUST_DOWN' });
    const transfer = await (
      await call('/transfers', { date, from: a.id, to: b.id, amount: '10000000', done: true, transfer: 'TRANSFER' })
    ).json();
    const row = (await state()).rows.find((r: { group: string }) => r.group === transfer.group);
    const change = (action: string, ids: string[]) => call(ops + '/lifecycle', { action, ids });
    expect((await change('TRASH', [row.id])).status).toBe(204);
    expect((await state()).accounts.map((x: { balance: string }) => x.balance)).toEqual(['10000000', '0']);
    const history = async () => await (await call(ops + '/history')).json();
    const deleted = (await history()).find((o: { id: string }) => o.id === row.id);
    expect(Math.round((Date.parse(deleted.purgeAt) - Date.now()) / 86400000)).toBe(30);
    expect(deleted.changes[0].author).toBe(deleted.author);
    expect(deleted.changes[0].previous.purgeAt).toBeNull();
    expect((await change('RESTORE', [row.id])).status).toBe(204);
    expect((await change('RESTORE', [row.id])).status).toBe(409);
    expect((await state()).accounts.map((x: { balance: string }) => x.balance)).toEqual(['0', '10000000']);
    const plan = await (await call(ops, { kind: 'EXPENSE', date: later, amount: '5000', accountId: a.id })).json();
    const archive = path + '/accounts/' + a.id + '/archive';
    expect((await call(archive, { date, action: 'ARCHIVE' })).status).toBe(409);
    expect(
      (await call(archive, { date, action: 'ARCHIVE', plans: [{ id: plan.id, action: 'MOVE', accountId: b.id }] }))
        .status,
    ).toBe(204);
    expect((await state()).accounts[0].archivedOn).toBe(date);
    expect((await state()).rows.at(-1).accountId).toBe(b.id);
    const moved = (await history()).find((o: { id: string }) => o.id === plan.id);
    expect(moved.changes[0]).toMatchObject({ previous: { accountId: a.id }, current: { accountId: b.id } });
    expect((await call(ops, { kind: 'INCOME', accountId: a.id, amount: '10', date: later })).ok).toBe(false);
    expect((await change('TRASH', [row.id])).status).toBe(409);
    expect((await call(archive, { action: 'RESTORE' })).status).toBe(204);
    expect((await change('TRASH', [plan.id])).status).toBe(204);
    expect(
      (await call(ops + '/' + plan.id + '/confirm', { accountId: b.id, amount: '5000', date: later })).ok,
    ).toBe(false);
    expect((await change('RESTORE', [plan.id])).status).toBe(204);
    const expense = await (
      await call(ops, { kind: 'EXPENSE', accountId: b.id, date: later, amount: '10000', done: true })
    ).json();
    const refund = { date: later, accountId: b.id, amount: '3000' };
    const back = await (await call(ops + '/' + expense.id + '/refund', refund)).json();
    await call(ops + '/' + back.id + '/confirm', refund);
    expect((await change('TRASH', [expense.id])).status).toBe(204);
    expect((await state()).totals.free).toBe('10000000');
    expect((await change('RESTORE', [expense.id])).status).toBe(204);
    expect((await state()).totals.free).toBe('9993000');
    expect((await call(path + '/accounts/' + b.id + '/archive', { date: later, action: 'ARCHIVE' })).status).toBe(
      409,
    );
    const scheduled = async () =>
      await (await call(ops, { kind: 'INCOME', accountId: a.id, date: later, amount: '9000' })).json();
    const one = await scheduled(),
      two = await scheduled();
    expect(
      (
        await call(archive, {
          date,
          action: 'ARCHIVE',
          plans: [
            { id: one.id, action: 'UNASSIGN' },
            { id: two.id, action: 'CANCEL' },
          ],
        })
      ).status,
    ).toBe(204);
    const after = await state();
    expect(after.rows.find((r: { id: string }) => r.id === one.id).accountId).toBeNull();
    expect(after.rows.some((r: { id: string }) => r.id === two.id)).toBe(false);
    expect((await change('TRASH', [back.id])).status).toBe(204);
    expect((await call(ops + '/' + expense.id + '/refund', { ...refund, amount: '9000' })).ok).toBe(true);
    expect((await change('RESTORE', [back.id])).status).toBe(409);
    expect((await state()).totals.free).toBe('9990000');
  });
}
