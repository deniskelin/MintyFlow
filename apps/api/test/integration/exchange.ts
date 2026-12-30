import { randomUUID } from 'node:crypto';
import {
  analyticsReportSchema,
  exportRowListSchema,
  historyRowListSchema,
  idResponse,
  importConfirmResponseSchema,
  importPreviewResponseSchema,
  importProfileSchema,
  importProfileListSchema,
  importRuleListSchema,
  importRuleSchema,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { withTestDatabase } from './database';
import { api, json, origin } from './http';

type Call = (path: string, data?: object) => Promise<Response>;

async function accountSetup(call: Call, name: string, opening = '2027-07-01', balance = '1000000') {
  const portfolio = await json(await call('', { name }), portfolioPresentSchema);
  const root = '/' + portfolio.id;
  const typeId = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
  expect(
    (
      await call(root + '/accounts', {
        name: 'Дебет',
        typeId,
        opening,
        balance,
        limit: '0',
      })
    ).ok,
  ).toBe(true);
  expect((await call(root + '/categories', { name: 'Связь' })).ok).toBe(true);
  const state = async (date = opening, today = opening) =>
    (await json(await call('?date=' + date + '&today=' + today), workspaceDataSchema)).portfolios.find(
      (item) => item.id === portfolio.id,
    )!;
  const account = (await state()).accounts.find((item) => item.name === 'Дебет')!;
  const category = (await state()).categories.find((item) => item.name === 'Связь')!;
  return { portfolio, root, account, category, state };
}

export function exchangeTests(cookie: () => string) {
  const call: Call = (path, data) => api(cookie(), path, data);

  test('preview, atomic confirmation, duplicate detection and exact scoped exports', async () => {
    const p = await json(await call('', { name: 'Перенос' }), portfolioPresentSchema);
    const row = {
      name: 'Зарплата «Июнь»',
      date: '2027-06-30',
      amount: '990000000000000001',
      kind: 'INCOME',
      categoryId: p.categories[0]!.id,
    };
    const path = '/' + p.id + '/operations/import';
    const body = { rows: [row, row] };
    const filter = { portfolios: [p.id], from: row.date, to: row.date };
    const read = async (data = {}) =>
      await json(await call('/exchange/export', { ...filter, ...data }), exportRowListSchema);
    const preview = await json(await call(path, body), importPreviewResponseSchema);
    expect(preview.duplicates).toEqual([1]);
    expect(preview.rows.map((item) => item.classification)).toEqual(['new', 'new']);
    expect(preview.rows[0]!.duplicate).toBe(false);
    expect(preview.rows[1]!.duplicate).toBe(true);
    expect(await read()).toEqual([]);
    const save = () =>
      call(path, {
        ...body,
        confirm: preview.token,
        selected: [0],
        choices: [{ index: 0, action: 'create' }],
      });
    expect((await Promise.all([save(), save()])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await read()).toEqual([
      expect.objectContaining({ amount: row.amount, name: row.name, category: p.categories[0]!.name }),
    ]);
    expect(await read({ categories: [p.categories[1]!.id] })).toEqual([]);
    expect(await read({ to: '2027-07-01', from: '2027-07-01' })).toEqual([]);
    expect((await json(await call(path, body), importPreviewResponseSchema)).duplicates).toEqual([0, 1]);
    expect((await call(path, { rows: [row, { ...row, date: '2027-02-29' }] })).status).toBe(400);
    expect(await read()).toHaveLength(1);
    const invalid = {
      rows: [
        { ...row, amount: '5000' },
        { ...row, done: true },
      ],
    };
    const check = await json(await call(path, invalid), importPreviewResponseSchema);
    expect((await call(path, { ...invalid, confirm: check.token, selected: [0, 1] })).status).toBe(400);
    expect(await read()).toHaveLength(1);
    const typeId = p.types.find((t) => t.base === 'CASH')!.id;
    const accountPath = '/' + p.id + '/accounts';
    expect((await call(accountPath, { name: 'Наличные', typeId, balance: '0', opening: '2027-01-01' })).ok).toBe(
      true,
    );
    const portfolio = (await json(await api(cookie()), workspaceDataSchema)).portfolios.find(
      (item) => item.id === p.id,
    )!;
    const accountId = portfolio.accounts[0]!.id;
    const actual = { rows: [{ ...row, amount: '10005', done: true, accountId }] };
    const actualPreview = await json(await call(path, actual), importPreviewResponseSchema);
    expect(actualPreview.rows[0]!.classification).toBe('plan-match');
    expect(
      (
        await call(path, {
          ...actual,
          confirm: actualPreview.token,
          selected: [0],
          choices: [{ index: 0, action: 'create' }],
        })
      ).ok,
    ).toBe(true);
    expect(await read({ accounts: [accountId] })).toEqual([
      expect.objectContaining({ account: 'Наличные', actual: true, amount: '10005' }),
    ]);
    expect((await json(await call(path, actual), importPreviewResponseSchema)).duplicates).toEqual([0]);
  });

  test('confirms a plan with another date and amount and keeps analytics and repeat import consistent', async () => {
    const { portfolio, root, account, category, state } = await accountSetup(
      call,
      'Сверка плана ' + randomUUID().slice(0, 8),
    );
    const { id: planId } = await json(
      await call(root + '/operations', {
        name: 'Интернет',
        kind: 'EXPENSE',
        date: '2027-07-05',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
        tags: ['Дом'],
      }),
      idResponse,
    );
    const row = {
      kind: 'EXPENSE',
      date: '2027-07-06',
      amount: '95000',
      accountId: account.id,
      categoryId: category.id,
      name: 'Интернет',
      done: true,
      tags: ['Дом'],
    };
    const path = root + '/operations/import';
    const beforeHistory = await json(await call(root + '/operations/history'), historyRowListSchema);
    const preview = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    expect(await json(await call(root + '/operations/history'), historyRowListSchema)).toEqual(beforeHistory);
    expect(preview.duplicates).toEqual([]);
    expect(preview.rows[0]).toMatchObject({
      classification: 'plan-match',
      duplicate: false,
      ambiguous: false,
      suggestedPlanId: planId,
    });
    const match = preview.rows[0]!.plans[0]!;
    expect(match).toMatchObject({
      id: planId,
      kind: 'EXPENSE',
      name: 'Интернет',
      due: '2027-07-05',
      planned: '2027-07-05',
      amount: '90000',
      paid: '0',
      outstanding: '90000',
      accountId: account.id,
      categoryId: category.id,
      dateDeltaDays: 1,
      amountDelta: '5000',
      tags: ['Дом'],
    });
    expect(match.reasons).toEqual(
      expect.arrayContaining(['direction', 'account', 'near-date', 'amount-more', 'name', 'category', 'tags']),
    );
    const body = {
      rows: [row],
      selected: [0],
      confirm: preview.token,
      choices: [{ index: 0, action: 'confirm', planId, completion: 'finish' }],
    };
    const attempts = await Promise.all([call(path, body), call(path, body)]);
    expect(attempts.map((item) => item.status).sort()).toEqual([201, 409]);
    const saved = attempts.find((item) => item.status === 201)!;
    expect(await json(saved, importConfirmResponseSchema)).toEqual({ created: 0, confirmed: 1 });
    const history = await json(await call(root + '/operations/history'), historyRowListSchema);
    const plan = history.find((item) => item.id === planId)!;
    expect(plan).toMatchObject({ closed: true, planned: '2027-07-05', due: '2027-07-05', amount: '90000' });
    expect(plan.payments).toEqual([
      expect.objectContaining({ date: '2027-07-06', amount: '95000', accountId: account.id }),
    ]);
    const exported = await json(
      await call('/exchange/export', {
        from: '2027-07-01',
        to: '2027-07-31',
        portfolios: [portfolio.id],
      }),
      exportRowListSchema,
    );
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({
      date: '2027-07-06',
      amount: '-95000',
      kind: 'EXPENSE',
      name: 'Интернет',
      actual: true,
      accountId: account.id,
      categoryId: category.id,
      category: 'Связь',
      tags: ['Дом'],
      operationId: planId,
    });
    const report = await json(
      await call('/analytics?portfolio=' + portfolio.id + '&from=2027-07-01&to=2027-07-31&today=2027-07-10'),
      analyticsReportSchema,
    );
    const line = report.lines.find((item) => item.id === planId)!;
    expect(line).toMatchObject({
      kind: 'EXPENSE',
      initial: { date: '2027-07-05', amount: '90000' },
      due: '2027-07-05',
      plan: '90000',
      fact: '95000',
      remaining: '0',
      diff: '-5000',
      percent: '10556',
      tags: ['Дом'],
      categories: [{ categoryId: category.id, amount: '95000' }],
      payments: [{ date: '2027-07-06', accountId: account.id, amount: '95000' }],
    });
    expect((Date.parse(line.payments[0]!.date) - Date.parse(line.initial!.date)) / 86400000).toBe(1);

    const balance = (await state('2027-07-10', '2027-07-10')).accounts.find(
      (item) => item.id === account.id,
    )!.balance;
    const repeat = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    expect(repeat.duplicates).toEqual([0]);
    expect(repeat.rows[0]).toMatchObject({ classification: 'already-recorded', duplicate: true, plans: [] });
    const conflict = await call(path, { rows: [row], selected: [0], confirm: repeat.token });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: 'import-conflict', rows: [0] });
    expect((await state('2027-07-10', '2027-07-10')).accounts.find((item) => item.id === account.id)!.balance).toBe(
      balance,
    );
    expect(await json(await call(root + '/operations/history'), historyRowListSchema)).toEqual(history);
  });

  test('offers partial execution and finish with the actual smaller amount', async () => {
    const { portfolio, root, account, category } = await accountSetup(
      call,
      'Частичная сверка ' + randomUUID().slice(0, 8),
      '2027-08-01',
      '2000000',
    );
    const first = await json(
      await call(root + '/operations', {
        name: 'Интернет',
        kind: 'EXPENSE',
        date: '2027-08-05',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
        tags: ['Дом'],
      }),
      idResponse,
    );
    const second = await json(
      await call(root + '/operations', {
        name: 'Телефон',
        kind: 'EXPENSE',
        date: '2027-08-15',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
      }),
      idResponse,
    );
    const rows = [
      {
        kind: 'EXPENSE',
        date: '2027-08-06',
        amount: '70000',
        accountId: account.id,
        categoryId: category.id,
        name: 'Интернет',
        done: true,
        tags: ['Дом'],
      },
      {
        kind: 'EXPENSE',
        date: '2027-08-16',
        amount: '70000',
        accountId: account.id,
        categoryId: category.id,
        name: 'Телефон',
        done: true,
      },
    ];
    const path = root + '/operations/import';
    const preview = await json(await call(path, { rows }), importPreviewResponseSchema);
    expect(preview.rows.map((item) => item.classification)).toEqual(['plan-match', 'plan-match']);
    expect(preview.rows[0]!.suggestedPlanId).toBe(first.id);
    expect(preview.rows[1]!.suggestedPlanId).toBe(second.id);
    expect(preview.rows[0]!.plans[0]).toMatchObject({ amountDelta: '-20000', outstanding: '90000' });
    const response = await call(path, {
      rows,
      selected: [0, 1],
      confirm: preview.token,
      choices: [
        { index: 0, action: 'confirm', planId: first.id, completion: 'partial', nextDate: '2027-08-20' },
        { index: 1, action: 'confirm', planId: second.id, completion: 'finish' },
      ],
    });
    expect(response.status).toBe(201);
    expect(await json(response, importConfirmResponseSchema)).toEqual({ created: 0, confirmed: 2 });
    const history = await json(await call(root + '/operations/history'), historyRowListSchema);
    expect(history.find((item) => item.id === first.id)).toMatchObject({
      closed: false,
      due: '2027-08-20',
      planned: '2027-08-05',
      amount: '90000',
      payments: [expect.objectContaining({ date: '2027-08-06', amount: '70000' })],
    });
    expect(history.find((item) => item.id === second.id)).toMatchObject({
      closed: true,
      due: '2027-08-15',
      planned: '2027-08-15',
      amount: '90000',
      payments: [expect.objectContaining({ date: '2027-08-16', amount: '70000' })],
    });
    const exported = await json(
      await call('/exchange/export', {
        from: '2027-08-01',
        to: '2027-08-31',
        portfolios: [portfolio.id],
      }),
      exportRowListSchema,
    );
    expect(
      exported.filter((item) => item.operationId === first.id).map((item) => [item.date, item.amount, item.actual]),
    ).toEqual([
      ['2027-08-06', '-70000', true],
      ['2027-08-20', '-20000', false],
    ]);
    expect(
      exported
        .filter((item) => item.operationId === second.id)
        .map((item) => [item.date, item.amount, item.actual]),
    ).toEqual([['2027-08-16', '-70000', true]]);
    const report = await json(
      await call('/analytics?portfolio=' + portfolio.id + '&from=2027-08-01&to=2027-08-31&today=2027-08-20'),
      analyticsReportSchema,
    );
    expect(report.lines.find((item) => item.id === first.id)).toMatchObject({
      initial: { date: '2027-08-05', amount: '90000' },
      plan: '90000',
      fact: '70000',
      remaining: '20000',
      due: '2027-08-20',
      diff: '20000',
      percent: '7778',
      tags: ['Дом'],
      payments: [expect.objectContaining({ date: '2027-08-06', amount: '70000' })],
    });
    expect(report.lines.find((item) => item.id === second.id)).toMatchObject({
      initial: { date: '2027-08-15', amount: '90000' },
      plan: '90000',
      fact: '70000',
      remaining: '0',
      diff: '20000',
      percent: '7778',
    });
  });

  test('shows variants for similar plans and does not confirm one plan twice', async () => {
    const { root, account, category } = await accountSetup(
      call,
      'Неоднозначная сверка ' + randomUUID().slice(0, 8),
      '2027-09-01',
    );
    const first = await json(
      await call(root + '/operations', {
        name: 'Интернет',
        kind: 'EXPENSE',
        date: '2027-09-05',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
      }),
      idResponse,
    );
    const second = await json(
      await call(root + '/operations', {
        name: 'Интернет',
        kind: 'EXPENSE',
        date: '2027-09-06',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
      }),
      idResponse,
    );
    const row = {
      kind: 'EXPENSE',
      date: '2027-09-06',
      amount: '95000',
      accountId: account.id,
      categoryId: category.id,
      name: 'Интернет',
      done: true,
    };
    const path = root + '/operations/import';
    const preview = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    expect(preview.rows[0]).toMatchObject({
      classification: 'plan-match',
      ambiguous: true,
      suggestedPlanId: null,
    });
    expect(preview.rows[0]!.plans.map((item) => item.id).sort()).toEqual([first.id, second.id].sort());
    expect((await call(path, { rows: [row], selected: [0], confirm: preview.token })).status).toBe(409);
    const twoRows = await json(await call(path, { rows: [row, row] }), importPreviewResponseSchema);
    expect(twoRows.duplicates).toEqual([1]);
    const duplicatePlan = await call(path, {
      rows: [row, row],
      selected: [0, 1],
      confirm: twoRows.token,
      choices: [
        { index: 0, action: 'confirm', planId: first.id, completion: 'finish' },
        { index: 1, action: 'confirm', planId: first.id, completion: 'finish' },
      ],
    });
    expect(duplicatePlan.status).toBe(409);
    const before = await json(await call(root + '/operations/history'), historyRowListSchema);
    expect(before.filter((item) => item.payments.length)).toHaveLength(0);
    const confirmed = await call(path, {
      rows: [row],
      selected: [0],
      confirm: preview.token,
      choices: [{ index: 0, action: 'confirm', planId: first.id, completion: 'finish' }],
    });
    expect(confirmed.status).toBe(201);
    expect(await json(confirmed, importConfirmResponseSchema)).toEqual({ created: 0, confirmed: 1 });
    const after = await json(await call(root + '/operations/history'), historyRowListSchema);
    expect(after.find((item) => item.id === first.id)).toMatchObject({ closed: true });
    expect(after.find((item) => item.id === second.id)).toMatchObject({ closed: false });
    expect(after.find((item) => item.id === second.id)!.payments).toEqual([]);
  });

  test('keeps two identical real purchases and rejects a third on repeat import', async () => {
    const { portfolio, root, account, category } = await accountSetup(
      call,
      'Одинаковые покупки ' + randomUUID().slice(0, 8),
      '2027-10-01',
    );
    const row = {
      kind: 'EXPENSE',
      date: '2027-10-10',
      amount: '50000',
      accountId: account.id,
      categoryId: category.id,
      name: 'Кофе',
      done: true,
    };
    const path = root + '/operations/import';
    const preview = await json(await call(path, { rows: [row, row] }), importPreviewResponseSchema);
    expect(preview.rows.map((item) => item.classification)).toEqual(['new', 'new']);
    expect(preview.rows.map((item) => item.duplicate)).toEqual([false, true]);
    expect(preview.duplicates).toEqual([1]);
    const saved = await call(path, {
      rows: [row, row],
      selected: [0, 1],
      confirm: preview.token,
      choices: [
        { index: 0, action: 'create' },
        { index: 1, action: 'create' },
      ],
    });
    expect(saved.status).toBe(201);
    expect(await json(saved, importConfirmResponseSchema)).toEqual({ created: 2, confirmed: 0 });
    const purchased = async () =>
      await json(
        await call('/exchange/export', {
          from: '2027-10-01',
          to: '2027-10-31',
          portfolios: [portfolio.id],
        }),
        exportRowListSchema,
      );
    const exported = await purchased();
    expect(exported).toHaveLength(2);
    expect(new Set(exported.map((item) => item.operationId)).size).toBe(2);
    expect(exported.every((item) => item.amount === '-50000' && item.date === '2027-10-10')).toBe(true);
    const repeat = await json(await call(path, { rows: [row, row] }), importPreviewResponseSchema);
    expect(repeat.duplicates).toEqual([0, 1]);
    expect(repeat.rows.map((item) => item.classification)).toEqual(['already-recorded', 'already-recorded']);
    const conflict = await call(path, {
      rows: [row, row],
      selected: [0, 1],
      confirm: repeat.token,
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: 'import-conflict', rows: [0, 1] });
    expect(await purchased()).toEqual(exported);
  });

  test('rejects a stale plan state atomically and lets the user review rows again', async () => {
    const { portfolio, root, account, category } = await accountSetup(
      call,
      'Конфликт сверки ' + randomUUID().slice(0, 8),
      '2027-11-01',
    );
    const plan = await json(
      await call(root + '/operations', {
        name: 'Аренда',
        kind: 'EXPENSE',
        date: '2027-11-05',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
      }),
      idResponse,
    );
    const rows = [
      {
        kind: 'EXPENSE',
        date: '2027-11-06',
        amount: '90000',
        accountId: account.id,
        categoryId: category.id,
        name: 'Аренда',
        done: true,
      },
      {
        kind: 'EXPENSE',
        date: '2027-11-07',
        amount: '30000',
        accountId: account.id,
        name: 'Кафе',
        done: true,
      },
    ];
    const path = root + '/operations/import';
    const preview = await json(await call(path, { rows }), importPreviewResponseSchema);
    expect(preview.rows.map((item) => item.classification)).toEqual(['plan-match', 'new']);
    expect((await call(root + '/operations/' + plan.id + '/cancel', { expectedPaid: '0' })).ok).toBe(true);
    const historyBefore = await json(await call(root + '/operations/history'), historyRowListSchema);
    const stale = await call(path, {
      rows,
      selected: [0, 1],
      confirm: preview.token,
      choices: [
        { index: 0, action: 'confirm', planId: plan.id, completion: 'finish' },
        { index: 1, action: 'create' },
      ],
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'import-conflict', rows: [0, 1] });
    expect(await json(await call(root + '/operations/history'), historyRowListSchema)).toEqual(historyBefore);
    expect(
      await json(
        await call('/exchange/export', {
          from: '2027-11-01',
          to: '2027-11-30',
          portfolios: [portfolio.id],
        }),
        exportRowListSchema,
      ),
    ).toEqual([]);
    const fresh = await json(await call(path, { rows }), importPreviewResponseSchema);
    expect(fresh.rows.map((item) => item.classification)).toEqual(['new', 'new']);
    expect(fresh.rows[0]!.plans).toEqual([]);
    const created = await call(path, { rows, selected: [1], confirm: fresh.token });
    expect(created.status).toBe(201);
    expect(await json(created, importConfirmResponseSchema)).toEqual({ created: 1, confirmed: 0 });
    const history = await json(await call(root + '/operations/history'), historyRowListSchema);
    expect(history.find((item) => item.id === plan.id)).toMatchObject({ cancelled: true, closed: false });
    expect(history.filter((item) => item.name === 'Кафе')).toHaveLength(1);
  });

  test('does not match linked refunds, transfers and fees as plain plans', async () => {
    const { portfolio, root, account, category } = await accountSetup(
      call,
      'Спецсвязи ' + randomUUID().slice(0, 8),
      '2027-12-01',
      '2000000',
    );
    const source = await json(
      await call(root + '/operations', {
        name: 'Покупка',
        kind: 'EXPENSE',
        date: '2027-12-05',
        amount: '100000',
        accountId: account.id,
        categoryId: category.id,
      }),
      idResponse,
    );
    expect(
      (
        await call(root + '/operations/' + source.id + '/confirm', {
          date: '2027-12-05',
          amount: '40000',
          accountId: account.id,
          expectedPaid: '0',
          remainder: 'KEEP',
        })
      ).ok,
    ).toBe(true);
    const refund = await call(root + '/operations/' + source.id + '/refund', {
      date: '2027-12-05',
      amount: '10000',
      accountId: account.id,
    });
    expect(refund.status).toBe(201);
    const typeId = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await call(root + '/accounts', {
          name: 'Второй',
          typeId,
          opening: '2027-12-01',
          balance: '500000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const secondAccount = (
      await json(await call('?date=2027-12-01&today=2027-12-01'), workspaceDataSchema)
    ).portfolios
      .find((item) => item.id === portfolio.id)!
      .accounts.find((item) => item.name === 'Второй')!;
    const transfer = await call('/transfers', {
      from: account.id,
      to: secondAccount.id,
      amount: '50000',
      fee: '1000',
      date: '2027-12-05',
      transfer: 'TRANSFER',
      done: false,
    });
    expect(transfer.status).toBe(201);
    const path = root + '/operations/import';
    const preview = await json(
      await call(path, {
        rows: [
          {
            kind: 'EXPENSE',
            date: '2027-12-06',
            amount: '60000',
            accountId: account.id,
            categoryId: category.id,
            name: 'Покупка',
            done: true,
          },
          {
            kind: 'EXPENSE',
            date: '2027-12-05',
            amount: '50000',
            accountId: secondAccount.id,
            done: true,
          },
          {
            kind: 'EXPENSE',
            date: '2027-12-05',
            amount: '1000',
            accountId: account.id,
            done: true,
          },
        ],
      }),
      importPreviewResponseSchema,
    );
    expect(preview.rows.map((item) => item.classification)).toEqual(['new', 'new', 'new']);
    expect(preview.rows.every((item) => item.plans.length === 0)).toBe(true);
  });

  test('applies import rules with normalization, order, protection and repeat import', async () => {
    const { root, account, state } = await accountSetup(
      call,
      'Правила импорта ' + randomUUID().slice(0, 8),
      '2028-02-01',
      '2000000',
    );
    const addCategory = async (name: string) => {
      const status = (await call(root + '/categories', { name })).status;
      expect([204, 409]).toContain(status);
      return (await state()).categories.find((item) => item.name === name)!.id;
    };
    const transport = await addCategory('Транспорт');
    const food = await addCategory('Еда');
    const rules = root + '/import-rules';
    expect((await call(rules)).status).toBe(200);
    const first = await json(
      await call(rules, {
        kind: 'EXPENSE',
        description: '  Метро  ',
        categoryId: transport,
        tags: ['Поездки', ' поездки ', 'Дом'],
      }),
      importRuleSchema,
    );
    expect(first).toMatchObject({
      kind: 'EXPENSE',
      description: 'Метро',
      categoryId: transport,
      accountId: null,
      tags: ['Поездки', 'Дом'],
      enabled: true,
      position: 0,
    });
    const second = await json(
      await call(rules, {
        kind: 'EXPENSE',
        description: 'москва',
        categoryId: food,
        tags: ['Город'],
      }),
      importRuleSchema,
    );
    expect(second.position).toBe(1);
    expect((await json(await call(rules), importRuleListSchema)).map((item) => item.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect((await call(rules, { kind: 'EXPENSE', description: '   ', categoryId: transport })).status).toBe(400);
    expect((await call(rules, { kind: 'EXPENSE', description: 'Кафе' })).status).toBe(400);
    expect(
      (await call(rules, { kind: 'EXPENSE', description: 'Кафе', accountId: randomUUID(), tags: ['X'] })).status,
    ).toBe(404);
    const other = await json(
      await call('', { name: 'Чужой портфель ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    expect(await json(await call(rules), importRuleListSchema)).toHaveLength(2);

    const rows = [
      {
        kind: 'EXPENSE',
        date: '2028-02-05',
        amount: '10000',
        accountId: account.id,
        name: 'МЕТРО Москва',
        tags: ['Дом'],
        done: true,
      },
      {
        kind: 'EXPENSE',
        date: '2028-02-06',
        amount: '20000',
        accountId: account.id,
        name: 'метро  Москва',
        done: true,
      },
      {
        kind: 'EXPENSE',
        date: '2028-02-07',
        amount: '30000',
        accountId: account.id,
        name: 'Метро Маркет',
        done: true,
      },
      {
        kind: 'EXPENSE',
        date: '2028-02-08',
        amount: '40000',
        accountId: account.id,
        name: 'Продукты',
        done: true,
      },
      {
        kind: 'INCOME',
        date: '2028-02-09',
        amount: '50000',
        accountId: account.id,
        name: 'Метро',
        done: true,
      },
    ];
    const path = root + '/operations/import';
    const preview = await json(await call(path, { rows }), importPreviewResponseSchema);
    expect(preview.rows[0]).toMatchObject({
      classification: 'new',
      before: { categoryId: null, tags: ['Дом'] },
      result: { categoryId: transport, tags: ['Дом', 'Поездки'] },
      rule: {
        id: first.id,
        appliedCategory: true,
        appliedTags: ['Поездки'],
        categorySkipped: null,
        overlapping: [{ id: second.id, description: 'москва' }],
      },
    });
    expect(preview.rows[1]).toMatchObject({
      result: { categoryId: transport, tags: ['Поездки', 'Дом'] },
      rule: { id: first.id, appliedCategory: true, categorySkipped: null },
    });
    expect(preview.rows[2]).toMatchObject({
      result: { categoryId: transport, tags: ['Поездки', 'Дом'] },
      rule: { id: first.id, overlapping: [] },
    });
    expect(preview.rows[3]).toMatchObject({
      result: { categoryId: null, tags: [] },
      rule: null,
    });
    expect(preview.rows[4]).toMatchObject({
      result: { categoryId: null, tags: [] },
      rule: null,
    });

    const disabled = await json(await call(rules + '/' + first.id, { ...first, enabled: false }), importRuleSchema);
    expect(disabled.enabled).toBe(false);
    const withSecond = await json(await call(path, { rows: rows.slice(0, 2) }), importPreviewResponseSchema);
    expect(withSecond.rows[0]).toMatchObject({
      result: { categoryId: food, tags: ['Дом', 'Город'] },
      rule: { id: second.id, appliedCategory: true, overlapping: [] },
    });
    expect(withSecond.rows[1]).toMatchObject({
      result: { categoryId: food, tags: ['Город'] },
      rule: { id: second.id },
    });
    await call(rules + '/' + first.id, { ...first, enabled: true });

    const reordered = await json(
      await call(rules + '/order', { ids: [second.id, first.id] }),
      importRuleListSchema,
    );
    expect(reordered.map((item) => [item.id, item.position])).toEqual([
      [second.id, 0],
      [first.id, 1],
    ]);
    const orderedPreview = await json(await call(path, { rows: rows.slice(0, 1) }), importPreviewResponseSchema);
    expect(orderedPreview.rows[0]).toMatchObject({
      result: { categoryId: food, tags: ['Дом', 'Город'] },
      rule: { id: second.id, overlapping: [{ id: first.id, description: 'Метро' }] },
    });
    expect((await call(rules + '/order', { ids: [first.id] })).status).toBe(400);
    await call(rules + '/order', { ids: [first.id, second.id] });

    const refined = await json(
      await call(rules + '/' + first.id, {
        ...first,
        description: 'метро москва',
        tags: ['Поездки'],
      }),
      importRuleSchema,
    );
    expect(refined.description).toBe('метро москва');
    const refinedPreview = await json(await call(path, { rows }), importPreviewResponseSchema);
    expect(refinedPreview.rows.map((row) => row.rule?.id ?? null)).toEqual([first.id, first.id, null, null, null]);
    expect(refinedPreview.rows[0]!.result).toEqual({
      categoryId: transport,
      tags: ['Дом', 'Поездки'],
    });

    const protectedRows = [
      { ...rows[0]!, categoryId: food },
      { ...rows[1]!, categoryId: null, tags: ['Своё'], manual: { category: true, tags: true } },
      rows[2]!,
      rows[3]!,
      rows[4]!,
    ];
    const protectedPreview = await json(await call(path, { rows: protectedRows }), importPreviewResponseSchema);
    expect(protectedPreview.rows[0]).toMatchObject({
      result: { categoryId: food, tags: ['Дом', 'Поездки'] },
      rule: { appliedCategory: false, appliedTags: ['Поездки'], categorySkipped: 'protected' },
    });
    expect(protectedPreview.rows[1]).toMatchObject({
      result: { categoryId: null, tags: ['Своё'] },
      rule: { appliedCategory: false, appliedTags: [], categorySkipped: 'protected' },
    });

    const saved = await call(path, {
      rows: protectedRows,
      selected: [0, 1, 2, 3, 4],
      confirm: protectedPreview.token,
      choices: [0, 1, 2, 3, 4].map((index) => ({ index, action: 'create' as const })),
    });
    expect(saved.status).toBe(201);
    expect(await json(saved, importConfirmResponseSchema)).toEqual({ created: 5, confirmed: 0 });
    const exported = await json(
      await call('/exchange/export', {
        from: '2028-02-01',
        to: '2028-02-28',
        portfolios: [(await state()).id],
      }),
      exportRowListSchema,
    );
    const byName = new Map(exported.map((item) => [item.name, item]));
    expect(byName.get('МЕТРО Москва')).toMatchObject({
      date: '2028-02-05',
      amount: '-10000',
      accountId: account.id,
      categoryId: food,
      tags: ['Дом', 'Поездки'],
    });
    expect(byName.get('метро  Москва')).toMatchObject({
      date: '2028-02-06',
      amount: '-20000',
      accountId: account.id,
      categoryId: null,
      tags: ['Своё'],
    });
    expect(byName.get('Метро Маркет')).toMatchObject({ categoryId: null, tags: [] });
    expect(byName.get('Продукты')).toMatchObject({ categoryId: null, tags: [] });
    expect(byName.get('Метро')).toMatchObject({ kind: 'INCOME', categoryId: null, tags: [] });

    const repeat = await json(await call(path, { rows: protectedRows }), importPreviewResponseSchema);
    expect(repeat.duplicates).toEqual([0, 1, 2, 3, 4]);
    expect(repeat.rows.every((row) => row.classification === 'already-recorded')).toBe(true);
    const conflict = await call(path, {
      rows: protectedRows,
      selected: [0],
      confirm: repeat.token,
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: 'import-conflict', rows: [0] });
    const afterRepeat = await json(
      await call('/exchange/export', {
        from: '2028-02-01',
        to: '2028-02-28',
        portfolios: [(await state()).id],
      }),
      exportRowListSchema,
    );
    expect(afterRepeat).toHaveLength(5);

    const stalePreview = await json(
      await call(path, {
        rows: [
          {
            kind: 'EXPENSE',
            date: '2028-02-15',
            amount: '7000',
            accountId: account.id,
            name: 'метро  Москва',
            done: true,
          },
        ],
      }),
      importPreviewResponseSchema,
    );
    await call(rules + '/' + first.id, { ...refined, description: 'поезд' });
    const stale = await call(path, {
      rows: [
        {
          kind: 'EXPENSE',
          date: '2028-02-15',
          amount: '7000',
          accountId: account.id,
          name: 'метро  Москва',
          done: true,
        },
      ],
      selected: [0],
      confirm: stalePreview.token,
      choices: [{ index: 0, action: 'create' }],
    });
    expect(stale.status).toBe(409);
    expect((await state()).rows.filter((row) => row.name === 'метро  Москва')).toHaveLength(1);
    expect(other.id).toBeTruthy();
  });

  test('isolates rules by portfolio, survives archived and deleted categories and checks rights', async () => {
    const { portfolio, root, account, state } = await accountSetup(
      call,
      'Изоляция правил ' + randomUUID().slice(0, 8),
      '2028-03-01',
    );
    expect((await call(root + '/categories', { name: 'Удаляемая' })).status).toBe(204);
    const removable = (await state()).categories.find((item) => item.name === 'Удаляемая')!;
    const rulesPath = root + '/import-rules';
    const rule = await json(
      await call(rulesPath, {
        kind: 'EXPENSE',
        description: 'Кафе',
        categoryId: removable.id,
        tags: ['Еда'],
      }),
      importRuleSchema,
    );
    expect((await call(root + '/categories/' + removable.id, { name: 'Удаляемая', archived: true })).status).toBe(
      204,
    );
    const path = root + '/operations/import';
    const row = {
      kind: 'EXPENSE',
      date: '2028-03-05',
      amount: '5000',
      accountId: account.id,
      name: 'Кафе Москва',
      done: true,
    };
    const archived = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    expect(archived.rows[0]).toMatchObject({
      result: { categoryId: null, tags: ['Еда'] },
      rule: { id: rule.id, appliedCategory: false, categorySkipped: 'unavailable', appliedTags: ['Еда'] },
    });
    await withTestDatabase(async (pool) => {
      await pool.query('DELETE FROM "Category" WHERE id = $1', [removable.id]);
    });
    const listed = await json(await call(rulesPath), importRuleListSchema);
    expect(listed.find((item) => item.id === rule.id)).toMatchObject({ categoryId: null, tags: ['Еда'] });
    const deleted = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    expect(deleted.rows[0]).toMatchObject({
      result: { categoryId: null, tags: ['Еда'] },
      rule: { id: rule.id, appliedCategory: false, categorySkipped: null, appliedTags: ['Еда'] },
    });

    const other = await accountSetup(call, 'Другой портфель ' + randomUUID().slice(0, 8), '2028-03-01');
    const foreignRule = await json(
      await call(other.root + '/import-rules', {
        kind: 'EXPENSE',
        description: 'Кафе',
        categoryId: other.category.id,
        tags: ['Чужое'],
      }),
      importRuleSchema,
    );
    const isolated = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    expect(isolated.rows[0]).toMatchObject({ result: { categoryId: null, tags: ['Еда'] } });
    expect(isolated.rows[0]!.rule?.tags).toEqual(['Еда']);
    expect(await json(await call(rulesPath), importRuleListSchema)).toEqual(listed);
    expect(await json(await call(other.root + '/import-rules'), importRuleListSchema)).toEqual([foreignRule]);
    expect((await call(rulesPath + '/' + foreignRule.id, { ...foreignRule, tags: ['Чужое'] })).status).toBe(404);
    expect((await call(rulesPath + '/' + foreignRule.id + '/remove', {})).status).toBe(404);

    const invitation = await call(root + '/invitations', { role: 'VIEWER' });
    const { token } = (await invitation.json()) as { token: string };
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `rules-${randomUUID().slice(0, 8)}@example.test`,
        password: 'MintyFlow test fixture 2026',
        invite: token,
      }),
    });
    expect(registered.status).toBe(201);
    const viewer = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewerCall: Call = (viewerPath, data) =>
      fetch(origin + '/api/portfolios' + viewerPath, {
        method: data ? 'POST' : 'GET',
        headers: { cookie: viewer, origin, 'content-type': 'application/json' },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    const profiles = root + '/import-profiles';
    const foreignProfiles = other.root + '/import-profiles';
    const input = {
      name: 'Банк',
      accountId: account.id,
      settings: {
        headers: ['Дата', 'Сумма'],
        width: 2,
        separator: 'semi',
        format: 'DMY',
        decimal: ',',
        actual: true,
        map: { date: 0, amount: 1 },
      },
    };
    expect((await call(foreignProfiles, input)).status).toBe(404);
    expect((await call(profiles, { ...input, name: ' ' })).status).toBe(400);
    const profile = await json(await call(profiles, input), importProfileSchema);
    expect(profile).toMatchObject(input);
    expect(await json(await call(foreignProfiles), importProfileListSchema)).toEqual([]);
    const pathById = profiles + '/' + profile.id;
    expect((await call(foreignProfiles + '/' + profile.id, { name: 'Чужой' })).status).toBe(404);
    expect((await call(foreignProfiles + '/' + profile.id + '/remove', {})).status).toBe(404);
    expect((await viewerCall(profiles, input)).status).toBe(403);
    expect((await viewerCall(pathById, { name: 'Карта' })).status).toBe(403);
    expect((await viewerCall(pathById + '/remove', {})).status).toBe(403);
    expect(await json(await call(pathById, { name: 'Карта' }), importProfileSchema)).toEqual({
      ...profile,
      name: 'Карта',
    });
    expect((await call(pathById + '/remove', {})).status).toBe(204);
    expect(await json(await call(profiles), importProfileListSchema)).toEqual([]);
    expect((await viewerCall(rulesPath)).status).toBe(403);
    expect((await viewerCall(rulesPath, { kind: 'EXPENSE', description: 'Кафе', tags: ['X'] })).status).toBe(403);
    expect((await viewerCall(rulesPath + '/order', { ids: [rule.id] })).status).toBe(403);
    expect(
      (await viewerCall(rulesPath + '/' + rule.id, { kind: 'EXPENSE', description: 'Кафе', tags: ['X'] })).status,
    ).toBe(403);
    expect((await viewerCall(rulesPath + '/' + rule.id + '/remove', {})).status).toBe(403);
    expect((await viewerCall(other.root + '/import-rules')).status).toBe(404);

    expect((await call('/' + portfolio.id + '/lifecycle', { action: 'ARCHIVE' })).status).toBe(204);
    expect((await call(rulesPath)).status).toBe(403);
    expect((await call(rulesPath, { kind: 'EXPENSE', description: 'Кафе', tags: ['X'] })).status).toBe(403);
  });

  test('viewer cannot preview or confirm an import', async () => {
    const { root, account, category } = await accountSetup(
      call,
      'Права сверки ' + randomUUID().slice(0, 8),
      '2028-01-01',
    );
    const row = {
      kind: 'EXPENSE',
      date: '2028-01-02',
      amount: '30000',
      accountId: account.id,
      categoryId: category.id,
      name: 'Кафе',
      done: true,
    };
    const path = root + '/operations/import';
    const preview = await json(await call(path, { rows: [row] }), importPreviewResponseSchema);
    const invitation = await call(root + '/invitations', { role: 'VIEWER' });
    const { token } = (await invitation.json()) as { token: string };
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `exchange-${randomUUID().slice(0, 8)}@example.test`,
        password: 'MintyFlow test fixture 2026',
        invite: token,
      }),
    });
    expect(registered.status).toBe(201);
    const viewer = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewerCall: Call = (viewerPath, data) =>
      fetch(origin + '/api/portfolios' + viewerPath, {
        method: data ? 'POST' : 'GET',
        headers: { cookie: viewer, origin, 'content-type': 'application/json' },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    expect((await viewerCall(path, { rows: [row] })).status).toBe(403);
    expect(
      (
        await viewerCall(path, {
          rows: [row],
          selected: [0],
          confirm: preview.token,
          choices: [{ index: 0, action: 'create' }],
        })
      ).status,
    ).toBe(403);
    expect(
      (await json(await call(root + '/operations/history'), historyRowListSchema)).filter(
        (item) => item.name === 'Кафе',
      ),
    ).toHaveLength(0);
  });
}
