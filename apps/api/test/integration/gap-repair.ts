import { randomUUID } from 'node:crypto';
import {
  accountBalanceResponseSchema,
  gapRepairApplyResponseSchema,
  gapRepairResultSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { withTestDatabase } from './database';
import { api, json, origin, post } from './http';

function postWithKey(cookie: string, path: string, body: object, key: string) {
  return fetch(origin + '/api/portfolios' + path, {
    method: 'POST',
    headers: {
      cookie,
      origin,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
}

export function gapRepairTests(cookie: () => string) {
  test('preview does not change the plan, viewer is denied, transfer apply is idempotent and leaves actual balances', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Разрыв ' + randomUUID().slice(0, 8) }), portfolioPresentSchema);
    const root = '/' + p.id;
    const debitType = p.types.find((type) => type.base === 'DEBIT')!.id;
    for (const [name, balance] of [
      ['А', '2000000'],
      ['Б', '1200000'],
    ] as const) {
      expect(
        (
          await call(root + '/accounts', {
            name,
            typeId: debitType,
            opening: '2026-12-01',
            balance,
            limit: '0',
          })
        ).ok,
      ).toBe(true);
    }
    const state = async () =>
      (await json(await call('?today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === p.id,
      )!;
    const current = await state();
    const accountA = current.accounts.find((account) => account.name === 'А')!;
    const accountB = current.accounts.find((account) => account.name === 'Б')!;
    const expenseA = await json(
      await call(root + '/operations', {
        name: 'Аренда',
        kind: 'EXPENSE',
        amount: '2500000',
        date: '2026-12-13',
        accountId: accountA.id,
      }),
      idResponse,
    );
    const expenseB = await json(
      await call(root + '/operations', {
        name: 'Интернет',
        kind: 'EXPENSE',
        amount: '600000',
        date: '2026-12-14',
        accountId: accountB.id,
      }),
      idResponse,
    );
    const beforeRows = (await state()).rows.length;
    const balance = async (accountId: string) =>
      (
        await json(
          await call(root + '/accounts/' + accountId + '/balance?date=2026-12-12'),
          accountBalanceResponseSchema,
        )
      ).balance;
    expect(await balance(accountA.id)).toBe('2000000');
    expect(await balance(accountB.id)).toBe('1200000');

    const previewBody = {
      operationId: expenseA.id,
      today: '2026-12-12',
      through: '2026-12-31',
    };
    const preview = await json(await call(root + '/gap-repair/preview', previewBody), gapRepairResultSchema);
    expect(preview.problem).toMatchObject({
      kind: 'ACCOUNT_SHORTFALL',
      operationId: expenseA.id,
      accountId: accountA.id,
      amount: '500000',
    });
    const transfer = preview.options.find((option) => option.type === 'TRANSFER')!;
    expect(transfer).toMatchObject({
      resolvesProblem: true,
      recommended: true,
      change: {
        type: 'TRANSFER',
        fromAccountId: accountB.id,
        toAccountId: accountA.id,
        amount: '500000',
        fee: '0',
        date: '2026-12-12',
      },
    });
    const aComparison = transfer.comparison.accountLows.find((item) => item.accountId === accountA.id)!;
    const bComparison = transfer.comparison.accountLows.find((item) => item.accountId === accountB.id)!;
    expect(aComparison).toMatchObject({ low: '0', baselineLow: '-500000' });
    expect(bComparison).toMatchObject({ low: '100000', baselineLow: '600000' });
    expect((await state()).rows).toHaveLength(beforeRows);
    expect((await state()).rows.some((row) => row.id === expenseB.id)).toBe(true);
    expect(await balance(accountA.id)).toBe('2000000');

    const invitation = await json(await call(root + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const viewerRegistration = await post('/api/auth/register', {
      email: `gap-viewer-${Date.now()}@example.test`,
      password: 'MintyFlow gap viewer password',
      invite: invitation.token,
    });
    const viewerCookie = viewerRegistration.headers.get('set-cookie')!.split(';')[0]!;
    expect((await api(viewerCookie, root + '/gap-repair/preview', previewBody)).status).toBe(403);
    expect(
      (
        await api(viewerCookie, root + '/gap-repair/apply', {
          ...previewBody,
          token: preview.token,
          optionId: transfer.id,
        })
      ).status,
    ).toBe(403);

    const applyBody = { ...previewBody, token: preview.token, optionId: transfer.id };
    const key = randomUUID();
    const appliedResponse = await postWithKey(cookie(), root + '/gap-repair/apply', applyBody, key);
    expect(appliedResponse.status).toBe(201);
    const applied = await json(appliedResponse, gapRepairApplyResponseSchema);
    expect(applied.applied).toBe(true);
    expect(applied.groupId).toEqual(expect.any(String));
    const replay = await postWithKey(cookie(), root + '/gap-repair/apply', applyBody, key);
    expect(replay.status).toBe(201);
    expect(await json(replay, gapRepairApplyResponseSchema)).toEqual(applied);
    expect((await call(root + '/gap-repair/apply', applyBody)).status).toBe(409);
    await withTestDatabase(async (pool) => {
      const legs = await pool.query<{ kind: string; accountId: string; amount: string; closed: boolean }>(
        'SELECT kind, "accountId", amount::text, closed FROM "Operation" WHERE "group" = $1 ORDER BY kind',
        [applied.groupId],
      );
      expect(legs.rows).toEqual([
        { kind: 'TRANSFER_IN', accountId: accountA.id, amount: '500000', closed: false },
        { kind: 'TRANSFER_OUT', accountId: accountB.id, amount: '500000', closed: false },
      ]);
      const payments = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Payment" p JOIN "Operation" o ON o.id = p."operationId" WHERE o."group" = $1',
        [applied.groupId],
      );
      expect(payments.rows[0]!.count).toBe('0');
      const audits = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "AuditEvent" WHERE "portfolioIds" = ARRAY[$1]::uuid[] AND action = $2',
        [p.id, 'calendar.gapRepair'],
      );
      expect(audits.rows[0]!.count).toBe('1');
    });
    expect(await balance(accountA.id)).toBe('2000000');
    expect(await balance(accountB.id)).toBe('1200000');
  });

  test('plan changes by another participant invalidate the preview token without partial writes', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Пересчёт ' + randomUUID().slice(0, 8) }), portfolioPresentSchema);
    const root = '/' + p.id;
    const debitType = p.types.find((type) => type.base === 'DEBIT')!.id;
    for (const [name, balance] of [
      ['А', '2000000'],
      ['Б', '1200000'],
    ] as const) {
      await call(root + '/accounts', {
        name,
        typeId: debitType,
        opening: '2026-12-01',
        balance,
        limit: '0',
      });
    }
    const state = async () =>
      (await json(await call('?today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === p.id,
      )!;
    const accountA = (await state()).accounts.find((account) => account.name === 'А')!;
    const accountB = (await state()).accounts.find((account) => account.name === 'Б')!;
    const expenseA = await json(
      await call(root + '/operations', {
        name: 'Платёж',
        kind: 'EXPENSE',
        amount: '2500000',
        date: '2026-12-13',
        accountId: accountA.id,
      }),
      idResponse,
    );
    await call(root + '/operations', {
      name: 'Мелкий',
      kind: 'EXPENSE',
      amount: '600000',
      date: '2026-12-14',
      accountId: accountB.id,
    });
    const body = { operationId: expenseA.id, today: '2026-12-12', through: '2026-12-31' };
    const preview = await json(await call(root + '/gap-repair/preview', body), gapRepairResultSchema);
    const option = preview.options.find((item) => item.type === 'TRANSFER')!;
    expect(option.resolvesProblem).toBe(true);

    const invitation = await json(await call(root + '/invitations', { role: 'MANAGER' }), invitationResponse);
    const managerRegistration = await post('/api/auth/register', {
      email: `gap-manager-${Date.now()}@example.test`,
      password: 'MintyFlow gap manager password',
      invite: invitation.token,
    });
    const managerCookie = managerRegistration.headers.get('set-cookie')!.split(';')[0]!;
    expect(
      (
        await api(managerCookie, root + '/operations', {
          name: 'Новый платёж',
          kind: 'EXPENSE',
          amount: '100000',
          date: '2026-12-15',
          accountId: accountB.id,
        })
      ).ok,
    ).toBe(true);

    expect(
      (
        await call(root + '/gap-repair/apply', {
          ...body,
          token: preview.token,
          optionId: option.id,
        })
      ).status,
    ).toBe(409);
    const rowsAfterConflict = (await state()).rows;
    expect(rowsAfterConflict.some((row) => row.group)).toBe(false);
    expect(rowsAfterConflict).toHaveLength(3);
    const fresh = await json(await call(root + '/gap-repair/preview', body), gapRepairResultSchema);
    expect(fresh.token).not.toBe(preview.token);
    const freshOption = fresh.options.find((item) => item.type === 'TRANSFER' && item.resolvesProblem)!;
    expect(
      (
        await call(root + '/gap-repair/apply', {
          ...body,
          token: fresh.token,
          optionId: freshOption.id,
        })
      ).ok,
    ).toBe(true);
    const finalState = await state();
    expect(finalState.rows.filter((row) => row.group)).toHaveLength(1);
    await withTestDatabase(async (pool) => {
      const legs = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "portfolioId" = $1 AND "group" IS NOT NULL',
        [p.id],
      );
      expect(legs.rows[0]!.count).toBe('2');
    });
  });

  test('portfolio deficit transfer is not offered as a solution and missing options are explained', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Дефицит ' + randomUUID().slice(0, 8) }), portfolioPresentSchema);
    const root = '/' + p.id;
    const debitType = p.types.find((type) => type.base === 'DEBIT')!.id;
    for (const [name, balance] of [
      ['А', '2000000'],
      ['Б', '1000000'],
    ] as const) {
      await call(root + '/accounts', {
        name,
        typeId: debitType,
        opening: '2026-12-01',
        balance,
        limit: '0',
      });
    }
    const state = async () =>
      (await json(await call('?today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === p.id,
      )!;
    const accountA = (await state()).accounts.find((account) => account.name === 'А')!;
    const expense = await json(
      await call(root + '/operations', {
        name: 'Большой платёж',
        kind: 'EXPENSE',
        amount: '4000000',
        date: '2026-12-13',
        accountId: accountA.id,
      }),
      idResponse,
    );
    const preview = await json(
      await call(root + '/gap-repair/preview', {
        operationId: expense.id,
        today: '2026-12-12',
        through: '2026-12-31',
      }),
      gapRepairResultSchema,
    );
    expect(preview.problem).toMatchObject({ kind: 'PORTFOLIO_GAP', amount: '1000000' });
    const transfer = preview.options.find((option) => option.type === 'TRANSFER');
    expect(transfer).toBeDefined();
    expect(transfer).toMatchObject({ resolvesProblem: false, recommended: false });
    expect(transfer!.reasons).toContain('PORTFOLIO_DEFICIT');
    expect(preview.options.some((option) => option.recommended && option.type === 'TRANSFER')).toBe(false);
    expect(preview.options.some((option) => option.resolvesProblem)).toBe(false);
    expect(preview.explanation).toBe('PORTFOLIO_DEFICIT');
  });

  test('flexible expense move and reduce are previewed, applied without actual payments, and keep balances', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Гибкий ' + randomUUID().slice(0, 8) }), portfolioPresentSchema);
    const root = '/' + p.id;
    const debitType = p.types.find((type) => type.base === 'DEBIT')!.id;
    await call(root + '/accounts', {
      name: 'А',
      typeId: debitType,
      opening: '2026-12-01',
      balance: '1000000',
      limit: '0',
    });
    const state = async () =>
      (await json(await call('?today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === p.id,
      )!;
    const accountA = (await state()).accounts[0]!;
    const expense = await json(
      await call(root + '/operations', {
        name: 'Покупка',
        kind: 'EXPENSE',
        amount: '2000000',
        date: '2026-12-13',
        accountId: accountA.id,
      }),
      idResponse,
    );
    await call(root + '/operations', {
      name: 'Зарплата',
      kind: 'INCOME',
      amount: '2000000',
      date: '2026-12-20',
      accountId: accountA.id,
    });
    const body = { operationId: expense.id, today: '2026-12-12', through: '2026-12-31' };
    const preview = await json(await call(root + '/gap-repair/preview', body), gapRepairResultSchema);
    expect(preview.problem?.kind).toBe('PORTFOLIO_GAP');
    const move = preview.options.find(
      (option) => option.type === 'MOVE' && option.change.type === 'MOVE' && option.change.scope === 'SINGLE',
    )!;
    expect(move.resolvesProblem).toBe(true);
    expect(move.change.type === 'MOVE' && move.change.operationId).toBe(expense.id);
    const result = await call(root + '/gap-repair/apply', {
      ...body,
      token: preview.token,
      optionId: move.id,
    });
    expect(result.status).toBe(201);
    const applied = await json(result, gapRepairApplyResponseSchema);
    expect(applied.groupId).toBeNull();
    const after = await state();
    const moved = after.rows.find((row) => row.id === expense.id)!;
    expect(moved.date).toBe(move.change.type === 'MOVE' ? move.change.to : '');
    expect(moved.amount).toBe('2000000');
    expect(moved.actual).toBe(false);
    expect(moved.paid).toBe('0');
    const balance = await json(
      await call(root + '/accounts/' + accountA.id + '/balance?date=2026-12-12'),
      accountBalanceResponseSchema,
    );
    expect(balance.balance).toBe('1000000');

    const second = await json(
      await call('', { name: 'Гибкое уменьшение ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    const secondRoot = '/' + second.id;
    const secondDebit = second.types.find((type) => type.base === 'DEBIT')!.id;
    await call(secondRoot + '/accounts', {
      name: 'А',
      typeId: secondDebit,
      opening: '2026-12-01',
      balance: '1000000',
      limit: '0',
    });
    const secondState = async () =>
      (await json(await call('?today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === second.id,
      )!;
    const secondAccount = (await secondState()).accounts[0]!;
    const secondExpense = await json(
      await call(secondRoot + '/operations', {
        name: 'Покупка',
        kind: 'EXPENSE',
        amount: '2000000',
        date: '2026-12-13',
        accountId: secondAccount.id,
      }),
      idResponse,
    );
    const secondBody = { operationId: secondExpense.id, today: '2026-12-12', through: '2026-12-31' };
    const reducePreview = await json(
      await call(secondRoot + '/gap-repair/preview', secondBody),
      gapRepairResultSchema,
    );
    const reduce = reducePreview.options.find((option) => option.type === 'REDUCE')!;
    expect(reduce.resolvesProblem).toBe(true);
    expect(reduce.change.type === 'REDUCE' && reduce.change.amount).toBe('1000000');
    expect(
      (
        await call(secondRoot + '/gap-repair/apply', {
          ...secondBody,
          token: reducePreview.token,
          optionId: reduce.id,
        })
      ).ok,
    ).toBe(true);
    const reduced = (await secondState()).rows.find((row) => row.id === secondExpense.id)!;
    expect(reduced.amount).toBe('1000000');
    expect(reduced.actual).toBe(false);
    expect(reduced.paid).toBe('0');
    expect(
      (
        await json(
          await call(secondRoot + '/accounts/' + secondAccount.id + '/balance?date=2026-12-13'),
          accountBalanceResponseSchema,
        )
      ).balance,
    ).toBe('1000000');
  });

  test('December linked repayment move keeps the 50 000 ruble gap visible', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Декабрь ' + randomUUID().slice(0, 8) }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const [name, balance] of [
      ['Зарплатный', '30000000'],
      ['Кредитка 1', '-26000000'],
      ['Кредитка 2', '-20000000'],
    ] as const) {
      const typeId = p.types.find((type) => type.base === (balance.startsWith('-') ? 'CREDIT' : 'DEBIT'))!.id;
      expect(
        (
          await call(root + '/accounts', {
            name,
            typeId,
            balance,
            opening: '2026-12-01',
            limit: balance.startsWith('-') ? '30000000' : '0',
          })
        ).ok,
      ).toBe(true);
    }
    const workspace = await json(await call('?today=2026-12-12'), workspaceDataSchema);
    const portfolio = workspace.portfolios.find((item) => item.id === p.id)!;
    const [, one, two] = ['Зарплатный', 'Кредитка 1', 'Кредитка 2'].map(
      (name) => portfolio.accounts.find((account) => account.name === name)!.id,
    );
    const cash = portfolio.accounts.find((account) => account.name === 'Зарплатный')!.id;
    for (const [name, kind, amount] of [
      ['Зарплата', 'INCOME', '16000000'],
      ['Еда на декабрь', 'EXPENSE', '5000000'],
    ] as const) {
      await call(root + '/operations', {
        name,
        kind,
        amount,
        date: '2026-12-10',
        accountId: cash,
        done: true,
      });
    }
    for (const [card, amount, due, value, offset] of [
      [one, '26000000', '2026-12-11', '20000000', 7],
      [two, '20000000', '2026-12-13', '10000000', 0],
    ] as const) {
      const policy = {
        source: cash,
        manual: [{ due, amount }],
        start: '2026-12-01',
        cap: '30000000',
        revision: 0,
      };
      const path = root + '/credit/' + card;
      const first = await call(path, policy);
      expect(first.status).toBe(201);
      const { links } = (await first.json()) as { links: { group: string }[] };
      const second = await call(path, {
        ...policy,
        revision: 1,
        draws: [{ group: links[0]!.group, destination: cash, offset, value, kind: 'FIXED' }],
      });
      expect(second.status).toBe(201);
      if (card === one) {
        expect((await call('/transfers/' + links[0]!.group + '/confirm', { date: due, amount })).status).toBe(204);
      }
    }
    const state = await json(await call('?today=2026-12-12'), workspaceDataSchema);
    const rows = state.portfolios.find((item) => item.id === p.id)!.rows;
    const repayment = rows.find(
      (row) => row.date === '2026-12-13' && row.kind === 'TRANSFER_OUT' && row.accountId === cash && !row.actual,
    )!;
    expect(repayment).toBeDefined();
    const preview = await json(
      await call(root + '/gap-repair/preview', {
        operationId: repayment.id,
        today: '2026-12-12',
        through: '2026-12-31',
      }),
      gapRepairResultSchema,
    );
    expect(preview.problem).toMatchObject({ kind: 'PORTFOLIO_GAP', amount: '5000000' });
    expect(preview.baseline).toMatchObject({
      freeLow: '-5000000',
      remainingGap: '5000000',
      recoveryDate: '2026-12-13',
    });
    const move = preview.options.find(
      (option) => option.type === 'MOVE' && option.change.type === 'MOVE' && option.change.scope === 'GROUP',
    )!;
    expect(move).toBeDefined();
    expect(move).toMatchObject({
      resolvesProblem: false,
      recommended: false,
      change: { type: 'MOVE', from: '2026-12-13', to: '2026-12-14', scope: 'GROUP' },
      comparison: {
        freeLow: '-5000000',
        remainingGap: '5000000',
        baselineRecoveryDate: '2026-12-13',
        recoveryDate: '2026-12-14',
      },
    });
    expect(move.reasons).toContain('DEFICIT_PRESERVED');
    expect(preview.options.some((option) => option.resolvesProblem)).toBe(false);
    expect(preview.explanation).toBeTruthy();
    expect(
      (
        await call(root + '/gap-repair/apply', {
          operationId: repayment.id,
          today: '2026-12-12',
          through: '2026-12-31',
          token: preview.token,
          optionId: move.id,
        })
      ).status,
    ).toBe(409);
  });
}
