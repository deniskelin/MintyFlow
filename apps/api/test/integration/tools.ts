import { groupResponse, idResponse, portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function toolsTests(cookie: () => string) {
  test('split plans, reusable templates, atomic edits and concurrent confirmations conserve money', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Покупки' }), portfolioPresentSchema);
    const path = '/' + p.id,
      ops = path + '/operations',
      batch = ops + '/batch';
    const state = async () =>
      (await json(await call('?date=2026-12-31&today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (x) => x.id === p.id,
      )!;
    const date = '2026-12-18';
    const typeId = p.types.find((t) => t.base === 'CASH')!.id;
    await call(path + '/accounts', { name: 'Кошелёк', typeId, balance: '2000000', opening: date });
    const accountId = (await state()).accounts[0]!.id;
    const splits = ['500000', '150000', '200000'].map((amount, i) => ({
      categoryId: p.categories[i]!.id,
      amount,
    }));
    const plan = {
      name: 'Магазин',
      date,
      kind: 'EXPENSE',
      amount: '850000',
      splits,
      tags: ['Отпуск', ' отпуск ', 'семья'],
    };
    expect((await call(ops, { ...plan, amount: '850001' })).status).toBe(400);
    expect((await call(ops, { ...plan, splits: [splits[0], splits[0]], amount: '1000000' })).status).toBe(400);
    expect(
      (await call(ops, { ...plan, splits: [splits[0], { ...splits[1]!, categoryId: accountId }, splits[2]] }))
        .status,
    ).toBe(404);
    const first = await json(await call(ops, plan), idResponse);
    expect((await call(ops + '/' + first.id + '/template', { name: 'Продукты' })).status).toBe(201);
    const snapshot = await state();
    expect(snapshot.rows).toHaveLength(1);
    const template = snapshot.templates[0]!;
    expect(template.data.tags).toEqual(['Отпуск', 'семья']);
    expect(template.data.splits).toHaveLength(3);
    const second = await json(await call(ops, { ...template.data, date }), idResponse);
    const items = [first, second].map(({ id }) => ({ id, date, paid: '0', accountId: null as string | null }));
    expect((await call(batch, { items: [items[0], items[0]], action: 'CANCEL' })).status).toBe(400);
    expect((await call(batch, { items, action: 'ACCOUNT', accountId })).status).toBe(204);
    for (const item of items) item.accountId = accountId;
    expect((await call(batch, { items, action: 'SHIFT', days: -1 })).status).toBe(400);
    expect((await call(batch, { items, action: 'SHIFT', days: 2 })).status).toBe(204);
    expect((await call(batch, { items, action: 'SHIFT', days: 2 })).status).toBe(409);
    for (const item of items) item.date = '2026-12-20';
    expect((await call(batch, { items, action: 'TAG', tag: 'Дача' })).status).toBe(204);
    const attempts = await Promise.all([1, 2].map(() => call(batch, { items, action: 'CONFIRM' })));
    expect(attempts.map((r) => r.status).sort()).toEqual([204, 409]);
    const final = await state();
    expect(final.rows).toHaveLength(2);
    expect(final.rows[0]!.tags).toContain('Дача');
    expect(final.rows[0]!.expense).toBe('850000');
    expect(final.rows[0]!.allocations).toHaveLength(3);
    expect(final.rows[0]!.allocations.reduce((s, p) => s + BigInt(p.amount), 0n)).toBe(850000n);
    expect(final.totals.free).toBe('300000');
    expect((await call(ops + '/templates/' + template.id + '/remove', {})).status).toBe(204);
    expect((await state()).templates).toHaveLength(0);
    const third = await json(await call(ops, plan), idResponse);
    const pending = { id: third.id, date, paid: '0', accountId: null };
    expect((await call(batch, { items: [pending, items[0]], action: 'CANCEL' })).status).toBe(409);
    expect((await state()).rows).toHaveLength(3);
    expect((await call(batch, { items: [pending], action: 'CANCEL' })).status).toBe(204);
    expect((await state()).rows).toHaveLength(2);
    const source = ops + '/' + first.id;
    const refund = { date, amount: '425000', accountId };
    const returned = await json(await call(source + '/refund', refund), idResponse);
    expect((await call(ops + '/' + returned.id + '/confirm', refund)).status).toBe(204);
    const row = (await state()).rows.find((x) => x.id === returned.id)!;
    expect(row.allocations.map((a) => a.amount).sort()).toEqual(['-100000', '-250000', '-75000']);
    await call(path + '/accounts', { name: 'Карта', typeId, balance: '0', opening: date });
    const other = (await state()).accounts.find((a) => a.name === 'Карта')!.id;
    const transfer = await json(
      await call('/transfers', {
        from: accountId,
        to: other,
        amount: '200000',
        date,
        transfer: 'TRANSFER',
        fee: '1000',
      }),
      groupResponse,
    );
    const linked = async () => (await state()).rows.filter((x) => x.group === transfer.group);
    const pair = (await linked())[0]!;
    const groupItems = [{ id: pair.id, paid: '0', date, accountId }];
    expect((await call(batch, { items: groupItems, action: 'SHIFT', days: 1 })).status).toBe(204);
    groupItems[0]!.date = '2026-12-19';
    expect((await call(batch, { items: groupItems, action: 'CONFIRM' })).status).toBe(204);
    expect(await linked()).toMatchObject([{ actual: true, date: '2026-12-19', expense: '1000' }]);
    expect((await state()).totals.free).toBe('724000');
    const partial = await json(await call(ops, { ...plan, amount: '300000', splits: [], accountId }), idResponse);
    const confirm = ops + '/' + partial.id + '/confirm';
    expect((await call(confirm, { date, accountId, amount: '120000', remainder: 'KEEP' })).status).toBe(204);
    const unpaid = [{ id: partial.id, date, accountId, paid: '120000' }];
    expect((await call(batch, { items: unpaid, action: 'CONFIRM' })).status).toBe(204);
    expect((await state()).totals.free).toBe('424000');
  });
}
