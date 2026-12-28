import { expenseInsights } from '@mintyflow/core';
import {
  detailedProjectionDayListSchema,
  envelopeSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  portfolioSpendingResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, post } from './http';

export function envelopeTests(cookie: () => string) {
  test('budget envelopes reserve free money, consume spending and return leftovers', async () => {
    const call = (path = '', data?: object) => api(cookie(), path, data);
    const portfolio = await json(await call('', { name: 'Конверты' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const typeId = portfolio.types.find((type) => type.base === 'DEBIT')!.id;
    const food = portfolio.categories.find((category) => category.name === 'Продукты')!.id;
    expect(
      (
        await call(root + '/accounts', {
          name: 'Дебет',
          typeId,
          opening: '2026-12-01',
          balance: '1000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const state = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const accountId = state.portfolios.find((p) => p.id === portfolio.id)!.accounts[0]!.id;
    const envelopes = root + '/envelopes';
    const saved = await call(envelopes, { categoryId: food, month: '2026-12', amount: '300000' });
    expect(saved.status).toBe(201);
    const envelope = await json(saved, envelopeSchema);
    expect(envelope).toMatchObject({
      portfolioId: portfolio.id,
      categoryId: food,
      month: '2026-12',
      amount: '300000',
    });
    const updated = await json(
      await call(envelopes, { categoryId: food, month: '2026-12', amount: '400000' }),
      envelopeSchema,
    );
    expect(updated.id).toBe(envelope.id);
    expect(updated.amount).toBe('400000');
    const restored = await json(
      await call(envelopes, { categoryId: food, month: '2026-12', amount: '300000' }),
      envelopeSchema,
    );
    expect(restored).toMatchObject({ id: envelope.id, amount: '300000' });
    expect((await call(envelopes, { categoryId: food, month: '2026-13', amount: '300000' })).status).toBe(400);
    expect((await call(envelopes, { categoryId: food, month: '2026-12', amount: '0' })).status).toBe(400);
    const other = await json(await call('', { name: 'Другой' }), portfolioPresentSchema);
    const foreign = other.categories[0]!.id;
    expect((await call(envelopes, { categoryId: foreign, month: '2026-12', amount: '300000' })).status).toBe(404);

    const current = async (date = '2026-12-12', today = '2026-12-12') => {
      const data = await json(await call('?date=' + date + '&today=' + today), workspaceDataSchema);
      return data.portfolios.find((p) => p.id === portfolio.id)!;
    };
    const now = await current();
    expect(now.envelopes).toEqual([restored]);
    expect(now.totals.free).toBe('700000');

    // Плановый расход внутри конверта не уменьшает свободные деньги повторно.
    const foodExpense = await json(
      await call(root + '/operations', {
        name: 'Еда',
        kind: 'EXPENSE',
        amount: '50000',
        date: '2026-12-15',
        accountId,
        categoryId: food,
      }),
      idResponse,
    );
    expect((await current()).totals.free).toBe('700000');
    const forecast = await json(
      await call('/forecast?portfolio=' + portfolio.id + '&start=2026-12-01&today=2026-12-12&months=2&metric=free'),
      detailedProjectionDayListSchema,
    );
    expect(forecast[0]!.close).toBe('700000');
    expect(forecast[14]!.close).toBe('700000');
    expect(forecast[30]!.close).toBe('700000');
    // После конца декабря остаток конверта возвращается в свободные деньги.
    expect(forecast[31]!.close).toBe('950000');
    const spending = await json(
      await call(root + '/spending?today=2026-12-12&through=2026-12-31'),
      portfolioSpendingResponseSchema,
    );
    expect(spending).toMatchObject({ own: '700000', low: '700000', lowDate: '2026-12-12' });

    // Подтверждение расхода уменьшает счёт и резерв на одну сумму.
    expect(
      (
        await call(root + '/operations/' + foodExpense.id + '/confirm', {
          accountId,
          date: '2026-12-15',
          amount: '50000',
          remainder: 'FINISH',
        })
      ).ok,
    ).toBe(true);
    const afterSpend = await current('2026-12-20', '2026-12-12');
    const insights = expenseInsights(
      afterSpend.rows,
      afterSpend.envelopes,
      { from: '2026-12-01', to: '2026-12-31' },
      '2026-12-20',
    );
    expect(insights.changes).toEqual([
      { categoryId: food, current: 50000n, previous: 0n, average: 0n, difference: 50000n },
    ]);
    expect(insights.pace).toEqual([
      { categoryId: food, budget: 300000n, spent: 50000n, forecast: 77500n, exhaustion: null },
    ]);
    expect(afterSpend.totals.free).toBe('700000');
    expect(afterSpend.accounts.find((a) => a.id === accountId)!.balance).toBe('950000');

    // Перерасход сверх конверта уменьшает свободные деньги.
    expect((await call(envelopes, { categoryId: food, month: '2026-12', amount: '100000' })).ok).toBe(true);
    expect((await current('2026-12-20', '2026-12-12')).totals.free).toBe('900000');

    // Удаление конверта возвращает резерв.
    expect((await call(envelopes + '/' + updated.id + '/remove', {})).status).toBe(204);
    expect((await current('2026-12-20', '2026-12-12')).totals.free).toBe('950000');
    expect((await current('2026-12-20', '2026-12-12')).envelopes).toEqual([]);
    expect((await call(envelopes + '/' + updated.id + '/remove', {})).status).toBe(404);

    // Наблюдатель видит конверт в составе портфеля, но не может его менять.
    const invite = await json(
      await call('/' + portfolio.id + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const registered = await post('/api/auth/register', {
      email: `envelope-viewer-${Date.now()}@example.test`,
      password: 'MintyFlow envelope viewer password',
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewerCall = (path = '', data?: object) => api(viewerCookie, path, data);
    expect((await viewerCall(envelopes, { categoryId: food, month: '2026-12', amount: '300000' })).status).toBe(
      403,
    );
    expect(
      (await viewerCall(envelopes, { categoryId: food, month: '2026-12', amount: '1000', rollover: 'CARRY' }))
        .status,
    ).toBe(403);
    expect(
      (await call(envelopes, { categoryId: food, month: '2026-12', amount: '1000', rollover: 'CAP' })).status,
    ).toBe(400);
    for (const template of [true, false]) {
      const batch = { month: '2027-01', template, entries: [{ categoryId: food, amount: '1000' }] };
      expect((await viewerCall(envelopes + '/batch', batch)).status).toBe(403);
      expect(
        (
          await call(envelopes + '/batch', {
            ...batch,
            entries: [...batch.entries, { categoryId: foreign, amount: '100' }],
          })
        ).status,
      ).toBe(404);
      expect((await call(envelopes + '/batch', batch)).status).toBe(204);
    }
    expect((await current('2027-01-01', '2026-12-12')).envelopeTemplate).toEqual([
      { categoryId: food, amount: '1000' },
    ]);
    const fund = { categoryId: food, month: '2027-02', deadline: '2027-04', amount: '30000' };
    expect((await viewerCall(envelopes, fund)).status).toBe(403);
    expect((await call(envelopes, { ...fund, deadline: '2027-01' })).status).toBe(400);
    expect((await call(envelopes, { ...fund, deadline: '2030-02' })).status).toBe(400);
    expect((await call(envelopes, fund)).status).toBe(201);
    const viewed = await json(await viewerCall('?date=2027-02-01&today=2026-12-12'), workspaceDataSchema);
    expect(viewed.portfolios.find((row) => row.id === portfolio.id)?.envelopes).toContainEqual(
      expect.objectContaining(fund),
    );
    expect((await call(envelopes, { categoryId: food, month: '2027-03', amount: '100' })).status).toBe(409);
    expect(
      (
        await call(envelopes + '/batch', {
          month: '2027-03',
          template: false,
          entries: [{ categoryId: food, amount: '100' }],
        })
      ).status,
    ).toBe(409);
    const feb = await current('2027-02-01', '2026-12-12');
    const mar = await current('2027-03-01', '2026-12-12');
    expect(BigInt(feb.totals.free) - BigInt(mar.totals.free)).toBe(10000n);
    expect((await viewerCall(root + '/envelopes/' + envelope.id + '/remove', {})).status).toBe(403);
  });
}
