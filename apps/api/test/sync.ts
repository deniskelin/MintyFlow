import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { api } from './http.js';

type TestAccount = { id: string; name: string };
type TestRow = { id: string; revision: number; actual: boolean; paid: string };
type TestPortfolio = {
  id: string;
  types: { id: string; base: string }[];
  accounts: TestAccount[];
  rows: TestRow[];
};
type TestWorkspace = { portfolios: TestPortfolio[] };

export function syncTests(cookie: () => string) {
  test('idempotency keys, client UUIDs and base revisions protect offline commands', async () => {
    const call = (path: string, data?: object, key?: string) =>
      fetch('http://web:8080/api/portfolios' + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          cookie: cookie(),
          origin: 'http://web:8080',
          ...(data ? { 'content-type': 'application/json' } : {}),
          ...(key ? { 'idempotency-key': key } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      });
    const created = (await (await call('', { name: 'Офлайн-команды', minimum: '0' })).json()) as TestPortfolio;
    const root = '/' + created.id;
    const type = created.types.find((item) => item.base === 'DEBIT');
    if (!type) throw new Error('DEBIT type missing');
    expect(
      (
        await call(root + '/accounts', {
          name: 'Кошелёк',
          typeId: type.id,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
          currency: 'RUB',
        })
      ).ok,
    ).toBe(true);
    const state = async () => {
      const data = (await (await call('?date=2026-12-12&today=2026-12-12')).json()) as TestWorkspace;
      const portfolio = data.portfolios.find((item) => item.id === created.id);
      if (!portfolio) throw new Error('Portfolio missing');
      return portfolio;
    };
    const account = (await state()).accounts.find((item) => item.name === 'Кошелёк');
    if (!account) throw new Error('Account missing');
    const operationId = randomUUID();
    const key = randomUUID();
    const operation = {
      id: operationId,
      kind: 'EXPENSE',
      name: 'Кофе',
      comment: '',
      categoryId: '',
      accountId: account.id,
      date: '2026-12-12',
      amount: '15000',
      done: false,
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await call(root + '/operations', operation, key);
      expect(response.status).toBe(201);
      const result = (await response.json()) as { id: string };
      expect(result).toEqual({ id: operationId });
    }
    expect((await call(root + '/operations', { ...operation, name: 'Другое' }, key)).status).toBe(409);
    const row = (await state()).rows.find((item) => item.id === operationId);
    if (!row) throw new Error('Operation missing');
    expect(row.revision).toBe(0);
    const confirmKey = randomUUID();
    const confirm = {
      kind: 'EXPENSE',
      name: 'Кофе',
      comment: '',
      categoryId: '',
      accountId: account.id,
      date: '2026-12-12',
      amount: '15000',
      expectedPaid: '0',
      baseRevisions: { [operationId]: 999 },
    };
    expect((await call(root + '/operations/' + operationId + '/confirm', confirm, confirmKey)).status).toBe(409);
    confirm.baseRevisions = { [operationId]: row.revision };
    expect((await call(root + '/operations/' + operationId + '/confirm', confirm, confirmKey)).status).toBe(204);
    const after = (await state()).rows.find((item) => item.id === operationId);
    if (!after) throw new Error('Confirmed operation missing');
    expect(after).toMatchObject({ actual: true, paid: '15000' });
    expect(after.revision).toBeGreaterThan(row.revision);
    const second = await api(cookie(), root + '/accounts', {
      name: 'Второй',
      typeId: type.id,
      opening: '2026-12-01',
      balance: '0',
      limit: '0',
      currency: 'RUB',
    });
    expect(second.ok).toBe(true);
    const secondAccount = (await state()).accounts.find((item) => item.name === 'Второй');
    if (!secondAccount) throw new Error('Second account missing');
    const group = randomUUID();
    const transfer = await api(cookie(), '/transfers', {
      group,
      date: '2026-12-12',
      amount: '5000',
      transfer: 'TRANSFER',
      from: account.id,
      to: secondAccount.id,
      done: true,
    });
    expect(transfer.status).toBe(201);
    const transferResult = (await transfer.json()) as { group: string };
    expect(transferResult).toEqual({ group });
  });
}
