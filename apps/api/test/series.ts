import { test, expect } from 'vitest';
import { api } from './portfolios';
export function seriesTests(cookie: () => string) {
  test('versions preserve exceptions and payments, paused months do not consume the count', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await (await call('', { name: 'Абонемент' })).json();
    const root = '/' + p.id;
    const state = async () =>
      (await (await call('?date=2027-12-01&today=2027-01-01')).json()).portfolios.find(
        (x: { id: string }) => x.id === p.id,
      );
    await call(root + '/accounts', {
      name: 'Кошелёк',
      typeId: p.types[0].id,
      opening: '2026-01-01',
      balance: '500000',
    });
    const accountId = (await state()).accounts[0].id;
    const { id } = await (
      await call(root + '/series', {
        name: 'Бассейн',
        amount: '5000',
        accountId,
        kind: 'EXPENSE',
        schedule: { unit: 'MONTH', start: '2027-01-01', count: 4 },
      })
    ).json();
    const dates = async () =>
      (await state()).rows.map((r: { date: string; amount: string }) => r.date + ' ' + r.amount).sort();
    const row = (await state()).rows.find((r: { date: string }) => r.date === '2027-01-01');
    expect(
      (await call(root + '/operations/' + row.id + '/confirm', { accountId, date: row.date, amount: '5000' }))
        .status,
    ).toBe(204);
    const path = root + '/series/' + id + '/change';
    let revision = 1;
    const change = async (data: object) =>
      expect((await call(path, { ...data, revision: revision++ })).status).toBe(201);
    const slot = '2027-02-01';
    await change({ action: 'EDIT', scope: 'ONE', slot, date: '2027-02-03', amount: '7500' });
    expect((await call(path, { revision: 1, action: 'SKIP', scope: 'ONE', slot })).status).toBe(409);
    await change({ action: 'EDIT', scope: 'ALL', amount: '6000' });
    await change({ action: 'PAUSE', from: '2027-03-01', until: '2027-04-30' });
    expect(await dates()).toEqual(['2027-01-01 5000', '2027-02-03 7500', '2027-05-01 6000', '2027-06-01 6000']);
    await change({ action: 'SKIP', scope: 'ONE', slot });
    expect(await dates()).toHaveLength(3);
    await change({ action: 'RESET', scope: 'ONE', slot });
    await change({ action: 'EDIT', scope: 'FUTURE', slot: '2027-05-01', amount: '8000' });
    expect(await dates()).toEqual(['2027-01-01 5000', '2027-02-01 6000', '2027-05-01 8000', '2027-06-01 8000']);
    await change({ action: 'PAUSE', from: '2027-05-01' });
    expect(await dates()).toHaveLength(2);
    await change({ action: 'RESUME', from: '2027-06-01' });
    expect(await dates()).toEqual(['2027-01-01 5000', '2027-02-01 6000', '2027-06-01 8000', '2027-07-01 8000']);
    await change({ action: 'TRASH', scope: 'ALL', replace: true });
    expect(await dates()).toEqual(['2027-01-01 5000']);
  });
  test('preview is read-only and three coincident plans remain independent', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await (await call('', { name: 'Повторения' })).json();
    const path = '/' + p.id + '/series';
    const state = async () =>
      (await (await call('?date=2027-01-04&today=2027-01-01')).json()).portfolios.find(
        (x: { id: string }) => x.id === p.id,
      );
    const schedule = { start: '2027-01-02', unit: 'DAY', weekend: 'NEXT', count: 3 };
    const body = { name: 'Обед', kind: 'EXPENSE', amount: '100000', schedule };
    for (const invalid of [{ interval: 0 }, { until: '2027-01-03' }, { unit: 'WEEK', weekdays: [8] }])
      expect((await call(path, { ...body, schedule: { ...schedule, ...invalid } })).status).toBe(400);
    const rows = await (await call(path + '/preview', body)).json();
    expect(rows.map((r: { date: string }) => r.date)).toEqual(Array(3).fill('2027-01-04'));
    expect((await state()).rows).toHaveLength(0);
    const { id } = await (await call(path, body)).json();
    const result = await state();
    expect(result.series[0].id).toBe(id);
    expect(result.rows).toHaveLength(3);
    expect(new Set(result.rows.map((r: { slot: string }) => r.slot)).size).toBe(3);
    expect(
      result.rows.every((r: { seriesId: string; expense: string }) => r.seriesId === id && r.expense === '100000'),
    ).toBe(true);
  });
}
