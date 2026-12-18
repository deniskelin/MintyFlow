import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { api } from './portfolios';

export function scenarioTests(cookie: () => string) {
  test('scenarios overlay future plan changes without touching the base plan', async () => {
    const admin = (path = '', data?: object) => api(cookie(), path, data);
    const portfolio = await (await admin('', { name: 'Сценарии' })).json();
    const root = '/' + portfolio.id;
    const typeId = portfolio.types.find((type: { base: string }) => type.base === 'DEBIT').id;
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
    const state = await (await admin('?date=2026-12-12&today=2026-12-12')).json();
    const accountId = state.portfolios.find((p: { id: string }) => p.id === portfolio.id).accounts[0].id;
    const purchase = await (
      await admin(root + '/operations', {
        name: 'Покупка',
        kind: 'EXPENSE',
        amount: '3000000',
        date: '2026-12-20',
        accountId,
      })
    ).json();
    const subscription = await (
      await admin(root + '/operations', {
        name: 'Подписка',
        kind: 'EXPENSE',
        amount: '500000',
        date: '2026-12-15',
        accountId,
      })
    ).json();
    const tripId = randomUUID();
    const scenarios = root + '/scenarios';
    const changes = [
      {
        type: 'ADD',
        id: tripId,
        kind: 'EXPENSE',
        name: 'Поездка',
        amount: '4000000',
        date: '2026-12-22',
        accountId,
      },
      { type: 'EDIT', operationId: purchase.id, amount: '2000000' },
      { type: 'CANCEL', operationId: subscription.id },
    ];
    const createdResponse = await admin(scenarios, { name: 'Отпуск', changes });
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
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
      (await admin(scenarios + '/' + id + '/compare?today=2026-12-12&horizon=' + horizon)).json();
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
      (total: bigint, change: { impact: string }) => total + BigInt(change.impact),
      BigInt(result.summary.baseline),
    );
    expect(sum.toString()).toBe(result.summary.totalDelta);
    expect((await compare('24')).points).toHaveLength(24);
    expect((await compare('36')).points).toHaveLength(36);
    expect((await admin(scenarios + '/' + created.id + '/compare?today=2026-12-12&horizon=6')).status).toBe(400);

    // Основной план не изменился.
    const history = await (await admin(root + '/operations/history')).json();
    expect(history.find((row: { id: string }) => row.id === purchase.id).amount).toBe('3000000');
    expect(history.find((row: { id: string }) => row.id === subscription.id)).toMatchObject({
      amount: '500000',
      cancelled: false,
    });

    // Обновление заменяет изменения сценария.
    const updated = await (
      await admin(scenarios + '/' + created.id, {
        name: 'Без поездки',
        changes: [{ type: 'CANCEL', operationId: subscription.id }],
      })
    ).json();
    expect(updated).toMatchObject({
      name: 'Без поездки',
      changes: [{ type: 'CANCEL', operationId: subscription.id }],
    });
    const updatedCompare = await compare('12', updated.id);
    expect(updatedCompare.summary.totalDelta).toBe('500000');
    expect(updatedCompare.changes).toHaveLength(1);

    // Наблюдатель видит сценарии и сравнение, но не может их менять.
    const invite = await (await admin('/' + portfolio.id + '/invitations', { role: 'VIEWER' })).json();
    const email = `scenario-viewer-${Date.now()}@example.test`;
    const registered = await fetch('http://web:8080/api/auth/register', {
      method: 'POST',
      headers: { origin: 'http://web:8080', 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'MintyFlow scenario viewer password', invite: invite.token }),
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewer = (path: string, data?: object) => api(viewerCookie, path, data);
    expect(await (await viewer(scenarios)).json()).toHaveLength(1);
    expect((await viewer(scenarios + '/' + created.id + '/compare?today=2026-12-12&horizon=12')).status).toBe(200);
    expect((await viewer(scenarios, { name: 'Чужой', changes: [] })).status).toBe(403);
    expect((await viewer(scenarios + '/' + created.id, { name: 'Чужой', changes: [] })).status).toBe(403);
    expect((await viewer(scenarios + '/' + created.id + '/remove', {})).status).toBe(403);

    expect((await admin(scenarios + '/' + created.id + '/remove', {})).status).toBe(204);
    expect(await (await admin(scenarios)).json()).toEqual([]);
    expect((await admin(scenarios + '/' + created.id + '/remove', {})).status).toBe(404);
  });
}
