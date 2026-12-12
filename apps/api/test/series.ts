import { test, expect } from 'vitest';
import { api } from './portfolios';
export function seriesTests(cookie: () => string) {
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
