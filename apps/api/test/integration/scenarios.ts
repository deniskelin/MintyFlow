import { randomUUID } from 'node:crypto';
import {
  historyRowListSchema,
  idResponse,
  invitationResponse,
  planScenarioSchema,
  portfolioPresentSchema,
  scenarioCompareSchema,
  scenarioListSchema,
  scenarioTemplatePreviewSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, post } from './http';

export function scenarioTests(cookie: () => string) {
  test('scenarios overlay future plan changes without touching the base plan', async () => {
    const admin = (path = '', data?: object) => api(cookie(), path, data);
    const portfolio = await json(await admin('', { name: 'Сценарии' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const typeId = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await admin(root + '/accounts', {
          name: 'Дебет',
          typeId,
          opening: '2026-12-01',
          balance: '10000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const state = await json(await admin('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const accountId = state.portfolios.find((p) => p.id === portfolio.id)!.accounts[0]!.id;
    const purchase = await json(
      await admin(root + '/operations', {
        name: 'Покупка',
        kind: 'EXPENSE',
        amount: '3000000',
        date: '2026-12-20',
        accountId,
      }),
      idResponse,
    );
    const subscription = await json(
      await admin(root + '/operations', {
        name: 'Подписка',
        kind: 'EXPENSE',
        amount: '500000',
        date: '2026-12-15',
        accountId,
      }),
      idResponse,
    );
    const tripId = randomUUID();
    const scenarios = root + '/scenarios';
    const changes = [
      {
        type: 'ADD' as const,
        id: tripId,
        kind: 'EXPENSE' as const,
        name: 'Поездка',
        amount: '4000000',
        date: '2026-12-22',
        accountId,
      },
      { type: 'EDIT' as const, operationId: purchase.id, amount: '2000000' },
      { type: 'CANCEL' as const, operationId: subscription.id },
    ];
    const createdResponse = await admin(scenarios, { name: 'Отпуск', changes });
    expect(createdResponse.status).toBe(201);
    const created = await json(createdResponse, planScenarioSchema);
    expect(created).toMatchObject({ portfolioId: portfolio.id, name: 'Отпуск', changes });
    expect(typeof created.createdAt).toBe('string');

    // Некорректные сценарии отклоняются.
    expect((await admin(scenarios, { name: ' ', changes: [] })).status).toBe(400);
    expect(
      (
        await admin(scenarios, {
          name: 'Дубликат',
          changes: [
            { type: 'CANCEL', operationId: subscription.id },
            { type: 'EDIT', operationId: subscription.id, amount: '100' },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin(scenarios, {
          name: 'Пустое изменение',
          changes: [{ type: 'EDIT', operationId: purchase.id }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin(scenarios, {
          name: 'Чужой счёт',
          changes: [{ ...changes[0], accountId: randomUUID() }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin(scenarios, {
          name: 'Нет операции',
          changes: [{ type: 'CANCEL', operationId: randomUUID() }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin(scenarios, {
          name: 'Столкновение id',
          changes: [{ ...changes[0], id: purchase.id }],
        })
      ).status,
    ).toBe(400);

    const compare = async (horizon = '12', id = created.id) =>
      await json(
        await admin(scenarios + '/' + id + '/compare?today=2026-12-12&horizon=' + horizon),
        scenarioCompareSchema,
      );
    const result = await compare();
    expect(result).toMatchObject({
      scenario: { id: created.id },
      today: '2026-12-12',
      through: '2027-11-30',
      summary: {
        baseFreeToday: '10000000',
        scenarioFreeToday: '10000000',
        baseline: '0',
        baseLow: '6500000',
        baseLowDate: '2026-12-20',
        scenarioLow: '4000000',
        scenarioLowDate: '2026-12-22',
        totalDelta: '-2500000',
      },
    });
    expect(result.points).toHaveLength(12);
    expect(result.points[0]).toMatchObject({
      date: '2026-12-31',
      baseFree: '6500000',
      scenarioFree: '4000000',
      delta: '-2500000',
    });
    expect(result.changes).toEqual([
      {
        changeId: tripId,
        type: 'ADD',
        name: 'Поездка',
        date: '2026-12-22',
        impact: '-4000000',
        beforeFlow: null,
        afterFlow: '-4000000',
      },
      {
        changeId: purchase.id,
        type: 'EDIT',
        name: 'Покупка',
        date: '2026-12-20',
        impact: '1000000',
        beforeFlow: '-3000000',
        afterFlow: '-2000000',
      },
      {
        changeId: subscription.id,
        type: 'CANCEL',
        name: 'Подписка',
        date: '2026-12-15',
        impact: '500000',
        beforeFlow: '-500000',
        afterFlow: null,
      },
    ]);
    const sum = result.changes.reduce(
      (total, change) => total + BigInt(change.impact),
      BigInt(result.summary.baseline),
    );
    expect(sum.toString()).toBe(result.summary.totalDelta);
    expect((await compare('24')).points).toHaveLength(24);
    expect((await compare('36')).points).toHaveLength(36);
    expect((await admin(scenarios + '/' + created.id + '/compare?today=2026-12-12&horizon=6')).status).toBe(400);

    // Основной план не изменился.
    const history = await json(await admin(root + '/operations/history'), historyRowListSchema);
    expect(history.find((row) => row.id === purchase.id)!.amount).toBe('3000000');
    expect(history.find((row) => row.id === subscription.id)).toMatchObject({
      amount: '500000',
      cancelled: false,
    });

    // Обновление заменяет изменения сценария.
    const updated = await json(
      await admin(scenarios + '/' + created.id, {
        name: 'Без поездки',
        changes: [{ type: 'CANCEL', operationId: subscription.id }],
      }),
      planScenarioSchema,
    );
    expect(updated).toMatchObject({
      name: 'Без поездки',
      changes: [{ type: 'CANCEL', operationId: subscription.id }],
    });
    const updatedCompare = await compare('12', updated.id);
    expect(updatedCompare.summary.totalDelta).toBe('500000');
    expect(updatedCompare.changes).toHaveLength(1);

    // Наблюдатель видит сценарии и сравнение, но не может их менять.
    const invite = await json(
      await admin('/' + portfolio.id + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const email = `scenario-viewer-${Date.now()}@example.test`;
    const registered = await post('/api/auth/register', {
      email,
      password: 'MintyFlow scenario viewer password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewer = (path: string, data?: object) => api(viewerCookie, path, data);
    expect(await json(await viewer(scenarios), scenarioListSchema)).toHaveLength(1);
    expect((await viewer(scenarios + '/' + created.id + '/compare?today=2026-12-12&horizon=12')).status).toBe(200);
    expect(
      (
        await viewer(scenarios + '/template/preview', {
          template: { type: 'DELAY_INCOME', operationId: randomUUID(), days: 3 },
          today: '2026-12-12',
        })
      ).status,
    ).toBe(403);
    expect((await viewer(scenarios, { name: 'Чужой', changes: [] })).status).toBe(403);
    expect((await viewer(scenarios + '/' + created.id, { name: 'Чужой', changes: [] })).status).toBe(403);
    expect((await viewer(scenarios + '/' + created.id + '/remove', {})).status).toBe(403);

    expect((await admin(scenarios + '/' + created.id + '/remove', {})).status).toBe(204);
    expect(await json(await admin(scenarios), scenarioListSchema)).toEqual([]);
    expect((await admin(scenarios + '/' + created.id + '/remove', {})).status).toBe(404);
  });

  test('scenario templates preview stress examples and save without mutating the main plan', async () => {
    const admin = (path = '', data?: object) => api(cookie(), path, data);
    const portfolio = await json(await admin('', { name: 'Стресс-план' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const typeId = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await admin(root + '/accounts', {
          name: 'Основной',
          typeId,
          opening: '2026-12-01',
          balance: '1200000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const state = await json(await admin('?date=2026-12-01&today=2026-12-01'), workspaceDataSchema);
    const accountId = state.portfolios.find((item) => item.id === portfolio.id)!.accounts[0]!.id;
    const salary = await json(
      await admin(root + '/operations', {
        name: 'Зарплата',
        kind: 'INCOME',
        amount: '4000000',
        date: '2026-12-10',
        accountId,
      }),
      idResponse,
    );
    const rent = await json(
      await admin(root + '/operations', {
        name: 'Аренда',
        kind: 'EXPENSE',
        amount: '2500000',
        date: '2026-12-12',
        accountId,
      }),
      idResponse,
    );
    const scenarios = root + '/scenarios';
    const previewPath = scenarios + '/template/preview';
    const preview = async (template: object, horizon = '12') =>
      await json(
        await admin(previewPath, { template, today: '2026-12-01', horizon }),
        scenarioTemplatePreviewSchema,
      );

    const delayed = await preview({ type: 'DELAY_INCOME', operationId: salary.id, days: 7 });
    expect(delayed.status).toBe('READY');
    if (delayed.status !== 'READY') throw new Error('delay preview');
    expect(delayed.affected).toEqual([
      {
        change: 'SHIFT',
        operationId: salary.id,
        kind: 'INCOME',
        name: 'Зарплата',
        dateBefore: '2026-12-10',
        dateAfter: '2026-12-17',
        amountBefore: '4000000',
        amountAfter: '4000000',
        accountId,
      },
    ]);
    expect(delayed.changes).toEqual([{ type: 'EDIT', operationId: salary.id, date: '2026-12-17' }]);
    expect(delayed.comparison.analysis).toEqual({
      gap: {
        kind: 'NEW',
        date: '2026-12-12',
        shortfall: '1300000',
        baseShortfall: '0',
        operationId: rent.id,
        operationName: 'Аренда',
      },
      minBalance: '-1300000',
      minDate: '2026-12-12',
      recovery: { status: 'RECOVERED', date: '2026-12-17', balance: '2700000' },
    });
    expect(delayed.comparison.points).toHaveLength(12);
    const delayedLong = await preview({ type: 'DELAY_INCOME', operationId: salary.id, days: 7 }, '24');
    if (delayedLong.status !== 'READY') throw new Error('long delay preview');
    expect(delayedLong.comparison.points).toHaveLength(24);

    const reduced = await preview({ type: 'REDUCE_INCOME', operationIds: [salary.id], percent: 20 });
    expect(reduced.status).toBe('READY');
    if (reduced.status !== 'READY') throw new Error('reduce preview');
    expect(reduced.affected).toEqual([
      {
        change: 'REDUCE',
        operationId: salary.id,
        kind: 'INCOME',
        name: 'Зарплата',
        dateBefore: '2026-12-10',
        dateAfter: '2026-12-10',
        amountBefore: '4000000',
        amountAfter: '3200000',
        accountId,
      },
    ]);
    expect(reduced.changes).toEqual([{ type: 'EDIT', operationId: salary.id, amount: '3200000' }]);
    expect(reduced.comparison.analysis.gap).toBeNull();
    expect(reduced.comparison.analysis.recovery).toBeNull();
    expect(reduced.comparison.points[0]).toMatchObject({
      date: '2026-12-31',
      baseFree: '2700000',
      scenarioFree: '1900000',
      delta: '-800000',
    });

    const extra = await preview({
      type: 'EXTRA_EXPENSE',
      name: 'Ремонт',
      amount: '1000000',
      date: '2026-12-15',
      accountId,
    });
    expect(extra.status).toBe('READY');
    if (extra.status !== 'READY') throw new Error('extra preview');
    const extraChange = extra.changes[0];
    if (!extraChange || extraChange.type !== 'ADD') throw new Error('extra add');
    expect(extraChange).toMatchObject({
      type: 'ADD',
      kind: 'EXPENSE',
      name: 'Ремонт',
      amount: '1000000',
      date: '2026-12-15',
      accountId,
    });
    expect(extraChange.id).toMatch(/^[a-f0-9-]+$/);
    const extraId = extraChange.id;
    expect(extra.affected).toEqual([
      {
        change: 'ADD',
        operationId: extraId,
        kind: 'EXPENSE',
        name: 'Ремонт',
        dateBefore: null,
        dateAfter: '2026-12-15',
        amountBefore: '0',
        amountAfter: '1000000',
        accountId,
      },
    ]);
    expect(extra.comparison.analysis.gap).toBeNull();
    expect(extra.comparison.points[0]).toMatchObject({
      date: '2026-12-31',
      baseFree: '2700000',
      scenarioFree: '1700000',
      delta: '-1000000',
    });

    const missing = await preview({ type: 'DELAY_INCOME', operationId: randomUUID(), days: 3 });
    expect(missing).toEqual({ status: 'INCOME_NOT_FOUND' });
    expect('comparison' in missing).toBe(false);
    expect(
      (
        await admin(previewPath, {
          template: { type: 'DELAY_INCOME', operationId: salary.id, days: 0 },
          today: '2026-12-01',
        })
      ).status,
    ).toBe(400);

    expect(await json(await admin(scenarios), scenarioListSchema)).toEqual([]);
    const history = async () => await json(await admin(root + '/operations/history'), historyRowListSchema);
    const before = await history();
    expect(before.find((row) => row.id === salary.id)!.amount).toBe('4000000');
    expect(before.find((row) => row.id === rent.id)!.amount).toBe('2500000');

    const saved = await json(
      await admin(scenarios, { name: 'Ремонт', changes: extra.changes }),
      planScenarioSchema,
    );
    expect(saved.changes).toEqual(extra.changes);
    const compared = await json(
      await admin(scenarios + '/' + saved.id + '/compare?today=2026-12-01&horizon=12'),
      scenarioCompareSchema,
    );
    expect(compared.analysis).toEqual(extra.comparison.analysis);
    expect(compared.summary.totalDelta).toBe('-1000000');
    const after = await history();
    expect(after.some((row) => row.name === 'Ремонт')).toBe(false);
    expect(after.find((row) => row.id === salary.id)!.amount).toBe('4000000');
    expect(after.find((row) => row.id === rent.id)!.amount).toBe('2500000');
    const projection = await json(
      await admin(root + '/projection?date=2026-12-15&today=2026-12-01'),
      portfolioPresentSchema,
    );
    expect(projection.rows.filter((row) => row.date >= '2026-12-01')).toHaveLength(2);
    expect(projection.rows.some((row) => row.name === 'Ремонт')).toBe(false);
  });
}
