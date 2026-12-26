import {
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  subscriptionAcceptResponseSchema,
  subscriptionListSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, origin } from './http';

async function seedExpenses(
  call: (path: string, data?: object) => Promise<Response>,
  root: string,
  accountId: string,
  name: string,
) {
  const rows = [
    { date: '2026-09-05', amount: '49900' },
    { date: '2026-10-05', amount: '49900' },
    { date: '2026-11-05', amount: '59900' },
  ];
  for (const row of rows) {
    expect(
      (
        await call(root + '/operations', {
          kind: 'EXPENSE',
          date: row.date,
          amount: row.amount,
          accountId,
          name,
          done: true,
        })
      ).status,
    ).toBe(201);
  }
}

export function subscriptionTests(cookie: () => string) {
  test('subscriptions are read-only suggestions, accept concurrently once and keep past fact', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Подписки' }), portfolioPresentSchema);
    const root = '/' + p.id;
    await call(root + '/accounts', {
      name: 'Карта',
      typeId: p.types[0]!.id,
      opening: '2026-01-01',
      balance: '1000000',
    });
    const state = async (day = '2027-01-10') =>
      (await json(await call('?date=' + day + '&today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === p.id,
      )!;
    const accountId = (await state()).accounts[0]!.id;
    await seedExpenses(call, root, accountId, 'Яндекс Плюс');
    const before = await state();
    const list = async () => await json(await call(root + '/subscriptions'), subscriptionListSchema);
    const first = await list();
    expect(first.suggestions).toHaveLength(1);
    expect(first.dismissed).toEqual([]);
    const [suggestion] = first.suggestions;
    expect(suggestion).toMatchObject({
      action: 'CREATE',
      name: 'Яндекс Плюс',
      accountId,
      nextDate: '2027-01-05',
      previousPrice: '49900',
      currentPrice: '59900',
      priceChange: '10000',
      yearlyEstimate: '718800',
      existingSeriesId: null,
    });
    expect(suggestion!.sources).toHaveLength(3);
    expect(suggestion!.sources.map((source) => [source.date, source.amount, source.name])).toEqual([
      ['2026-09-05', '49900', 'Яндекс Плюс'],
      ['2026-10-05', '49900', 'Яндекс Плюс'],
      ['2026-11-05', '59900', 'Яндекс Плюс'],
    ]);
    // Repeated analysis is a pure read and does not change the forecast or journal.
    expect(await list()).toEqual(first);
    expect(await state()).toEqual(before);

    // Two participants accepting at the same time create one series and one decision.
    const results = await Promise.all([
      call(root + '/subscriptions/accept', { key: suggestion!.key }),
      call(root + '/subscriptions/accept', { key: suggestion!.key }),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
    const accepted = await json(
      results.find((response) => response.ok)!,
      subscriptionAcceptResponseSchema,
    );
    expect(accepted.action).toBe('CREATE');
    const after = await state();
    expect(after.series).toHaveLength(1);
    expect(after.series[0]!.id).toBe(accepted.id);
    const seriesRows = after.rows.filter((row) => row.seriesId === accepted.id && !row.actual);
    expect(seriesRows.every((row) => row.date >= '2027-01-05')).toBe(true);
    expect(seriesRows.some((row) => row.date === '2027-01-05' && row.amount === '59900')).toBe(true);
    expect(after.rows.filter((row) => row.actual)).toHaveLength(3);
    expect(after.rows.filter((row) => row.actual && row.date < '2027-01-05')).toHaveLength(3);
    // Second click returns a conflict and leaves the single series intact.
    expect((await call(root + '/subscriptions/accept', { key: suggestion!.key })).status).toBe(409);
    expect((await list()).suggestions).toEqual([]);
  });

  test('dismissal survives re-analysis and can be restored; viewer can read but cannot change', async () => {
    const call = (path: string, data?: object, session = cookie()) => api(session, path, data);
    const p = await json(await call('', { name: 'Отклонение' }), portfolioPresentSchema);
    const root = '/' + p.id;
    await call(root + '/accounts', {
      name: 'Карта',
      typeId: p.types[0]!.id,
      opening: '2026-01-01',
      balance: '1000000',
    });
    const state = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const accountId = state.portfolios.find((item) => item.id === p.id)!.accounts[0]!.id;
    await seedExpenses(call, root, accountId, 'Кинопоиск');
    const first = await json(await call(root + '/subscriptions'), subscriptionListSchema);
    const key = first.suggestions[0]!.key;
    const link = await json(await call(root + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const registration = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'subscriptions-viewer@example.test',
        password: 'MintyFlow test fixture 2026',
        invite: link.token,
      }),
    });
    expect(registration.status).toBe(201);
    const viewer = registration.headers.get('set-cookie')!.split(';')[0]!;
    expect(
      (await json(await call(root + '/subscriptions', undefined, viewer), subscriptionListSchema)).suggestions,
    ).toHaveLength(1);
    expect((await call(root + '/subscriptions/dismiss', { key }, viewer)).status).toBe(403);
    expect((await call(root + '/subscriptions/restore', { key }, viewer)).status).toBe(403);
    expect((await call(root + '/subscriptions/accept', { key }, viewer)).status).toBe(403);

    expect((await call(root + '/subscriptions/dismiss', { key })).status).toBe(204);
    expect((await call(root + '/subscriptions/dismiss', { key })).status).toBe(204);
    const hidden = await json(await call(root + '/subscriptions'), subscriptionListSchema);
    expect(hidden.suggestions).toEqual([]);
    expect(hidden.dismissed.map((item) => item.key)).toEqual([key]);
    expect((await call(root + '/subscriptions/restore', { key })).status).toBe(204);
    const restored = await json(await call(root + '/subscriptions'), subscriptionListSchema);
    expect(restored.suggestions.map((item) => item.key)).toEqual([key]);
    expect(restored.dismissed).toEqual([]);
    expect((await call(root + '/subscriptions/restore', { key })).status).toBe(204);

    // Archived portfolios remain read-only without changing the decision.
    await call(root + '/lifecycle', { action: 'ARCHIVE' });
    expect((await call(root + '/subscriptions/dismiss', { key })).status).toBe(403);
    expect((await json(await call(root + '/subscriptions'), subscriptionListSchema)).suggestions).toHaveLength(1);
  });

  test('existing series gets a future price correction without a second series, preserving pause and exceptions', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Исправление цены' }), portfolioPresentSchema);
    const root = '/' + p.id;
    await call(root + '/accounts', {
      name: 'Карта',
      typeId: p.types[0]!.id,
      opening: '2026-01-01',
      balance: '1000000',
    });
    const state = async (day = '2027-12-01') =>
      (await json(await call('?date=' + day + '&today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === p.id,
      )!;
    const seeded = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const accountId = seeded.portfolios.find((item) => item.id === p.id)!.accounts[0]!.id;
    await call(root + '/operations', {
      kind: 'EXPENSE',
      date: '2026-09-05',
      amount: '49900',
      accountId,
      name: 'Музыка',
      done: true,
    });
    await call(root + '/operations', {
      kind: 'EXPENSE',
      date: '2026-10-05',
      amount: '49900',
      accountId,
      name: 'Музыка',
      done: true,
    });
    await call(root + '/operations', {
      kind: 'EXPENSE',
      date: '2026-11-05',
      amount: '59900',
      accountId,
      name: 'Музыка',
      done: true,
    });
    const created = await json(
      await call(root + '/series', {
        name: 'Музыка',
        kind: 'EXPENSE',
        amount: '49900',
        accountId,
        schedule: { unit: 'MONTH', start: '2027-01-05' },
      }),
      idResponse,
    );
    const seriesPath = root + '/series/' + created.id + '/change';
    expect(
      (
        await call(seriesPath, {
          revision: 1,
          action: 'PAUSE',
          from: '2027-02-01',
          until: '2027-03-31',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await call(seriesPath, {
          revision: 2,
          action: 'EDIT',
          scope: 'ONE',
          slot: '2027-04-05',
          amount: '70000',
        })
      ).status,
    ).toBe(201);
    const list = async () => await json(await call(root + '/subscriptions'), subscriptionListSchema);
    const suggestion = (await list()).suggestions.find((item) => item.action === 'UPDATE')!;
    expect(suggestion).toMatchObject({
      existingSeriesId: created.id,
      existingSeriesAmount: '49900',
      existingSeriesPaused: true,
      currentPrice: '59900',
      nextDate: '2027-01-05',
    });
    const accepted = await json(
      await call(root + '/subscriptions/accept', { key: suggestion.key }),
      subscriptionAcceptResponseSchema,
    );
    expect(accepted).toEqual({ id: created.id, action: 'UPDATE' });
    const after = await state('2027-12-01');
    expect(after.series).toHaveLength(1);
    expect(after.series[0]!.pauses).toHaveLength(1);
    const planned = after.rows.filter((row) => row.seriesId === created.id && !row.actual);
    expect(planned.filter((row) => row.date >= '2027-02-01' && row.date <= '2027-03-31')).toEqual([]);
    expect(planned.find((row) => row.date === '2027-01-05')!.amount).toBe('59900');
    expect(planned.find((row) => row.date === '2027-04-05')!.amount).toBe('70000');
    expect(planned.find((row) => row.date === '2027-05-05')!.amount).toBe('59900');
    const actuals = after.rows.filter((row) => row.actual);
    expect(actuals.map((row) => row.amount).sort()).toEqual(['49900', '49900', '59900']);
    expect((await list()).suggestions).toEqual([]);
  });

  test('portfolios do not merge similar charges', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const create = async (name: string) => {
      const p = await json(await call('', { name }), portfolioPresentSchema);
      await call('/' + p.id + '/accounts', {
        name: 'Карта',
        typeId: p.types[0]!.id,
        opening: '2026-01-01',
        balance: '1000000',
      });
      const state = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
      return { root: '/' + p.id, accountId: state.portfolios.find((item) => item.id === p.id)!.accounts[0]!.id };
    };
    const first = await create('Первый');
    const second = await create('Второй');
    for (const row of [
      { date: '2026-09-05', amount: '49900' },
      { date: '2026-10-05', amount: '49900' },
    ]) {
      await call(first.root + '/operations', {
        kind: 'EXPENSE',
        date: row.date,
        amount: row.amount,
        accountId: first.accountId,
        name: 'Общий сервис',
        done: true,
      });
    }
    await call(second.root + '/operations', {
      kind: 'EXPENSE',
      date: '2026-11-05',
      amount: '49900',
      accountId: second.accountId,
      name: 'Общий сервис',
      done: true,
    });
    expect((await json(await call(first.root + '/subscriptions'), subscriptionListSchema)).suggestions).toEqual([]);
    expect((await json(await call(second.root + '/subscriptions'), subscriptionListSchema)).suggestions).toEqual(
      [],
    );
  });
}
