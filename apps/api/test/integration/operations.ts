import { portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function operationTests(cookie: () => string) {
  test('a plan can be confirmed only once and keeps its date and amount', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types, categories } = await json(await call('', { name: 'Декабрь' }), portfolioPresentSchema);
    const path = '/' + id;
    const operations = path + '/operations';
    const at = async (date: string) =>
      (await json(await call('?date=' + date + '&today=2026-12-09'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === id,
      )!;
    const account = { typeId: types[0]!.id, name: 'Дебетовый', balance: '30000000', opening: '2026-12-01' };
    await call(path + '/accounts', account);
    const accountId = (await at(account.opening)).accounts[0]!.id;
    const plan = {
      name: 'Зарплата',
      date: '2026-12-10',
      kind: 'INCOME',
      amount: '16000000',
      categoryId: categories[0]!.id,
    };
    expect((await call(operations, { ...plan, amount: '0' })).status).toBe(400);
    expect((await call(operations, { ...plan, done: true })).status).toBe(400);
    expect((await call(operations, plan)).status).toBe(201);
    const before = await at('2026-12-10');
    expect(before.totals.free).toBe('30000000');
    expect(before.rows[0]!.free).toBe('46000000');
    const confirm = operations + '/' + before.rows[0]!.id + '/confirm';
    const actual = { date: '2026-12-11', amount: '14500000', accountId };
    expect((await call(confirm, { ...actual, date: '2026-11-30' })).status).toBe(400);
    const results = await Promise.all([call(confirm, actual), call(confirm, actual)]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    expect((await at('2026-12-10')).totals.net).toBe('30000000');
    const done = await at('2026-12-11');
    expect(done.totals.free).toBe('44500000');
    expect(done.rows).toHaveLength(1);
    expect(done.rows[0]).toMatchObject({
      actual: true,
      planned: plan.date,
      amount: plan.amount,
      delta: actual.amount,
      date: actual.date,
      free: '44500000',
    });
    const expense = { kind: 'EXPENSE', date: actual.date, amount: '50000000', accountId, done: true };
    expect((await call(operations, expense)).status).toBe(422);
    expect((await call(operations, { ...expense, allowNegative: true })).ok).toBe(true);
    expect((await at(actual.date)).totals.free).toBe('-5500000');
  });
}
