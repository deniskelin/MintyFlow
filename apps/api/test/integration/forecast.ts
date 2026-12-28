import {
  analyticsReportSchema,
  detailedProjectionDayListSchema,
  idResponse,
  movePreviewSchema,
  portfolioPresentSchema,
  portfolioSpendingResponseSchema,
  projectionDayListSchema,
  undoResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function forecastTests(cookie: () => string) {
  test('report requests reject malformed horizons and count partial calendar months inclusively', async () => {
    const call = (path: string) => api(cookie(), path);
    const forecast = '/forecast?start=2026-01-01&today=2026-01-15&months=';
    for (const months of ['0', '01', '1.0', '1e1', '37']) {
      expect((await call(forecast + months)).status, months).toBe(400);
    }
    const analytics = '/analytics?today=2026-01-15&from=2024-01-31&to=';
    expect((await call(analytics + '2026-12-31')).status).toBe(200);
    expect((await call(analytics + '2027-01-01')).status).toBe(400);
    expect((await call(analytics + '2026-02-29')).status).toBe(400);
  });

  test('December cash gap, forecasts across years, and atomic reordering of both transfer legs', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Декабрь' }), portfolioPresentSchema);
    const path = '/' + id;
    const url = '/forecast?portfolio=' + id + '&start=2026-12-01&today=2026-12-12';
    expect((await call(url + '&months=37')).status).toBe(400);
    const state = async () =>
      (await json(await call('?today=2026-12-12'), workspaceDataSchema)).portfolios.find((p) => p.id === id)!;
    for (const [name, balance] of [
      ['А', '30000000'],
      ['Б', '-26000000'],
      ['В', '-20000000'],
    ] as const) {
      const typeId = types.find((t) => t.base === (name === 'А' ? 'DEBIT' : 'CREDIT'))!.id;
      expect(
        (
          await call(path + '/accounts', {
            name,
            typeId,
            balance,
            opening: '2026-12-01',
            limit: name === 'А' ? '0' : '30000000',
          })
        ).ok,
      ).toBe(true);
    }
    const { accounts } = await state();
    const account = (name: string) => accounts.find((a) => a.name === name)!.id;
    const cash = account('А'),
      one = account('Б'),
      two = account('В');
    for (const [kind, amount] of [
      ['INCOME', '16000000'],
      ['EXPENSE', '5000000'],
    ] as const) {
      expect(
        (await call(path + '/operations', { kind, amount, date: '2026-12-10', accountId: cash, done: true })).ok,
      ).toBe(true);
    }
    for (const [from, to, amount, date] of [
      [cash, one, '26000000', '2026-12-11'],
      [cash, two, '20000000', '2026-12-13'],
      [two, cash, '10000000', '2026-12-13'],
      [one, cash, '20000000', '2026-12-18'],
    ] as const) {
      expect(
        (
          await call('/transfers', {
            from,
            to,
            amount,
            date,
            transfer: from === cash ? 'REPAY' : 'WITHDRAW',
            done: date === '2026-12-11',
          })
        ).ok,
      ).toBe(true);
    }
    const days = await json(await call(url), projectionDayListSchema);
    expect(days).toHaveLength(365);
    expect(days[12]).toMatchObject({
      open: '15000000',
      low: '-5000000',
      close: '5000000',
      income: '0',
      expense: '0',
    });
    const calendar = await json(await call(url + '&metric=' + cash), detailedProjectionDayListSchema);
    expect(calendar[12]).toMatchObject({
      inflow: '10000000',
      outflow: '20000000',
      freeLow: '-5000000',
      close: '5000000',
    });
    expect(calendar[12]!.steps.map((s) => s.balance)).toEqual(['-5000000', '5000000']);
    expect((await call(url + '&metric=' + id)).status).toBe(404);
    expect(days[30]!.close).toBe('25000000');
    const spending = path + '/spending?today=2026-12-12&through=';
    expect(await json(await call(spending + '2026-12-31'), portfolioSpendingResponseSchema)).toMatchObject({
      own: '0',
      withCredit: null,
      low: '-5000000',
      lowDate: '2026-12-13',
    });
    expect((await call(spending + '2026-12-10')).status).toBe(400);
    expect((await call(spending + '2030-01-01')).status).toBe(400);
    const { rows } = await state();
    const reportUrl = '/analytics?portfolio=' + id + '&from=2026-12-01&to=2026-12-31&today=2026-12-12';
    const report = async () => await json(await call(reportUrl), analyticsReportSchema);
    const before = await report();
    expect(before.stats).toMatchObject({ income: '16000000', expense: '5000000', flow: '11000000' });
    expect(before.timeline.at(-1)).toMatchObject({ net: '-5000000', debt: '20000000', free: '25000000' });
    expect(before.lines.filter((r) => !r.initial)).toHaveLength(3);
    expect((await call('/analytics?from=2027-01-01&to=2026-12-01&today=2026-12-12')).status).toBe(400);
    const move = {
      id: rows[3]!.id,
      from: '2026-12-13',
      to: '2026-12-14',
      start: '2026-12-01',
      today: '2026-12-12',
      metric: 'free',
      months: 1,
    };
    const endpoint = path + '/calendar/move';
    const preview = await json(await call(endpoint, move), movePreviewSchema);
    expect(preview.days[12]!.low).toBe('15000000');
    expect((await json(await call(url), projectionDayListSchema))[12]!.low).toBe('-5000000');
    const { undo } = await json(await call(endpoint, { ...move, confirm: preview.token }), undoResponseSchema);
    expect((await json(await call(url), projectionDayListSchema))[12]!.low).toBe('15000000');
    expect((await report()).lines.find((l) => l.id === move.id)).toMatchObject({
      initial: { date: '2026-12-13', amount: '20000000' },
      due: '2026-12-14',
      remaining: '20000000',
    });
    expect((await call(endpoint, { ...move, confirm: preview.token })).status).toBe(409);
    expect((await call(endpoint, { id: move.id, undo })).ok).toBe(true);
    expect((await call(endpoint, { id: move.id, undo })).status).toBe(409);
    expect((await json(await call(url), projectionDayListSchema))[12]!.low).toBe('-5000000');
    const swap = (a: number, b: number) =>
      call(path + '/operations/order', {
        first: rows[a]!.id,
        second: rows[b]!.id,
        firstPosition: rows[a]!.position,
        secondPosition: rows[b]!.position,
      });
    expect((await swap(3, 5)).status).toBe(409);
    expect((await swap(3, 4)).status).toBe(204);
    expect((await swap(3, 4)).status).toBe(409);
    const after = await json(await call(url + '&months=36'), projectionDayListSchema);
    expect(after).toHaveLength(1096);
    expect(after[12]).toMatchObject({ low: '5000000', close: '5000000' });
    expect(after[30]!.close).toBe(days[30]!.close);
    expect(await json(await call(spending + '2026-12-31'), portfolioSpendingResponseSchema)).toMatchObject({
      own: '5000000',
      lowDate: '2026-12-13',
    });
    const payday = await json(
      await call(path + '/operations', { date: '2026-12-15', name: 'Зарплата', kind: 'INCOME', amount: '200000' }),
      idResponse,
    );
    expect((await call(spending + '2026-12-15&before=' + payday.id)).status).toBe(200);
    expect((await call(spending + '2026-12-13&before=' + rows[3]!.id)).status).toBe(409);
    expect((await state()).rows[3]!.id).toBe(rows[4]!.id);
  });
}
