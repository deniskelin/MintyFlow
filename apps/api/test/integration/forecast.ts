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

  test('repeated portfolio selects exactly the requested active ids with raw rules and initialPlan', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const create = async (name: string, minimum: string) => {
      const portfolio = await json(await call('', { name }), portfolioPresentSchema);
      expect((await call('/' + portfolio.id + '/settings', { name, minimum })).status).toBe(204);
      return portfolio;
    };
    const first = await create('Мульти первый', '111');
    const second = await create('Мульти второй', '222');
    const hidden = await create('Скрытый выбор', '999');
    const typeId = (portfolio: typeof first, base: string) =>
      portfolio.types.find((type) => type.base === base)!.id;
    const account = async (portfolio: typeof first, name: string, balance: string, net: boolean) => {
      const response = await call('/' + portfolio.id + '/accounts', {
        name,
        typeId: typeId(portfolio, 'DEBIT'),
        opening: '2026-01-01',
        balance,
        free: true,
        net,
      });
      expect(response.status).toBe(200);
    };
    await account(first, 'Первый счёт', '5000000', false);
    await account(second, 'Второй счёт', '1000000', true);
    await account(hidden, 'Скрытый счёт', '7000000', true);
    const workspace = await json(await call('?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    const firstAccount = workspace.portfolios
      .find((item) => item.id === first.id)!
      .accounts.find((a) => a.name === 'Первый счёт')!;
    expect(
      (
        await call('/' + first.id + '/accounts/' + firstAccount.id, {
          name: 'Первый счёт',
          edit: { section: 'rules' },
          since: '2027-01-01',
          net: true,
        })
      ).status,
    ).toBe(204);
    const operation = await json(
      await call('/' + first.id + '/operations', {
        kind: 'EXPENSE',
        date: '2026-12-05',
        amount: '10000',
        name: 'Плановая покупка',
        accountId: firstAccount.id,
      }),
      idResponse,
    );
    expect((await call('/selection', { ids: [hidden.id] })).status).toBe(204);
    expect(
      (
        await call(
          '/forecast?portfolio=' +
            first.id +
            '&portfolio=bad&start=2026-12-01&today=2026-12-01&months=2&metric=net',
        )
      ).status,
    ).toBe(400);

    const forecast = await json(
      await call(
        '/forecast?portfolio=' +
          first.id +
          '&portfolio=' +
          second.id +
          '&start=2026-12-01&today=2026-12-01&months=2&metric=net',
      ),
      detailedProjectionDayListSchema,
    );
    expect(forecast.find((day) => day.date === '2026-12-15')?.close).toBe('1000000');
    expect(forecast.find((day) => day.date === '2027-01-01')?.close).toBe('5990000');

    const report = await json(
      await call(
        '/analytics?portfolio=' +
          first.id +
          '&portfolio=' +
          second.id +
          '&from=2026-12-01&to=2026-12-31&today=2026-12-12',
      ),
      analyticsReportSchema,
    );
    expect(report.lines.find((line) => line.id === operation.id)).toMatchObject({
      initial: { date: '2026-12-05', amount: '10000' },
      plan: '10000',
      remaining: '10000',
    });

    const spending = await api(
      cookie(),
      '/spending?today=2026-12-12&through=2026-12-31&portfolio=' + first.id + '&portfolio=' + second.id,
    );
    expect(spending.status).toBe(200);
    expect(await spending.json()).toMatchObject({ minimum: '333' });
  });

  test('combined move preview uses the selected active portfolios without user.selection', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const create = async (name: string) => {
      const portfolio = await json(await call('', { name }), portfolioPresentSchema);
      const debit = portfolio.types.find((type) => type.base === 'DEBIT')!;
      return { portfolio, debitId: debit.id };
    };
    const first = await create('Перенос A');
    const second = await create('Перенос B');
    const third = await create('Перенос C');
    const account = async (item: typeof first, name: string, balance: string) => {
      expect(
        (
          await call('/' + item.portfolio.id + '/accounts', {
            name,
            typeId: item.debitId,
            opening: '2026-12-01',
            balance,
            free: true,
            net: true,
            savings: false,
          })
        ).status,
      ).toBe(200);
    };
    await account(first, 'Счёт A', '100000');
    await account(second, 'Счёт B', '200000');
    await account(third, 'Счёт C', '900000');
    const workspace = await json(await call('?date=2026-12-01&today=2026-12-01'), workspaceDataSchema);
    const accountA = workspace.portfolios
      .find((item) => item.id === first.portfolio.id)!
      .accounts.find((item) => item.name === 'Счёт A')!;
    const operation = await json(
      await call('/' + first.portfolio.id + '/operations', {
        kind: 'EXPENSE',
        date: '2026-12-10',
        amount: '10000',
        accountId: accountA.id,
      }),
      idResponse,
    );
    expect((await call('/selection', { ids: [third.portfolio.id] })).status).toBe(204);
    const move = {
      id: operation.id,
      from: '2026-12-10',
      to: '2026-12-20',
      scope: 'ONE',
      start: '2026-12-01',
      today: '2026-12-01',
      metric: 'free',
      months: 1 as const,
      combined: true,
      portfolios: [first.portfolio.id, second.portfolio.id],
    };
    const endpoint = '/' + first.portfolio.id + '/calendar/move';
    const preview = await json(await call(endpoint, move), movePreviewSchema);
    expect(preview.days.find((day) => day.date === '2026-12-01')?.close).toBe('300000');
    expect(preview.days.find((day) => day.date === '2026-12-20')?.close).toBe('290000');
    const { undo } = await json(await call(endpoint, { ...move, confirm: preview.token }), undoResponseSchema);
    expect(undo).toBeTruthy();
  });
}
