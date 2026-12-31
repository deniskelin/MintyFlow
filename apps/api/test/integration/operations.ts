import {
  historyRowListSchema,
  idResponse,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function operationTests(cookie: () => string) {
  test('a plan can be confirmed only once and keeps its date and amount', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types, categories } = await json(await call('', { name: 'Декабрь' }), portfolioPresentSchema);
    const path = '/' + id;
    const operations = path + '/operations';
    const at = async (date: string) =>
      (await json(await call('?date=' + date + '&today=2026-12-09'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === id,
      )!;
    const account = { typeId: types[0]!.id, name: 'Дебетовый', balance: '30000000', opening: '2026-12-01' };
    await call(path + '/accounts', account);
    const accountId = (await at(account.opening)).accounts[0]!.id;
    const plan = {
      name: 'Зарплата',
      date: '2026-12-10',
      kind: 'INCOME',
      amount: '16000000',
      categoryId: categories[0]!.id,
    };
    expect((await call(operations, { ...plan, amount: '0' })).status).toBe(400);
    expect((await call(operations, { ...plan, done: true })).status).toBe(400);
    expect((await call(operations, plan)).status).toBe(201);
    const before = await at('2026-12-10');
    expect(before.totals.free).toBe('30000000');
    expect(before.rows[0]!.free).toBe('46000000');
    const confirm = operations + '/' + before.rows[0]!.id + '/confirm';
    const actual = { date: '2026-12-11', amount: '14500000', accountId };
    expect((await call(confirm, { ...actual, date: '2026-11-30' })).status).toBe(400);
    const results = await Promise.all([call(confirm, actual), call(confirm, actual)]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    expect((await at('2026-12-10')).totals.net).toBe('30000000');
    const done = await at('2026-12-11');
    expect(done.totals.free).toBe('44500000');
    expect(done.rows).toHaveLength(1);
    expect(done.rows[0]).toMatchObject({
      actual: true,
      planned: plan.date,
      amount: plan.amount,
      delta: actual.amount,
      date: actual.date,
      free: '44500000',
    });
    const expense = { kind: 'EXPENSE', date: actual.date, amount: '50000000', accountId, done: true };
    expect((await call(operations, expense)).status).toBe(422);
    expect((await call(operations, { ...expense, allowNegative: true })).ok).toBe(true);
    expect((await at(actual.date)).totals.free).toBe('-5500000');
  });

  test('completed expenses, confirmed plans and adjustments can be edited after the fact', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types, categories } = await json(
      await call('', { name: 'Редактирование' }),
      portfolioPresentSchema,
    );
    const path = '/' + id;
    const operations = path + '/operations';
    const at = async (date: string) =>
      (await json(await call('?date=' + date + '&today=2026-12-20'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === id,
      )!;
    const typeId = types.find((type) => type.base === 'CASH')!.id;
    for (const [name, balance] of [
      ['Дебетовый', '30000000'],
      ['Малый', '100000'],
      ['Корректировка', '10000000'],
    ] as const)
      await call(path + '/accounts', { typeId, name, balance, opening: '2026-12-01' });
    const [main, , small] = (await at('2026-12-20')).accounts.sort(
      (a, b) =>
        ['Дебетовый', 'Корректировка', 'Малый'].indexOf(a.name) -
        ['Дебетовый', 'Корректировка', 'Малый'].indexOf(b.name),
    );
    const firstCategory = categories[0]!.id;
    const secondCategory = categories[1]?.id ?? firstCategory;

    const direct = await json(
      await call(operations, {
        kind: 'EXPENSE',
        date: '2026-12-05',
        amount: '1000000',
        accountId: main!.id,
        categoryId: firstCategory,
        name: 'Кофе',
        done: true,
      }),
      idResponse,
    );
    const directRow = (await at('2026-12-20')).rows.find((row) => row.id === direct.id && row.actual)!;
    expect(directRow.paymentId).toBeTruthy();
    expect(
      (
        await call(operations + '/' + direct.id + '/edit', {
          paymentId: directRow.paymentId,
          date: '2026-12-06',
          amount: '1200000',
          accountId: main!.id,
          categoryId: secondCategory,
          name: 'Кофе и круассан',
          comment: 'Исправлено',
          tags: ['утро'],
          splits: [],
          expectedPaid: directRow.paid,
          revision: directRow.revision,
        })
      ).status,
    ).toBe(204);
    const editedDirect = (await at('2026-12-20')).rows.find((row) => row.id === direct.id && row.actual)!;
    expect(editedDirect).toMatchObject({
      kind: 'EXPENSE',
      planned: '2026-12-06',
      date: '2026-12-06',
      amount: '1200000',
      delta: '-1200000',
      name: 'Кофе и круассан',
      comment: 'Исправлено',
      categoryId: secondCategory,
      tags: ['утро'],
    });

    const plan = await json(
      await call(operations, {
        kind: 'INCOME',
        date: '2026-12-10',
        amount: '16000000',
        categoryId: firstCategory,
        name: 'Зарплата',
      }),
      idResponse,
    );
    await call(operations + '/' + plan.id + '/confirm', {
      date: '2026-12-11',
      amount: '14500000',
      accountId: main!.id,
    });
    const confirmedRow = (await at('2026-12-20')).rows.find((row) => row.id === plan.id && row.actual)!;
    const confirmedEdit = {
      paymentId: confirmedRow.paymentId,
      date: '2026-12-12',
      amount: '15000000',
      accountId: main!.id,
      categoryId: firstCategory,
      name: 'Зарплата декабря',
      comment: 'Факт',
      tags: [],
      splits: [],
      expectedPaid: confirmedRow.paid,
      revision: confirmedRow.revision,
    };
    expect((await call(operations + '/' + plan.id + '/edit', confirmedEdit)).status).toBe(204);
    const editedConfirmed = (await at('2026-12-20')).rows.find((row) => row.id === plan.id && row.actual)!;
    expect(editedConfirmed).toMatchObject({
      kind: 'INCOME',
      planned: '2026-12-10',
      amount: '16000000',
      date: '2026-12-12',
      delta: '15000000',
      name: 'Зарплата декабря',
      comment: 'Факт',
    });
    expect((await call(operations + '/' + plan.id + '/edit', confirmedEdit)).status).toBe(409);
    expect(
      (
        await call(operations + '/' + plan.id + '/edit', {
          ...confirmedEdit,
          revision: undefined,
          expectedPaid: '1',
        })
      ).status,
    ).toBe(409);

    await call(path + '/accounts/' + small!.id + '/reconcile', {
      date: '2026-12-10',
      balance: '50000',
      expected: '100000',
      comment: 'Банк',
    });
    const adjustmentRow = (await at('2026-12-20')).rows.find(
      (row) => row.id !== direct.id && row.kind === 'ADJUST_DOWN',
    )!;
    const adjustmentEdit = {
      paymentId: adjustmentRow.paymentId,
      kind: 'ADJUST_UP',
      date: '2026-12-11',
      amount: '40000',
      accountId: small!.id,
      comment: 'Исправлено',
      expectedPaid: adjustmentRow.paid,
      revision: adjustmentRow.revision,
    };
    expect((await call(operations + '/' + adjustmentRow.id + '/edit', adjustmentEdit)).status).toBe(204);
    const editedAdjustment = (await at('2026-12-20')).rows.find(
      (row) => row.id === adjustmentRow.id && row.actual,
    )!;
    expect(editedAdjustment).toMatchObject({
      kind: 'ADJUST_UP',
      planned: '2026-12-11',
      date: '2026-12-11',
      amount: '40000',
      delta: '40000',
      comment: 'Исправлено',
    });
    expect((await at('2026-12-20')).accounts.find((account) => account.id === small!.id)!.balance).toBe('140000');
    const history = await json(await call(operations + '/history'), historyRowListSchema);
    const adjustmentHistory = history.find((row) => row.id === adjustmentRow.id)!;
    expect(adjustmentHistory.changes.some((change) => change.current.paymentAmount === '40000')).toBe(true);
    expect(adjustmentHistory.changes.some((change) => change.current.kind === 'ADJUST_UP')).toBe(true);
    const adjustmentEditWithCategory = {
      ...adjustmentEdit,
      revision: editedAdjustment.revision,
      expectedPaid: editedAdjustment.paid,
      categoryId: firstCategory,
    };
    expect((await call(operations + '/' + adjustmentRow.id + '/edit', adjustmentEditWithCategory)).status).toBe(
      400,
    );

    const smallExpense = await json(
      await call(operations, {
        kind: 'EXPENSE',
        date: '2026-12-05',
        amount: '50000',
        accountId: small!.id,
        done: true,
      }),
      idResponse,
    );
    const smallRow = (await at('2026-12-20')).rows.find((row) => row.id === smallExpense.id && row.actual)!;
    const increase = {
      paymentId: smallRow.paymentId,
      date: '2026-12-05',
      amount: '200000',
      accountId: small!.id,
      expectedPaid: smallRow.paid,
      revision: smallRow.revision,
    };
    expect((await call(operations + '/' + smallExpense.id + '/edit', increase)).status).toBe(422);
    expect(
      (await call(operations + '/' + smallExpense.id + '/edit', { ...increase, allowNegative: true })).status,
    ).toBe(204);
    expect((await at('2026-12-20')).accounts.find((account) => account.id === small!.id)!.balance).toBe('-60000');
  });
}
