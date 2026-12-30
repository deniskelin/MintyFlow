import {
  idResponse,
  movePreviewSchema,
  occurrenceListSchema,
  portfolioPresentSchema,
  undoResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function seriesTests(cookie: () => string) {
  test('calendar decline is inert, import adjusts only automatic dates and reports changes once', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Праздники' }), portfolioPresentSchema);
    expect(p.calendar).toEqual({ loaded: false, available: false, offer: true, changes: [] });
    const pending = await json(await call('', { name: 'Ожидает применения' }), portfolioPresentSchema);
    const root = '/' + p.id;
    const state = async () =>
      (await json(await call('?date=2027-03-01&today=2026-12-01'), workspaceDataSchema)).portfolios.find(
        (x) => x.id === p.id,
      )!;
    const pendingState = async () =>
      (await json(await call('?date=2027-03-01&today=2026-12-01'), workspaceDataSchema)).portfolios.find(
        (x) => x.id === pending.id,
      )!;
    const schedule = {
      unit: 'DATES',
      start: '2027-01-01',
      dates: ['2027-01-01', '2027-01-02', '2027-02-20', '2027-02-22', '2028-01-03'],
      weekend: 'NEXT',
      calendar: 'RU',
    };
    const { id } = await json(
      await call(root + '/series', { name: 'Зарплата', kind: 'INCOME', amount: '10000', schedule }),
      idResponse,
    );
    const action = (action: string) => call(root + '/calendar', { action });
    const dates = async () => (await state()).rows.map((r) => r.date + (r.provisional ? '?' : '')).sort();
    expect(await dates()).toEqual(['2027-01-01?', '2027-01-04?', '2027-02-22?', '2027-02-22?', '2028-01-03?']);
    expect((await state()).calendar).toEqual({ loaded: false, available: false, offer: true, changes: [] });
    expect((await pendingState()).calendar).toEqual({ loaded: false, available: false, offer: true, changes: [] });
    expect((await action('DISMISS')).status).toBe(201);
    expect((await state()).calendar.offer).toBe(false);
    expect((await dates())[0]).toBe('2027-01-01?');
    await call(root + '/series/' + id + '/change', {
      revision: 1,
      scope: 'ONE',
      action: 'EDIT',
      slot: '2027-01-02',
      date: '2027-01-05',
    });
    await call(root + '/accounts', {
      name: 'Кошелёк',
      typeId: p.types[0]!.id,
      opening: '2026-01-01',
      balance: '0',
    });
    const accountId = (await state()).accounts[0]!.id;
    const paid = await json(
      await call(root + '/series', {
        name: 'Выполнено',
        kind: 'INCOME',
        accountId,
        amount: '900',
        schedule: { ...schedule, dates: ['2027-01-06'] },
      }),
      idResponse,
    );
    const op = (await state()).rows.find((r) => r.seriesId === paid.id)!;
    expect(
      (await call(root + '/operations/' + op.id + '/confirm', { accountId, date: '2027-01-06', amount: '900' }))
        .status,
    ).toBe(204);
    expect((await action('LOAD')).status).toBe(201);
    expect(await dates()).toEqual([
      '2027-01-05',
      '2027-01-06',
      '2027-01-11',
      '2027-02-20',
      '2027-02-24',
      '2028-01-03?',
    ]);
    await action('LOAD');
    const { changes } = (await state()).calendar;
    expect(changes).toHaveLength(3);
    expect(changes).toContainEqual({ name: 'Зарплата', before: '2027-01-01', after: '2027-01-11' });
    expect((await state()).calendar).toMatchObject({ loaded: true, available: true, offer: false });
    expect((await pendingState()).calendar).toEqual({ loaded: false, available: true, offer: true, changes: [] });
    expect((await call('/' + pending.id + '/calendar', { action: 'LOAD' })).status).toBe(201);
    expect((await pendingState()).calendar).toMatchObject({ loaded: true, available: true, offer: false });
    const fresh = await json(await call('', { name: 'Новый' }), portfolioPresentSchema);
    expect(fresh.calendar).toEqual({ loaded: true, available: true, offer: false, changes: [] });
    await call('/' + fresh.id + '/series', {
      name: 'Праздничный доход',
      kind: 'INCOME',
      amount: '10000',
      schedule: {
        unit: 'DATES',
        start: '2027-01-01',
        dates: ['2027-01-01'],
        weekend: 'NEXT',
        calendar: 'RU',
      },
    });
    const freshState = (
      await json(await call('?date=2027-03-01&today=2026-12-01'), workspaceDataSchema)
    ).portfolios.find((x) => x.id === fresh.id)!;
    expect(freshState.rows.map((r) => r.date + (r.provisional ? '?' : ''))).toEqual(['2027-01-11']);
    await action('SEEN');
    expect((await state()).calendar.changes).toEqual([]);
  });
  test('versions preserve exceptions and payments, paused months do not consume the count', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Абонемент' }), portfolioPresentSchema);
    const root = '/' + p.id;
    const state = async () =>
      (await json(await call('?date=2027-12-01&today=2027-01-01'), workspaceDataSchema)).portfolios.find(
        (x) => x.id === p.id,
      )!;
    await call(root + '/accounts', {
      name: 'Кошелёк',
      typeId: p.types[0]!.id,
      opening: '2026-01-01',
      balance: '500000',
    });
    const accountId = (await state()).accounts[0]!.id;
    const { id } = await json(
      await call(root + '/series', {
        name: 'Бассейн',
        amount: '5000',
        accountId,
        kind: 'EXPENSE',
        schedule: { unit: 'MONTH', start: '2027-01-01', count: 4 },
      }),
      idResponse,
    );
    const dates = async () => (await state()).rows.map((r) => r.date + ' ' + r.amount).sort();
    const row = (await state()).rows.find((r) => r.date === '2027-01-01')!;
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
    await change({ action: 'PAUSE', from: '2027-03-01', until: '2027-04-30', scope: 'ONE', slot: '2027-03-01' });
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
    const p = await json(await call('', { name: 'Повторения' }), portfolioPresentSchema);
    const path = '/' + p.id + '/series';
    const state = async () =>
      (await json(await call('?date=2027-01-04&today=2027-01-01'), workspaceDataSchema)).portfolios.find(
        (x) => x.id === p.id,
      )!;
    const schedule = { start: '2027-01-02', unit: 'DAY', weekend: 'NEXT', count: 3 };
    const body = { name: 'Обед', kind: 'EXPENSE', amount: '100000', tags: ['Еда', 'Работа'], schedule };
    for (const invalid of [{ interval: 0 }, { until: '2027-01-03' }, { unit: 'WEEK', weekdays: [8] }])
      expect((await call(path, { ...body, schedule: { ...schedule, ...invalid } })).status).toBe(400);
    const rows = await json(await call(path + '/preview', body), occurrenceListSchema);
    expect(rows.map((r) => r.date)).toEqual(Array(3).fill('2027-01-04'));
    expect((await state()).rows).toHaveLength(0);
    const { id } = await json(await call(path, body), idResponse);
    const result = await state();
    expect(result.series[0]!.id).toBe(id);
    expect(result.rows).toHaveLength(3);
    const endpoint = '/' + p.id + '/calendar/move';
    const move = {
      id: result.rows.find((r) => r.slot === '2027-01-03')!.id,
      from: '2027-01-04',
      to: '2027-01-05',
      scope: 'FUTURE',
      start: '2027-01-01',
      today: '2027-01-01',
      months: 1,
    };
    const preview = await json(await call(endpoint, move), movePreviewSchema);
    expect(preview.count).toBe(2);
    const { undo } = await json(await call(endpoint, { ...move, confirm: preview.token }), undoResponseSchema);
    const dates = async () => (await state()).rows.map((r) => r.date).sort();
    expect(await dates()).toEqual(['2027-01-04', '2027-01-05', '2027-01-05']);
    expect((await call(endpoint, { id: move.id, undo })).ok).toBe(true);
    expect(await dates()).toEqual(Array(3).fill('2027-01-04'));
    expect(new Set(result.rows.map((r) => r.slot)).size).toBe(3);
    expect(result.rows.every((r) => r.seriesId === id && r.expense === '100000')).toBe(true);
    expect(result.rows.every((r) => r.tags.join(',') === 'Еда,Работа')).toBe(true);
  });
}
