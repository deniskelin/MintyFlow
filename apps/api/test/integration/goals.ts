import { randomUUID } from 'node:crypto';
import {
  goalScheduleApplyResponseSchema,
  goalScheduleResponseSchema,
  goalViewListSchema,
  groupResponse,
  idResponse,
  invitationResponse,
  planGoalSchema,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { withTestDatabase } from './database';
import { api, json, origin, post } from './http';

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

  test('goal schedule previews the 60k example, applies planned transfers once and syncs partial, move and cancel', async () => {
    const call = (path = '', data?: object, key?: string) => {
      if (!key) return api(cookie(), path, data);
      return fetch(origin + '/api/portfolios' + path, {
        method: 'POST',
        headers: { cookie: cookie(), origin, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify(data),
      });
    };
    const portfolio = await json(
      await call('', { name: 'График ' + Date.now(), minimum: '0' }),
      portfolioPresentSchema,
    );
    const root = '/' + portfolio.id;
    const debitType = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    const savingsType = portfolio.types.find((type) => type.base === 'SAVINGS')!.id;
    const account = (body: object) => call(root + '/accounts', body);
    expect(
      (
        await account({
          name: 'Зарплатный',
          typeId: debitType,
          opening: '2026-12-01',
          balance: '0',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await account({
          name: 'Копилка',
          typeId: savingsType,
          opening: '2026-12-01',
          balance: '0',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const state = await json(await call('?date=2027-01-15&today=2027-01-15'), workspaceDataSchema);
    const current = state.portfolios.find((item) => item.id === portfolio.id)!;
    const source = current.accounts.find((item) => item.name === 'Зарплатный')!;
    const savings = current.accounts.find((item) => item.name === 'Копилка')!;
    const months = ['01', '02', '03', '04', '05', '06', '07'];
    const salaries: string[] = [];
    for (const month of months) {
      const salary = await json(
        await call(root + '/operations', {
          name: 'Зарплата',
          kind: 'INCOME',
          amount: '2000000',
          date: '2027-' + month + '-15',
          accountId: source.id,
        }),
        idResponse,
      );
      salaries.push(salary.id);
      await call(root + '/operations', {
        name: 'Аренда',
        kind: 'EXPENSE',
        amount: '1000000',
        date: '2027-' + month + '-20',
        accountId: source.id,
      });
      if (month === '03') {
        await call(root + '/operations', {
          name: 'Доплата в марте',
          kind: 'EXPENSE',
          amount: '1000000',
          date: '2027-03-16',
          accountId: source.id,
        });
      }
    }
    const goal = await json(
      await call(root + '/goals', {
        name: 'Отпуск',
        targetAmount: '6000000',
        targetDate: '2027-06-30',
        accountIds: [savings.id],
        contributions: [],
      }),
      planGoalSchema,
    );
    const goalId = goal.id;
    const previewBody = {
      today: '2027-01-01',
      horizon: '2027-12-31',
      sourceAccountId: source.id,
      destinationAccountId: savings.id,
      anchor: { kind: 'AFTER_INCOME', operationId: salaries[0] },
    };
    await withTestDatabase(async (pool) => {
      const before = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "portfolioId" = $1::uuid',
        [portfolio.id],
      );
      expect(before.rows[0]!.count).toBe('15');
    });
    const preview = await json(
      await call(root + '/goals/' + goalId + '/schedule-preview', previewBody),
      goalScheduleResponseSchema,
    );
    expect(preview.status).toBe('SHORTFALL');
    expect(preview.contributions.map((item) => item.status)).toEqual(['OK', 'OK', 'PROBLEM', 'OK', 'OK', 'OK']);
    expect(preview.contributions[2]!.amount).toBe('1000000');
    expect(preview.contributions[2]!.laterDate).toBe('2027-07-15');
    expect(preview.contributions[2]!.limiting?.operationId).toBeTruthy();
    expect(preview.shortfall).toBe('1000000');
    expect(preview.achievableDate).toBe('2027-07-15');
    expect(preview.token).toMatch(/^[a-f0-9]{64}$/);
    // Предпросмотр не создаёт операции и не меняет журнал.
    await withTestDatabase(async (pool) => {
      const after = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "portfolioId" = $1::uuid',
        [portfolio.id],
      );
      expect(after.rows[0]!.count).toBe('15');
    });
    const applyBody = { ...previewBody, token: preview.token };
    const key = randomUUID();
    const appliedResponse = await call(root + '/goals/' + goalId + '/schedule-apply', applyBody, key);
    expect(appliedResponse.status).toBe(201);
    const applied = await json(appliedResponse, goalScheduleApplyResponseSchema);
    expect(applied.created).toHaveLength(5);
    expect(applied.groups).toHaveLength(5);
    expect(applied.goal.contributions).toEqual([]);
    const replayed = await json(
      await call(root + '/goals/' + goalId + '/schedule-apply', applyBody, key),
      goalScheduleApplyResponseSchema,
    );
    expect(replayed).toEqual(applied);
    expect((await call(root + '/goals/' + goalId + '/schedule-apply', applyBody, randomUUID())).status).toBe(409);
    await withTestDatabase(async (pool) => {
      const groups = await pool.query<{ count: string }>(
        'SELECT COUNT(DISTINCT "group")::text AS count FROM "Operation" WHERE "portfolioId" = $1::uuid AND "goalId" = $2::uuid',
        [portfolio.id, goalId],
      );
      expect(groups.rows[0]!.count).toBe('5');
    });
    const list = async (today = '2027-01-15') =>
      await json(await call(root + '/goals?today=' + today), goalViewListSchema);
    const afterApply = (await list())[0]!;
    expect(afterApply.saved).toBe('0');
    expect(afterApply.projected).toBe('5000000');
    expect(afterApply.linkedTransfers).toHaveLength(5);
    const jan = afterApply.linkedTransfers!.find((item) => item.date === '2027-01-15')!;
    const feb = afterApply.linkedTransfers!.find((item) => item.date === '2027-02-15')!;
    const apr = afterApply.linkedTransfers!.find((item) => item.date === '2027-04-15')!;
    const confirmTransfer = (group: string, body: object) =>
      fetch(origin + '/api/portfolios/transfers/' + group + '/confirm', {
        method: 'POST',
        headers: { cookie: cookie(), origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect(
      (
        await confirmTransfer(jan.groupId, {
          date: '2027-01-15',
          amount: '1000000',
          expectedPaid: '0',
          allowNegative: true,
        })
      ).ok,
    ).toBe(true);
    const afterJanuary = (await list())[0]!;
    expect(afterJanuary.saved).toBe('1000000');
    expect(afterJanuary.projected).toBe('5000000');
    expect(afterJanuary.linkedTransfers!.find((item) => item.groupId === jan.groupId)!.remaining).toBe('0');
    const workspace = await json(await call('?date=2027-01-15&today=2027-01-15'), workspaceDataSchema);
    const transferRow = workspace.portfolios
      .find((item) => item.id === portfolio.id)!
      .rows.find((row) => row.group === jan.groupId);
    expect(transferRow).toMatchObject({ income: '0', expense: '0' });
    expect(
      (
        await confirmTransfer(feb.groupId, {
          date: '2027-02-15',
          amount: '400000',
          expectedPaid: '0',
          remainder: 'KEEP',
          allowNegative: true,
        })
      ).ok,
    ).toBe(true);
    const afterPartial = (await list('2027-02-15'))[0]!;
    expect(afterPartial.saved).toBe('1400000');
    expect(afterPartial.projected).toBe('5000000');
    expect(afterPartial.linkedTransfers!.find((item) => item.groupId === feb.groupId)!.remaining).toBe('600000');
    expect(
      (
        await confirmTransfer(feb.groupId, {
          date: '2027-02-15',
          amount: '1',
          expectedPaid: '400000',
          cancelRemainder: true,
        })
      ).ok,
    ).toBe(true);
    const afterCancel = (await list('2027-02-15'))[0]!;
    expect(afterCancel.saved).toBe('1400000');
    expect(afterCancel.projected).toBe('4400000');
    expect(afterCancel.linkedTransfers!.find((item) => item.groupId === feb.groupId)!.cancelled).toBe(true);
    expect(
      (
        await confirmTransfer(apr.groupId, {
          date: '2027-04-15',
          amount: '200000',
          expectedPaid: '0',
          remainder: 'MOVE',
          allowNegative: true,
          nextDate: '2027-08-15',
        })
      ).ok,
    ).toBe(true);
    const afterMove = (await list('2027-04-15'))[0]!;
    expect(afterMove.saved).toBe('1600000');
    expect(afterMove.projected).toBe('3600000');
    expect(afterMove.linkedTransfers!.find((item) => item.groupId === apr.groupId)).toMatchObject({
      date: '2027-08-15',
      paid: '200000',
      remaining: '800000',
    });
    // Наблюдатель видит цели и предпросмотр, но не может применить график.
    const invite = await json(await call(root + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const registered = await post('/api/auth/register', {
      email: 'goal-schedule-viewer-' + Date.now() + '@example.test',
      password: 'MintyFlow goal schedule viewer password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewer = (path = '', data?: object) => api(viewerCookie, path, data);
    expect((await viewer(root + '/goals/' + goalId + '/schedule-preview', previewBody)).status).toBe(200);
    expect((await viewer(root + '/goals/' + goalId + '/schedule-apply', applyBody)).status).toBe(403);
    // Повторное сохранение цели не создаёт дублей переводов.
    await call(root + '/goals/' + goalId, {
      name: 'Отпуск',
      targetAmount: '6000000',
      targetDate: '2027-06-30',
      accountIds: [savings.id],
      contributions: [],
    });
    expect((await list())[0]!.linkedTransfers).toHaveLength(5);
  });

  test('linking an existing cross-portfolio transfer to a goal requires rights on both portfolios and is not double counted', async () => {
    const call = (path = '', data?: object, key?: string) => {
      if (!key) return api(cookie(), path, data);
      return fetch(origin + '/api/portfolios' + path, {
        method: 'POST',
        headers: { cookie: cookie(), origin, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify(data),
      });
    };
    const makePortfolio = async (name: string) => {
      const created = await json(
        await call('', { name: name + ' ' + Date.now(), minimum: '0' }),
        portfolioPresentSchema,
      );
      return { created, root: '/' + created.id };
    };
    const a = await makePortfolio('Цель A');
    const b = await makePortfolio('Источник B');
    const createAccount = async (
      portfolio: Awaited<ReturnType<typeof makePortfolio>>['created'],
      root: string,
      name: string,
      base: string,
      balance: string,
    ) => {
      const typeId = portfolio.types.find((type) => type.base === base)!.id;
      expect(
        (
          await call(root + '/accounts', {
            name,
            typeId,
            opening: '2026-12-01',
            balance,
            limit: '0',
          })
        ).ok,
      ).toBe(true);
      const data = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
      return data.portfolios.find((item) => item.id === portfolio.id)!.accounts.find((item) => item.name === name)!;
    };
    const aSource = await createAccount(a.created, a.root, 'Источник', 'DEBIT', '10000000');
    const aSavings = await createAccount(a.created, a.root, 'Копилка', 'SAVINGS', '0');
    const bSource = await createAccount(b.created, b.root, 'Счёт B', 'DEBIT', '10000000');
    const transferResponse = await call('/transfers', {
      date: '2027-01-15',
      amount: '1000000',
      transfer: 'TRANSFER',
      from: bSource.id,
      to: aSavings.id,
      done: false,
    });
    expect(transferResponse.status).toBe(201);
    const transfer = await json(transferResponse, groupResponse);
    const goal = await json(
      await call(a.root + '/goals', {
        name: 'Общая цель',
        targetAmount: '6000000',
        targetDate: '2027-06-30',
        accountIds: [aSavings.id],
        contributions: [],
      }),
      planGoalSchema,
    );
    const body = {
      today: '2027-01-01',
      horizon: '2027-12-31',
      sourceAccountId: aSource.id,
      destinationAccountId: aSavings.id,
      anchor: { kind: 'DAY_OF_MONTH', day: 15 },
      linkGroupIds: [transfer.group],
    };
    const preview = await json(
      await call(a.root + '/goals/' + goal.id + '/schedule-preview', body),
      goalScheduleResponseSchema,
    );
    expect(preview.status).toBe('OK');
    expect(preview.planned).toBe('1000000');
    expect(preview.remaining).toBe('5000000');
    expect(preview.contributions.reduce((sum, item) => sum + BigInt(item.amount), 0n)).toBe(5000000n);
    // Управляющий только портфелем A не может связать перевод, задевающий портфель B.
    const invite = await json(await call(a.root + '/invitations', { role: 'MANAGER' }), invitationResponse);
    const registered = await post('/api/auth/register', {
      email: 'goal-link-manager-' + Date.now() + '@example.test',
      password: 'MintyFlow goal link manager password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const managerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const manager = (path = '', data?: object) => api(managerCookie, path, data);
    expect((await manager(a.root + '/goals/' + goal.id + '/schedule-preview', body)).status).toBe(404);
    expect(
      (
        await manager(a.root + '/goals/' + goal.id + '/schedule-apply', {
          ...body,
          token: preview.token,
        })
      ).status,
    ).toBe(404);
    const applied = await json(
      await call(a.root + '/goals/' + goal.id + '/schedule-apply', { ...body, token: preview.token }, randomUUID()),
      goalScheduleApplyResponseSchema,
    );
    expect(applied.linked).toEqual([transfer.group]);
    expect(applied.created).toHaveLength(6);
    expect(applied.groups).toHaveLength(7);
    await withTestDatabase(async (pool) => {
      const rows = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "group" = $1::uuid AND "goalId" = $2::uuid',
        [transfer.group, goal.id],
      );
      expect(rows.rows[0]!.count).toBe('2');
    });
    const views = await json(await call(a.root + '/goals?today=2027-01-15'), goalViewListSchema);
    expect(views[0]).toMatchObject({ saved: '0', projected: '6000000' });
    expect(views[0]!.linkedTransfers).toHaveLength(7);
  });
}
