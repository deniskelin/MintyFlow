import { accountBalanceResponseSchema, portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, origin } from './http';

export function projectionTests(cookie: () => string) {
  test('projection slice returns one portfolio matching workspace projection', async () => {
    const c = cookie();
    const created = await json(await api(c, '', { name: 'Проекция' }), portfolioPresentSchema);
    const projection = await json(
      await api(c, '/' + created.id + '/projection?date=2026-12-12&today=2026-12-12'),
      portfolioPresentSchema,
    );
    expect(projection).toEqual(created);
    const workspace = await json(await api(c, '?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    expect(projection).toEqual(workspace.portfolios.find((item) => item.id === created.id));
  });

  test('account balance slice matches workspace and is scoped to the portfolio', async () => {
    const c = cookie();
    const created = await json(await api(c, '', { name: 'Остаток счёта' }), portfolioPresentSchema);
    const other = await json(await api(c, '', { name: 'Чужой портфель' }), portfolioPresentSchema);
    const typeId = created.types.find((type) => type.base === 'DEBIT')!.id;
    const accountResponse = await api(c, '/' + created.id + '/accounts', {
      name: 'Основной',
      typeId,
      opening: '2026-12-01',
      balance: '30000000',
      limit: '0',
    });
    expect(accountResponse.status).toBe(204);
    const workspace = await json(await api(c, '?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const account = workspace.portfolios
      .find((item) => item.id === created.id)!
      .accounts.find((item) => item.name === 'Основной')!;
    const get = (path: string, session = c) =>
      fetch(origin + '/api/portfolios' + path, { headers: { cookie: session } });
    const response = await get('/' + created.id + '/accounts/' + account.id + '/balance?date=2026-12-12');
    expect(response.status).toBe(200);
    const balance = await json(response, accountBalanceResponseSchema);
    expect(balance).toEqual({ accountId: account.id, date: '2026-12-12', balance: account.balance });
    expect((await get('/' + other.id + '/accounts/' + account.id + '/balance?date=2026-12-12')).status).toBe(404);
    expect((await get('/' + created.id + '/accounts/' + account.id + '/balance?date=2026-02-29')).status).toBe(400);
  });
}
