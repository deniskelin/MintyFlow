import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  purchaseCheckResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { withTestDatabase } from './database';
import { api, json, origin, post as postJson } from './http';

function postWithKey(cookie: string, path: string, body: object, key?: string) {
  return fetch(origin + '/api/portfolios' + path, {
    method: 'POST',
    headers: {
      cookie,
      origin,
      'content-type': 'application/json',
      ...(key ? { 'idempotency-key': key } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function accountIdOf(cookie: () => string, portfolioId: string, name: string) {
  const data = await json(await api(cookie(), '?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
  const portfolio = data.portfolios.find((item) => item.id === portfolioId)!;
  return portfolio.accounts.find((account) => account.name === name)!.id;
}

export function purchaseTests(cookie: () => string) {
  test('purchase check finds the day after salary, previews without changes and saves one planned operation in queue position', async () => {
    const created = await json(
      await api(cookie(), '', { name: 'Покупка ' + randomUUID().slice(0, 8), minimum: '500000' }),
      portfolioPresentSchema,
    );
    const root = '/' + created.id;
    const debitType = created.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await api(cookie(), root + '/accounts', {
          name: 'Зарплатный',
          typeId: debitType,
          opening: '2026-12-01',
          balance: '4000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const accountId = await accountIdOf(cookie, created.id, 'Зарплатный');
    const rent = await json(
      await api(cookie(), root + '/operations', {
        name: 'Аренда',
        kind: 'EXPENSE',
        amount: '2500000',
        date: '2026-12-12',
        accountId,
      }),
      idResponse,
    );
    const salary = await json(
      await api(cookie(), root + '/operations', {
        name: 'Зарплата',
        kind: 'INCOME',
        amount: '5000000',
        date: '2026-12-15',
        accountId,
      }),
      idResponse,
    );
    const checkBody = {
      today: '2026-12-12',
      through: '2026-12-31',
      price: '3000000',
      accountId,
      categoryId: null,
    };
    const workspaceBefore = await api(cookie(), '?date=2026-12-12&today=2026-12-12');
    const workspaceBeforeText = await workspaceBefore.text();
    const forecastBefore = await api(
      cookie(),
      '/forecast?portfolio=' + created.id + '&start=2026-12-01&today=2026-12-12&months=1',
    );
    const forecastBeforeText = await forecastBefore.text();
    const auditCountBefore = await withTestDatabase(async (pool) => {
      const result = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "AuditEvent" WHERE "portfolioIds" = ARRAY[$1]::uuid[]',
        [created.id],
      );
      return result.rows[0]!.count;
    });
    const preview = await json(
      await postWithKey(cookie(), root + '/purchase-check', checkBody),
      purchaseCheckResponseSchema,
    );
    expect(preview.status).toBe('OK');
    expect(preview.complete).toBe(true);
    expect(preview.nearest).toMatchObject({
      date: '2026-12-15',
      slot: 1,
      available: true,
      afterOperationId: salary.id,
      beforeOperationId: null,
      balanceAfter: '3500000',
      low: '3500000',
    });
    expect(preview.nearest!.condition).toEqual({ operationId: salary.id, kind: 'INCOME', date: '2026-12-15' });
    expect(preview.earlier).toMatchObject({
      date: '2026-12-14',
      available: false,
    });
    expect(preview.earlier!.blockers[0]).toMatchObject({ kind: 'PORTFOLIO_GAP', purchase: true });
    expect(preview.earlier!.limiting).toMatchObject({ operationId: rent.id });
    expect(preview.token).toMatch(/^[a-f0-9]{64}$/);
    expect((await api(cookie(), '?date=2026-12-12&today=2026-12-12')).status).toBe(200);
    expect(await (await api(cookie(), '?date=2026-12-12&today=2026-12-12')).text()).toBe(workspaceBeforeText);
    expect(
      await (
        await api(cookie(), '/forecast?portfolio=' + created.id + '&start=2026-12-01&today=2026-12-12&months=1')
      ).text(),
    ).toBe(forecastBeforeText);
    expect(
      await withTestDatabase(async (pool) => {
        const result = await pool.query<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM "AuditEvent" WHERE "portfolioIds" = ARRAY[$1]::uuid[]',
          [created.id],
        );
        return result.rows[0]!.count;
      }),
    ).toBe(auditCountBefore);

    const saveBody = {
      ...checkBody,
      date: '2026-12-15',
      slot: 1,
      token: preview.token,
      name: 'Телевизор',
      comment: '',
      tags: [],
    };
    const key = randomUUID();
    const saved = await json(await postWithKey(cookie(), root + '/purchase-plan', saveBody, key), idResponse);
    const replayed = await json(await postWithKey(cookie(), root + '/purchase-plan', saveBody, key), idResponse);
    expect(replayed).toEqual(saved);
    expect((await postWithKey(cookie(), root + '/purchase-plan', saveBody, randomUUID())).status).toBe(409);
    expect((await postWithKey(cookie(), root + '/purchase-plan', saveBody)).status).toBe(409);
    await withTestDatabase(async (pool) => {
      const operations = await pool.query<{
        id: string;
        closed: boolean;
        due: string;
        accountId: string;
        position: string;
      }>(
        `SELECT id, closed, due, "accountId", position::text AS position
         FROM "Operation" WHERE "portfolioId" = $1::uuid AND amount = 3000000`,
        [created.id],
      );
      expect(operations.rows).toHaveLength(1);
      expect(operations.rows[0]).toMatchObject({
        id: saved.id,
        closed: false,
        due: '2026-12-15',
        accountId,
      });
      const salaryRow = await pool.query<{ position: string }>(
        'SELECT position::text AS position FROM "Operation" WHERE id = $1::uuid',
        [salary.id],
      );
      expect(BigInt(operations.rows[0]!.position)).toBeGreaterThan(BigInt(salaryRow.rows[0]!.position));
      const audit = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM "AuditEvent"
         WHERE "portfolioIds" = ARRAY[$1]::uuid[] AND action = 'operation.create' AND "entityId" = $2`,
        [created.id, saved.id],
      );
      expect(audit.rows[0]!.count).toBe('1');
    });
    const workspaceAfter = await json(
      await api(cookie(), '?date=2026-12-15&today=2026-12-12'),
      workspaceDataSchema,
    );
    const portfolioAfter = workspaceAfter.portfolios.find((item) => item.id === created.id)!;
    const dayRows = portfolioAfter.rows.filter(
      (row) => row.date === '2026-12-15' && (row.id === salary.id || row.id === saved.id),
    );
    expect(dayRows.map((row) => row.id)).toEqual([salary.id, saved.id]);
    expect(dayRows[1]).toMatchObject({ kind: 'EXPENSE', actual: false, included: true, amount: '3000000' });
  });

  test('viewer can preview but cannot save and envelope purchases do not double reduce free money', async () => {
    const created = await json(
      await api(cookie(), '', { name: 'Проверка прав ' + randomUUID().slice(0, 8), minimum: '700000' }),
      portfolioPresentSchema,
    );
    const root = '/' + created.id;
    const debitType = created.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await api(cookie(), root + '/accounts', {
          name: 'Дебет',
          typeId: debitType,
          opening: '2026-12-01',
          balance: '1000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const accountId = await accountIdOf(cookie, created.id, 'Дебет');
    const food = created.categories.find((category) => category.name === 'Продукты')!.id;
    expect(
      (
        await api(cookie(), root + '/envelopes', {
          categoryId: food,
          month: '2026-12',
          amount: '300000',
        })
      ).ok,
    ).toBe(true);
    const checkBody = {
      today: '2026-12-01',
      through: '2026-12-31',
      price: '50000',
      accountId,
      categoryId: food,
    };
    const preview = await json(
      await postWithKey(cookie(), root + '/purchase-check', checkBody),
      purchaseCheckResponseSchema,
    );
    expect(preview.status).toBe('OK');
    expect(preview.nearest).toMatchObject({
      date: '2026-12-01',
      balanceAfter: '950000',
      low: '700000',
    });
    const invite = await json(await api(cookie(), root + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const registered = await postJson('/api/auth/register', {
      email: `purchase-viewer-${randomUUID().slice(0, 8)}@example.test`,
      password: 'MintyFlow purchase viewer password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewerPreview = await json(
      await postWithKey(viewerCookie, root + '/purchase-check', checkBody),
      purchaseCheckResponseSchema,
    );
    expect(viewerPreview.status).toBe('OK');
    const saveBody = {
      ...checkBody,
      date: viewerPreview.nearest!.date,
      slot: viewerPreview.nearest!.slot,
      token: viewerPreview.token,
      name: 'Покупка',
    };
    expect((await postWithKey(viewerCookie, root + '/purchase-plan', saveBody, randomUUID())).status).toBe(403);
    await withTestDatabase(async (pool) => {
      const result = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "portfolioId" = $1::uuid AND amount = 50000',
        [created.id],
      );
      expect(result.rows[0]!.count).toBe('0');
    });

    const creditType = created.types.find((type) => type.base === 'CREDIT')!.id;
    expect(
      (
        await api(cookie(), root + '/accounts', {
          name: 'Кредитка',
          typeId: creditType,
          opening: '2026-12-01',
          balance: '0',
          limit: '100000',
          free: true,
          creditMode: 'LIMIT',
        })
      ).ok,
    ).toBe(true);
    const creditId = await accountIdOf(cookie, created.id, 'Кредитка');
    const creditPreview = await json(
      await postWithKey(cookie(), root + '/purchase-check', {
        ...checkBody,
        accountId: creditId,
        categoryId: null,
      }),
      purchaseCheckResponseSchema,
    );
    expect(creditPreview).toMatchObject({ status: 'INVALID', reason: 'ACCOUNT_CREDIT', nearest: null });
    expect(
      (
        await postWithKey(cookie(), root + '/purchase-plan', {
          ...checkBody,
          accountId: creditId,
          categoryId: null,
          date: '2026-12-01',
          slot: 0,
          token: creditPreview.token,
        })
      ).status,
    ).toBe(400);
  });

  test('incomplete plan is listed and stale token conflicts without partial write', async () => {
    const created = await json(
      await api(cookie(), '', { name: 'Неполные данные ' + randomUUID().slice(0, 8), minimum: '0' }),
      portfolioPresentSchema,
    );
    const root = '/' + created.id;
    const debitType = created.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await api(cookie(), root + '/accounts', {
          name: 'Дебет',
          typeId: debitType,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const accountId = await accountIdOf(cookie, created.id, 'Дебет');
    const missing = await json(
      await api(cookie(), root + '/operations', {
        name: 'Без счёта',
        kind: 'EXPENSE',
        amount: '1000',
        date: '2026-12-20',
      }),
      idResponse,
    );
    const checkBody = {
      today: '2026-12-12',
      through: '2026-12-31',
      price: '10000',
      accountId,
      categoryId: null,
    };
    const incomplete = await json(
      await postWithKey(cookie(), root + '/purchase-check', checkBody),
      purchaseCheckResponseSchema,
    );
    expect(incomplete).toMatchObject({ status: 'INCOMPLETE', complete: false, nearest: null });
    expect(incomplete.issues).toEqual([{ operationId: missing.id, reason: 'MISSING_ACCOUNT' }]);
    expect(
      (
        await postWithKey(cookie(), root + '/purchase-plan', {
          ...checkBody,
          date: '2026-12-12',
          slot: 0,
          token: incomplete.token,
        })
      ).status,
    ).toBe(409);
    expect(
      await withTestDatabase(async (pool) => {
        const result = await pool.query<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "portfolioId" = $1::uuid AND amount = 1000000',
          [created.id],
        );
        return result.rows[0]!.count;
      }),
    ).toBe('0');

    const freshCreated = await json(
      await api(cookie(), '', { name: 'Конфликт плана ' + randomUUID().slice(0, 8), minimum: '0' }),
      portfolioPresentSchema,
    );
    const freshRoot = '/' + freshCreated.id;
    const freshDebitType = freshCreated.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await api(cookie(), freshRoot + '/accounts', {
          name: 'Дебет',
          typeId: freshDebitType,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const freshAccountId = await accountIdOf(cookie, freshCreated.id, 'Дебет');
    const freshBody = {
      today: '2026-12-12',
      through: '2026-12-31',
      price: '10000',
      accountId: freshAccountId,
      categoryId: null,
    };
    const preview = await json(
      await postWithKey(cookie(), freshRoot + '/purchase-check', freshBody),
      purchaseCheckResponseSchema,
    );
    expect(preview.status).toBe('OK');
    expect(
      (
        await api(cookie(), freshRoot + '/operations', {
          name: 'Новый платёж',
          kind: 'EXPENSE',
          amount: '5000',
          date: '2026-12-20',
          accountId: freshAccountId,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await postWithKey(
          cookie(),
          freshRoot + '/purchase-plan',
          {
            ...freshBody,
            date: preview.nearest!.date,
            slot: preview.nearest!.slot,
            token: preview.token,
          },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
    expect(
      await withTestDatabase(async (pool) => {
        const result = await pool.query<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM "Operation" WHERE "portfolioId" = $1::uuid AND amount = 1000000',
          [freshCreated.id],
        );
        return result.rows[0]!.count;
      }),
    ).toBe('0');
  });
}
