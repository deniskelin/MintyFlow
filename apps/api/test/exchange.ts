import { test, expect } from 'vitest';
import { api } from './portfolios';
export function exchangeTests(cookie: () => string) {
  test('preview, atomic confirmation, duplicate detection and exact scoped exports', async () => {
    const call = (path: string, data: object) => api(cookie(), path, data);
    const p = await (await call('', { name: 'Перенос' })).json();
    const row = {
      name: 'Зарплата «Июнь»',
      date: '2027-06-30',
      amount: '990000000000000001',
      kind: 'INCOME',
      categoryId: p.categories[0].id,
    };
    const path = '/' + p.id + '/operations/import';
    const body = { rows: [row, row] };
    const filter = { portfolios: [p.id], from: row.date, to: row.date };
    const read = async (data = {}) => (await call('/exchange/export', { ...filter, ...data })).json();
    const preview = await (await call(path, body)).json();
    expect(preview.duplicates).toEqual([1]);
    expect(await read()).toEqual([]);
    const save = () => call(path, { ...body, confirm: preview.token, selected: [0] });
    expect((await Promise.all([save(), save()])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await read()).toEqual([
      expect.objectContaining({ amount: row.amount, name: row.name, category: p.categories[0].name }),
    ]);
    expect(await read({ categories: [p.categories[1].id] })).toEqual([]);
    expect(await read({ to: '2027-07-01', from: '2027-07-01' })).toEqual([]);
    expect((await (await call(path, body)).json()).duplicates).toEqual([0, 1]);
    expect((await call(path, { rows: [row, { ...row, date: '2027-02-29' }] })).status).toBe(400);
    expect(await read()).toHaveLength(1);
    const invalid = {
      rows: [
        { ...row, amount: '5000' },
        { ...row, done: true },
      ],
    };
    const check = await (await call(path, invalid)).json();
    expect((await call(path, { ...invalid, confirm: check.token, selected: [0, 1] })).status).toBe(400);
    expect(await read()).toHaveLength(1);
    const typeId = p.types.find((t: { base: string }) => t.base === 'CASH').id;
    const accountPath = '/' + p.id + '/accounts';
    expect((await call(accountPath, { name: 'Наличные', typeId, balance: '0', opening: '2027-01-01' })).ok).toBe(
      true,
    );
    const portfolio = (await (await api(cookie())).json()).portfolios.find(
      (item: { id: string }) => item.id === p.id,
    );
    const accountId = portfolio.accounts[0].id;
    const actual = { rows: [{ ...row, amount: '10005', done: true, accountId }] };
    const actualPreview = await (await call(path, actual)).json();
    expect((await call(path, { ...actual, confirm: actualPreview.token, selected: [0] })).ok).toBe(true);
    expect(await read({ accounts: [accountId] })).toEqual([
      expect.objectContaining({ account: 'Наличные', actual: true, amount: '10005' }),
    ]);
    expect((await (await call(path, actual)).json()).duplicates).toEqual([0]);
  });
}
