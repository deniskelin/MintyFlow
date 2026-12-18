import { expect, test } from 'vitest';
import { api } from './portfolios';

export function envelopeTests(cookie: () => string) {
  test('budget envelopes reserve free money, consume spending and return leftovers', async () => {
    const call = (path = '', data?: object) => api(cookie(), path, data);
    const portfolio = await (await call('', { name: 'Конверты' })).json();
    const root = '/' + portfolio.id;
    const typeId = portfolio.types.find((type: { base: string }) => type.base === 'DEBIT').id;
    const food = portfolio.categories.find((category: { name: string }) => category.name === 'Продукты')
      .id as string;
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
    const state = await (await call('?date=2026-12-12&today=2026-12-12')).json();
    const accountId = state.portfolios.find((p: { id: string }) => p.id === portfolio.id).accounts[0].id;
    const envelopes = root + '/envelopes';
    const saved = await call(envelopes, { categoryId: food, month: '2026-12', amount: '300000' });
    expect(saved.status).toBe(201);
    const envelope = await saved.json();
    expect(envelope).toMatchObject({
      portfolioId: portfolio.id,
      categoryId: food,
      month: '2026-12',
      amount: '300000',
    });
    const updated = await (await call(envelopes, { categoryId: food, month: '2026-12', amount: '400000' })).json();
    expect(updated.id).toBe(envelope.id);
    expect(updated.amount).toBe('400000');
    const restored = await (await call(envelopes, { categoryId: food, month: '2026-12', amount: '300000' })).json();
    expect(restored).toMatchObject({ id: envelope.id, amount: '300000' });
    expect((await call(envelopes, { categoryId: food, month: '2026-13', amount: '300000' })).status).toBe(400);
    expect((await call(envelopes, { categoryId: food, month: '2026-12', amount: '0' })).status).toBe(400);
    const other = await (await call('', { name: 'Другой' })).json();
    const foreign = other.categories[0].id;
    expect((await call(envelopes, { categoryId: foreign, month: '2026-12', amount: '300000' })).status).toBe(404);

    const current = async (date = '2026-12-12', today = '2026-12-12') => {
      const data = await (await call('?date=' + date + '&today=' + today)).json();
      return data.portfolios.find((p: { id: string }) => p.id === portfolio.id);
    };
    const now = await current();
    expect(now.envelopes).toEqual([restored]);
    expect(now.totals.free).toBe('700000');

    // Плановый расход внутри конверта не уменьшает свободные деньги повторно.
    const foodExpense = await (
      await call(root + '/operations', {
        name: 'Еда',
        kind: 'EXPENSE',
        amount: '50000',
        date: '2026-12-15',
        accountId,
        categoryId: food,
      })
    ).json();
    expect((await current()).totals.free).toBe('700000');
    const forecast = await (
      await call('/forecast?portfolio=' + portfolio.id + '&start=2026-12-01&today=2026-12-12&months=2&metric=free')
    ).json();
    expect(forecast[0].close).toBe('700000');
    expect(forecast[14].close).toBe('700000');
    expect(forecast[30].close).toBe('700000');
    // После конца декабря остаток конверта возвращается в свободные деньги.
    expect(forecast[31].close).toBe('950000');
    const spending = await (await call(root + '/spending?today=2026-12-12&through=2026-12-31')).json();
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
    expect(afterSpend.totals.free).toBe('700000');
    expect(afterSpend.accounts.find((a: { id: string }) => a.id === accountId).balance).toBe('950000');

    // Перерасход сверх конверта уменьшает свободные деньги.
    expect((await call(envelopes, { categoryId: food, month: '2026-12', amount: '100000' })).ok).toBe(true);
    expect((await current('2026-12-20', '2026-12-12')).totals.free).toBe('900000');

    // Удаление конверта возвращает резерв.
    expect((await call(envelopes + '/' + updated.id + '/remove', {})).status).toBe(204);
    expect((await current('2026-12-20', '2026-12-12')).totals.free).toBe('950000');
    expect((await current('2026-12-20', '2026-12-12')).envelopes).toEqual([]);
    expect((await call(envelopes + '/' + updated.id + '/remove', {})).status).toBe(404);

    // Наблюдатель видит конверт в составе портфеля, но не может его менять.
    const invite = await (await call('/' + portfolio.id + '/invitations', { role: 'VIEWER' })).json();
    const registered = await fetch('http://web:8080/api/auth/register', {
      method: 'POST',
      headers: { origin: 'http://web:8080', 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `envelope-viewer-${Date.now()}@example.test`,
        password: 'MintyFlow envelope viewer password',
        invite: invite.token,
      }),
    });
    expect(registered.status).toBe(201);
    const viewerCookie = registered.headers.get('set-cookie')!.split(';')[0]!;
    const viewerCall = (path = '', data?: object) => api(viewerCookie, path, data);
    expect((await viewerCall(envelopes, { categoryId: food, month: '2026-12', amount: '300000' })).status).toBe(
      403,
    );
    expect((await viewerCall(root + '/envelopes/' + envelope.id + '/remove', {})).status).toBe(403);
  });
}
