import {
  analyticsReportSchema,
  groupResponse,
  idResponse,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function partialTests(cookie: () => string) {
  test('partial payments, remainder rescheduling, linked refunds and cancellation conserve actual money', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Платежи' }), portfolioPresentSchema);
    const path = '/' + id;
    const date = '2026-12-11';
    const state = async () =>
      (await json(await call('?date=2026-12-31&today=2026-12-12'), workspaceDataSchema)).portfolios.find(
        (item) => item.id === id,
      )!;
    for (const name of ['a', 'b', 'c']) {
      const typeId = types.find((t) => t.base === (name === 'c' ? 'CREDIT' : 'CASH'))!.id;
      await call(path + '/accounts', {
        name,
        typeId,
        balance: name === 'c' ? '-26000000' : '30000000',
        opening: date,
      });
    }
    const [a, b, c] = (await state()).accounts.sort((x, y) => x.name.localeCompare(y.name));
    const plan = { name: 'Заказ', date, kind: 'EXPENSE', amount: '10000000' };
    const record = await json(await call(path + '/operations', plan), idResponse);
    const op = path + '/operations/' + record.id;
    const first = { date, amount: '3000000', accountId: a!.id, remainder: 'MOVE', nextDate: '2026-12-18' };
    const attempts = await Promise.all([call(op + '/confirm', first), call(op + '/confirm', first)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([204, 409]);
    const partial = await state();
    expect(partial.rows[1]).toMatchObject({
      actual: false,
      amount: plan.amount,
      planned: date,
      paid: '3000000',
      outstanding: '7000000',
      date: '2026-12-18',
    });
    expect((await call(op + '/cancel', { expectedPaid: '3000000' })).ok).toBe(true);
    expect((await state()).rows.length).toBe(1);
    const refund = { date, amount: '2000000', accountId: b!.id };
    const result = await call(op + '/refund', refund);
    expect(result.status).toBe(201);
    expect((await call(op + '/refund', refund)).status).toBe(400);
    expect((await state()).totals.free).toBe('57000000');
    const refundId = (await json(result, idResponse)).id;
    expect((await call(path + '/operations/' + refundId + '/confirm', refund)).ok).toBe(true);
    expect((await state()).totals.free).toBe('59000000');
    const report = async () =>
      await json(
        await call('/analytics?portfolio=' + id + '&from=2026-12-01&to=2026-12-31&today=2026-12-12'),
        analyticsReportSchema,
      );
    expect((await report()).stats).toMatchObject({ income: '0', expense: '1000000', flow: '-1000000', load: null });
    const pair = await json(
      await call('/transfers', {
        from: a!.id,
        to: c!.id,
        transfer: 'REPAY',
        amount: '26000000',
        date,
        fee: '5000',
      }),
      groupResponse,
    );
    const confirm = '/transfers/' + pair.group + '/confirm';
    expect((await call(confirm, { date, amount: '10000000', remainder: 'KEEP' })).ok).toBe(true);
    const firstReport = await report();
    expect(firstReport.lines.find((r) => r.kind === 'TRANSFER_OUT')).toMatchObject({
      plan: '26000000',
      fact: '10000000',
      remaining: '16000000',
    });
    expect(
      (await call(confirm, { date, amount: '12000000', expectedPaid: '10000000', remainder: 'KEEP', from: b!.id }))
        .ok,
    ).toBe(true);
    expect((await call(confirm, { date, amount: '4000000', expectedPaid: '22000000' })).ok).toBe(true);
    expect((await report()).stats).toMatchObject({ service: '26005000', cost: '5000', expense: '1005000' });
    const final = await state();
    expect(final.totals).toMatchObject({ free: '32995000', net: '32995000' });
    expect(final.accounts.find((x) => x.id === b!.id)!.balance).toBe('20000000');
    expect(final.rows.filter((r) => r.group === pair.group)).toHaveLength(3);
  });
}
