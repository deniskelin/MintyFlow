import {
  goalViewListSchema,
  invitationResponse,
  planGoalSchema,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, post } from './http';

export function goalTests(cookie: () => string) {
  test('savings goals track linked account balances and planned contributions', async () => {
    const call = (path = '', data?: object) => api(cookie(), path, data);
    const portfolio = await json(await call('', { name: 'Цели' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const savingsType = portfolio.types.find((type) => type.base === 'SAVINGS')!.id;
    expect(
      (
        await call(root + '/accounts', {
          name: 'Накопительный',
          typeId: savingsType,
          opening: '2026-12-01',
          balance: '10000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const state = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const savings = state.portfolios.find((p) => p.id === portfolio.id)!.accounts[0]!.id;
    expect(
      (
        await call(root + '/operations', {
          name: 'Пополнение',
          kind: 'INCOME',
          amount: '5000000',
          date: '2026-12-05',
          accountId: savings,
          done: true,
        })
      ).ok,
    ).toBe(true);
    const goals = root + '/goals';
    const createdResponse = await call(goals, {
      name: 'Отпуск',
      targetAmount: '20000000',
      targetDate: '2027-06-01',
      accountIds: [savings],
      contributions: [
        { amount: '1000000', date: '2027-01-10', recurring: true },
        { amount: '2000000', date: '2027-03-10', recurring: false },
        { amount: '500000', date: '2026-11-01', recurring: false },
      ],
    });
    expect(createdResponse.status).toBe(201);
    const created = await json(createdResponse, planGoalSchema);
    expect(created).toMatchObject({
      portfolioId: portfolio.id,
      name: 'Отпуск',
      targetAmount: '20000000',
      targetDate: '2027-06-01',
      accountIds: [savings],
    });
    expect(created.contributions).toHaveLength(3);

    const list = async (today = '2026-12-12') =>
      await json(await call(goals + '?today=' + today), goalViewListSchema);
    const views = await list();
    expect(views).toEqual([
      {
        ...created,
        // 100 000 ₽ на счёте + 50 000 ₽ фактического пополнения.
        saved: '15000000',
        // 5 ежемесячных взносов с 10 января по 10 мая и разовый взнос 10 марта; ноябрьский в прошлом.
        projected: '22000000',
      },
    ]);
    expect((await call(goals + '?today=bad')).status).toBe(400);

    // Некорректные цели отклоняются.
    expect(
      (
        await call(goals, {
          name: ' ',
          targetAmount: '1000',
          targetDate: '2027-01-01',
          accountIds: [],
          contributions: [],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(goals, {
          name: 'Ноль',
          targetAmount: '0',
          targetDate: '2027-01-01',
          accountIds: [],
          contributions: [],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(goals, {
          name: 'Чужой счёт',
          targetAmount: '1000',
          targetDate: '2027-01-01',
          accountIds: ['00000000-0000-4000-8000-000000000001'],
          contributions: [],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(goals, {
          name: 'Дубликат',
          targetAmount: '1000',
          targetDate: '2027-01-01',
          accountIds: [savings, savings],
          contributions: [],
        })
      ).status,
    ).toBe(400);

    // Обновление заменяет счёт и пополнения; при сроке в прошлом будущих пополнений нет.
    const updated = await json(
      await call(goals + '/' + created.id, {
        name: 'На автомобиль',
        targetAmount: '30000000',
        targetDate: '2026-12-01',
        accountIds: [],
        contributions: [{ amount: '1000000', date: '2027-01-10', recurring: true }],
      }),
      planGoalSchema,
    );
    expect(updated).toMatchObject({ id: created.id, name: 'На автомобиль', accountIds: [] });
    expect((await list())[0]).toMatchObject({ saved: '0', projected: '0' });
    expect(
      (
        await call(goals + '/' + created.id, {
          name: 'Нет',
          targetAmount: '1000',
          targetDate: '2027-01-01',
          accountIds: [],
          contributions: [],
        })
      ).status,
    ).toBe(201);

    // Наблюдатель видит цели, но не может их менять.
    const invite = await json(
      await call('/' + portfolio.id + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const registered = await post('/api/auth/register', {
      email: `goal-viewer-${Date.now()}@example.test`,
      password: 'MintyFlow goal viewer password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewer = (path = '', data?: object) => api(viewerCookie, path, data);
    expect(await json(await viewer(goals + '?today=2026-12-12'), goalViewListSchema)).toHaveLength(1);
    expect(
      (
        await viewer(goals, {
          name: 'Чужая',
          targetAmount: '1000',
          targetDate: '2027-01-01',
          accountIds: [],
          contributions: [],
        })
      ).status,
    ).toBe(403);
    expect((await viewer(goals + '/' + created.id + '/remove', {})).status).toBe(403);

    expect((await call(goals + '/' + created.id + '/remove', {})).status).toBe(204);
    expect(await list()).toEqual([]);
    expect((await call(goals + '/' + created.id + '/remove', {})).status).toBe(404);
  });
}
