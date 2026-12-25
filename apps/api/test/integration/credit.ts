import {
  analyticsReportSchema,
  creditSpendResponseSchema,
  portfolioPresentSchema,
  statementComparisonSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function creditTests(cookie: () => string) {
  test('ordered draws consume both limits once and cannot confirm more than the remaining allowance', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Два лимита' }), portfolioPresentSchema);
    const root = '/' + p.id;
    const date = '2026-12-12';
    const state = async () =>
      (await json(await call('?date=' + date + '&today=' + date), workspaceDataSchema)).portfolios.find(
        (x) => x.id === p.id,
      )!;
    for (const base of ['DEBIT', 'CREDIT'])
      expect(
        (
          await call(root + '/accounts', {
            name: base,
            typeId: p.types.find((t) => t.base === base)!.id,
            opening: '2026-12-01',
            balance: base === 'DEBIT' ? '20000000' : '-4000000',
            limit: base === 'CREDIT' ? '10000000' : '0',
          })
        ).ok,
      ).toBe(true);
    const accounts = (await state()).accounts;
    const from = accounts.find((a) => a.name === 'DEBIT')!.id,
      to = accounts.find((a) => a.name === 'CREDIT')!.id;
    for (const amount of ['1200000', '800000'])
      expect((await call('/transfers', { from, to, amount, date, transfer: 'REPAY', done: true })).ok).toBe(true);
    const path = root + '/credit/' + to;
    const terms = {
      planning: 'ONLY',
      start: '2026-12-01',
      mode: 'EACH',
      eligible: ['WITHDRAW'],
      cap: '1000000',
      interestLimit: {
        start: '2026-12-01',
        cap: '5000000',
        applies: ['WITHDRAW'],
        period: 'MONTH',
        days: 30,
        cycle: 30,
      },
    };
    expect((await call(path, { ...terms, revision: 0 })).ok).toBe(true);
    const links = (await state()).credits[0]!.links;
    expect(links).toHaveLength(2);
    const draws = links.map(({ group }, i) => ({
      group,
      destination: from,
      date,
      kind: i ? 'INTEREST_FREE' : 'BOTH',
    }));
    expect((await call(path, { ...terms, draws, revision: 1 })).status).toBe(201);
    const first = await state();
    const firstProjection = await json(
      await call(root + '/projection?date=' + date + '&today=' + date),
      portfolioPresentSchema,
    );
    expect(firstProjection).toEqual(first);
    expect(first.credits[0]!.draws.map((d) => d.value)).toEqual(['1000000', '4000000']);
    expect(first.credits[0]!.withdrawalUsage?.interest?.planned).toBe('5000000');
    expect((await call(path, { ...terms, draws: [...draws].reverse(), revision: 2 })).ok).toBe(true);
    const again = await state();
    expect(again.credits[0]!.draws).toEqual(first.credits[0]!.draws);
    const withdrawal = again.rows.find((r) => r.transfer === 'WITHDRAW' && r.amount === '1000000')!;
    expect((await call('/transfers/' + withdrawal.group + '/confirm', { date, amount: '1000001' })).status).toBe(
      409,
    );
    expect((await call('/transfers/' + withdrawal.group + '/confirm', { date, amount: '1000000' })).status).toBe(
      204,
    );
    expect((await state()).credits[0]!.withdrawalUsage?.interest).toMatchObject({
      used: '1000000',
      planned: '4000000',
      after: '0',
    });
    const tomorrow = '2026-12-13';
    const moved = draws.map((draw) => (draw.kind === 'INTEREST_FREE' ? { ...draw, date: tomorrow } : draw));
    expect((await call(path, { ...terms, draws: moved, revision: 3 })).status).toBe(201);
    const monthly = await state();
    expect(monthly.credits[0]!.withdrawalUsage?.interest).toMatchObject({
      used: '1000000',
      planned: '4000000',
      next: '2027-01-01',
    });
    const interestLimit = { ...terms.interestLimit, period: 'DAYS', days: 12 };
    expect((await call(path, { ...terms, interestLimit, draws: moved, revision: 4 })).status).toBe(201);
    const changed = await state();
    expect(changed.credits[0]!.withdrawalUsage?.interest).toMatchObject({
      used: '1000000',
      planned: '0',
      after: '4000000',
      next: tomorrow,
    });
    expect(changed.credits[0]!.withdrawalUsage?.fee).toMatchObject({
      used: '1000000',
      planned: '5000000',
      free: '0',
      next: '2027-01-01',
    });
    expect(changed.rows.filter((r) => r.transfer === 'WITHDRAW' && r.actual)).toEqual(
      monthly.rows.filter((r) => r.transfer === 'WITHDRAW' && r.actual),
    );
    const planned = (portfolio: typeof changed) =>
      portfolio.rows.filter((r) => r.transfer === 'WITHDRAW' && !r.actual).map((r) => [r.date, r.amount]);
    expect(planned(changed)).toEqual([[tomorrow, '5000000']]);
    expect((await call(path, { ...terms, draws: moved, revision: 5 })).status).toBe(201);
    const restored = await state();
    expect(restored.credits[0]!.withdrawalUsage).toEqual(monthly.credits[0]!.withdrawalUsage);
    expect(planned(restored)).toEqual([[tomorrow, '4000000']]);
  });
  test('an automatic repayment covers only the missing amount across refresh and confirmation', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Кредитные счета' }), portfolioPresentSchema);
    const root = '/' + p.id;
    const state = async () =>
      (await json(await call('?date=2026-12-01&today=2026-12-01'), workspaceDataSchema)).portfolios.find(
        (x) => x.id === p.id,
      )!;
    for (const base of ['DEBIT', 'CREDIT'])
      await call(root + '/accounts', {
        name: base,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance: base === 'DEBIT' ? '30000000' : '-26000000',
        limit: base === 'CREDIT' ? '30000000' : '0',
      });
    const accounts = (await state()).accounts;
    const id = (name: string) => accounts.find((a) => a.name === name)!.id;
    const from = id('DEBIT'),
      to = id('CREDIT');
    const path = root + '/credit/' + to;
    const terms = {
      source: from,
      start: '2026-12-01',
      manual: [{ due: '2026-12-11', amount: '26000000' }],
      revision: 0,
    };
    expect((await call(path, { ...terms, source: to })).status).toBe(400);
    expect((await call(path, terms)).status).toBe(201);
    expect((await call(path, terms)).status).toBe(409);
    const first = (await state()).rows[0]!;
    expect(first.amount).toBe('26000000');
    for (const date of ['2026-12-05', '2026-12-10'])
      expect((await call('/transfers', { from, to, amount: '10000000', date, transfer: 'REPAY' })).status).toBe(
        201,
      );
    const after = (await state()).rows;
    expect(after).toHaveLength(3);
    expect(after.find((r) => r.id === first.id)!.amount).toBe('6000000');
    const manual = after.find((r) => r.date === '2026-12-05')!;
    expect(
      (await call('/transfers/' + manual.group + '/confirm', { date: manual.date, amount: manual.amount })).status,
    ).toBe(204);
    const final = (await state()).rows;
    expect(final).toHaveLength(3);
    expect(final.find((r) => r.id === first.id)!.amount).toBe('6000000');
    const draw = {
      group: first.group,
      destination: from,
      date: '2026-12-18',
      kind: 'FIXED',
      value: '20000000',
      condition: 'FULL',
      applyFee: true,
    };
    const rules = { ...terms, revision: 1, interestLimit: 'LINKED', cap: '4000000', feeRate: 300, draws: [draw] };
    expect((await call(path, { ...rules, draws: [{ ...draw, date: first.date }] })).status).toBe(201);
    const sameDay = (await state()).rows;
    const linked = sameDay.find((r) => r.transfer === 'WITHDRAW')!;
    expect(
      (
        await call(root + '/operations/order', {
          first: first.id,
          second: linked.id,
          firstPosition: first.position,
          secondPosition: linked.position,
        })
      ).status,
    ).toBe(409);
    expect((await call(path, { ...rules, revision: 2 })).status).toBe(201);
    const ready = await state();
    expect(ready.credits[0]!.draws[0]).toMatchObject({ blocked: false, fee: '480000', date: draw.date });
    expect(ready.credits[0]).toMatchObject({
      withdrawalUsage: {
        fee: { used: '0', planned: draw.value, after: '0' },
        interest: { used: '0', planned: draw.value, after: '0' },
      },
    });
    const withdrawal = ready.rows.find((r) => r.transfer === 'WITHDRAW')!;
    expect(
      (await call('/transfers/' + withdrawal.group + '/confirm', { date: draw.date, amount: draw.value })).status,
    ).toBe(409);
    expect(
      (
        await call('/transfers/' + first.group + '/confirm', {
          amount: '1000000',
          date: '2026-12-11',
          remainder: 'MOVE',
          nextDate: '2026-12-19',
        })
      ).status,
    ).toBe(204);
    const blocked = await state();
    expect(blocked.credits[0]!.draws[0]!.blocked).toBe(true);
    expect(blocked.rows.some((r) => r.transfer === 'WITHDRAW')).toBe(false);
    const bank = path + '/statement';
    const values = {
      revision: 3,
      debt: '15100000',
      available: '14900000',
      minimum: '250000',
      grace: '15000000',
      due: '2026-12-27',
      free: '3000000',
      interest: '100000',
      charged: true,
    };
    const before = await json(await call(bank, values), statementComparisonSchema);
    expect(before.previous.debt).toBe('15000000');
    expect((await state()).accounts.find((a) => a.id === to)!.statements).toEqual([]);
    const save = { ...values, confirm: true, expected: before.previous };
    expect((await call(bank, { ...save, expected: {} })).status).toBe(409);
    expect((await call(bank, save)).status).toBe(201);
    expect((await call(bank, save)).status).toBe(409);
    const reconciled = await state();
    const card = reconciled.accounts.find((a) => a.id === to)!;
    expect(card.statements).toHaveLength(1);
    expect(reconciled.credits[0]).toMatchObject({
      debt: '15100000',
      minimum: '250000',
      usage: { free: '3000000' },
      withdrawalUsage: { fee: { used: '1000000' }, interest: { used: '1000000' } },
      interest: '100000',
    });
    expect(reconciled.credits[0]!.bills[0]).toMatchObject({ due: '2026-12-27', amount: '15000000', paid: '0' });
    expect(reconciled.credits[0]!.costs.some((c) => c.interest === '100000')).toBe(true);
  });
  test('calendar terms group withdrawals by closing day and use the next payment deadline', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Календарная карта' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const base of ['DEBIT', 'CREDIT']) {
      expect(
        (
          await call(root + '/accounts', {
            name: base,
            typeId: p.types.find((t) => t.base === base)!.id,
            opening: '2026-11-01',
            balance: '0',
            limit: base === 'CREDIT' ? '10000000' : '0',
          })
        ).ok,
      ).toBe(true);
    }
    const created = await json(await call('?date=2027-03-15&today=2027-03-15'), workspaceDataSchema);
    const accounts = created.portfolios.find((x) => x.id === p.id)!.accounts;
    const from = accounts.find((a) => a.name === 'DEBIT')!.id;
    const to = accounts.find((a) => a.name === 'CREDIT')!.id;
    const terms = {
      planning: 'ONLY',
      start: '2026-11-01',
      mode: 'CALENDAR',
      closingDay: 18,
      paymentDay: 11,
      eligible: ['WITHDRAW'],
      revision: 0,
    };
    expect((await call(root + '/credit/' + to, terms)).status).toBe(201);
    for (const [date, amount] of [
      ['2026-11-17', '10000'],
      ['2026-11-18', '20000'],
      ['2026-12-17', '30000'],
      ['2026-12-18', '40000'],
      ['2027-01-18', '50000'],
    ] as const) {
      expect(
        (await call('/transfers', { from: to, to: from, amount, date, transfer: 'WITHDRAW', done: true })).ok,
      ).toBe(true);
    }
    const workspace = await json(await call('?date=2027-03-15&today=2027-03-15'), workspaceDataSchema);
    const credit = workspace.portfolios.find((x) => x.id === p.id)!.credits[0]!;
    expect(credit.bills.map((b) => [b.due, b.amount])).toEqual([
      ['2026-12-11', '10000'],
      ['2027-01-11', '50000'],
      ['2027-02-11', '40000'],
      ['2027-03-11', '50000'],
    ]);
    expect(
      (
        await call('/transfers', {
          from: to,
          to: from,
          amount: '50000',
          date: '2027-02-28',
          transfer: 'WITHDRAW',
          done: true,
        })
      ).ok,
    ).toBe(true);
    expect(
      (await call(root + '/credit/' + to, { ...terms, closingDay: 31, paymentDay: 31, revision: 1 })).status,
    ).toBe(201);
    const february = await json(await call('?date=2027-03-15&today=2027-03-15'), workspaceDataSchema);
    const short = february.portfolios.find((x) => x.id === p.id)!.credits[0]!;
    expect(short.bills.find((b) => b.due === '2027-04-30')).toMatchObject({ amount: '50000' });
  });
  test('monthly withdrawal limits reset on a chosen day', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Лимиты по числу' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const base of ['DEBIT', 'CREDIT'])
      await call(root + '/accounts', {
        name: base,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-11-01',
        balance: '0',
        limit: base === 'CREDIT' ? '10000000' : '0',
      });
    const workspace = await json(await call(''), workspaceDataSchema);
    const accounts = workspace.portfolios.find((x) => x.id === p.id)!.accounts;
    const from = accounts.find((a) => a.name === 'DEBIT')!.id;
    const to = accounts.find((a) => a.name === 'CREDIT')!.id;
    expect(
      (
        await call(root + '/credit/' + to, {
          planning: 'ONLY',
          start: '2026-11-01',
          mode: 'CALENDAR',
          closingDay: 18,
          paymentDay: 11,
          eligible: ['WITHDRAW'],
          period: 'MONTH_DAY',
          monthDay: 12,
          cap: '200000',
          paidCap: '100000',
          feeRate: 300,
          applies: ['WITHDRAW'],
          revision: 0,
        })
      ).status,
    ).toBe(201);
    for (const [date, amount] of [
      ['2026-12-11', '50000'],
      ['2026-12-12', '60000'],
    ] as const)
      await call('/transfers', { from: to, to: from, amount, date, transfer: 'WITHDRAW', done: true });
    const state = await json(await call(''), workspaceDataSchema);
    const portfolio = state.portfolios.find((x) => x.id === p.id)!;
    expect(portfolio.credits[0]!.withdrawalUsage?.fee).toMatchObject({
      used: '60000',
      free: '140000',
      next: '2027-01-12',
    });
    expect(portfolio.accounts.find((a) => a.id === to)!.credit).toMatchObject({
      period: 'MONTH_DAY',
      monthDay: 12,
      paidCap: '100000',
    });
  });
  test('configured minimum payment and manual obligations follow total debt', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Минимальный платёж' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const base of ['DEBIT', 'CREDIT'])
      await call(root + '/accounts', {
        name: base,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance: base === 'DEBIT' ? '100000000' : '0',
        limit: base === 'CREDIT' ? '100000000' : '0',
      });
    const workspace = await json(await call(''), workspaceDataSchema);
    const accounts = workspace.portfolios.find((x) => x.id === p.id)!.accounts;
    const from = accounts.find((a) => a.name === 'DEBIT')!.id;
    const to = accounts.find((a) => a.name === 'CREDIT')!.id;
    expect(
      (
        await call(root + '/credit/' + to, {
          planning: 'ONLY',
          start: '2026-12-01',
          mode: 'CALENDAR',
          closingDay: 18,
          paymentDay: 11,
          eligible: ['PURCHASE'],
          manual: [
            { due: '2027-01-11', amount: '32200000' },
            { due: '2027-02-11', amount: '21900000' },
          ],
          minimum: '500000',
          rate: 100,
          minimumCap: 800,
          minimumStep: '10000',
          revision: 0,
        })
      ).status,
    ).toBe(201);
    let state = await json(await call(''), workspaceDataSchema);
    let credit = state.portfolios.find((x) => x.id === p.id)!.credits[0]!;
    expect(credit.minimum).toBe('550000');
    expect(credit.bills.map((b) => [b.due, b.minimum])).toEqual([
      ['2027-01-11', '550000'],
      ['2027-02-11', '550000'],
    ]);
    expect(
      (
        await call('/transfers', {
          from,
          to,
          amount: '32200000',
          date: '2026-12-10',
          transfer: 'REPAY',
          done: true,
        })
      ).ok,
    ).toBe(true);
    state = await json(await call(''), workspaceDataSchema);
    credit = state.portfolios.find((x) => x.id === p.id)!.credits[0]!;
    expect(credit.minimum).toBe('500000');
    expect(credit.bills.find((b) => b.due === '2027-02-11')!.minimum).toBe('500000');
  });
  test('manual obligations keep multiple rows and accept later operations', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Обязательства из выписки' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const base of ['DEBIT', 'CREDIT'])
      await call(root + '/accounts', {
        name: base,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-11-01',
        balance: '0',
        limit: base === 'CREDIT' ? '100000000' : '0',
      });
    const workspace = await json(await call(''), workspaceDataSchema);
    const accounts = workspace.portfolios.find((x) => x.id === p.id)!.accounts;
    const from = accounts.find((a) => a.name === 'DEBIT')!.id;
    const to = accounts.find((a) => a.name === 'CREDIT')!.id;
    const terms = {
      planning: 'ONLY',
      start: '2026-11-01',
      mode: 'CALENDAR',
      closingDay: 18,
      paymentDay: 11,
      eligible: ['WITHDRAW'],
      rate: 0,
      manual: [
        { due: '2027-01-11', amount: '32200000', minimum: '550000' },
        { due: '2027-02-11', amount: '21900000', minimum: '500000' },
      ],
      revision: 0,
    };
    expect((await call(root + '/credit/' + to, terms)).status).toBe(201);
    await call('/transfers', {
      from: to,
      to: from,
      amount: '400000',
      date: '2026-12-21',
      transfer: 'WITHDRAW',
      done: true,
    });
    await call('/transfers', {
      from: to,
      to: from,
      amount: '20000000',
      date: '2027-01-18',
      transfer: 'WITHDRAW',
      done: true,
    });
    let state = await json(await call(''), workspaceDataSchema);
    let credit = state.portfolios.find((x) => x.id === p.id)!.credits[0]!;
    expect(credit.bills.map((b) => [b.due, b.amount, b.minimum])).toEqual([
      ['2027-01-11', '32200000', '550000'],
      ['2027-02-11', '22300000', '500000'],
      ['2027-03-11', '20000000', '0'],
    ]);
    expect(
      (
        await call(root + '/credit/' + to, {
          ...terms,
          manual: [{ due: '2027-01-11', amount: '32200000', minimum: '550000' }],
          revision: 1,
        })
      ).status,
    ).toBe(201);
    state = await json(await call(''), workspaceDataSchema);
    credit = state.portfolios.find((x) => x.id === p.id)!.credits[0]!;
    expect(credit.bills.find((b) => b.due === '2027-02-11')).toMatchObject({ amount: '400000' });
  });
  test('leads planned repayment and accepts early manual payments as timely', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Раннее погашение' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const base of ['DEBIT', 'CREDIT'])
      await call(root + '/accounts', {
        name: base,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance: base === 'DEBIT' ? '100000000' : '-32200000',
        limit: base === 'CREDIT' ? '100000000' : '0',
      });
    const workspace = await json(await call(''), workspaceDataSchema);
    const accounts = workspace.portfolios.find((x) => x.id === p.id)!.accounts;
    const from = accounts.find((a) => a.name === 'DEBIT')!.id;
    const to = accounts.find((a) => a.name === 'CREDIT')!.id;
    const terms = {
      planning: 'AUTO',
      source: from,
      start: '2026-12-01',
      mode: 'CALENDAR',
      closingDay: 18,
      paymentDay: 11,
      eligible: ['PURCHASE'],
      strategy: 'GRACE',
      leadDays: 1,
      revision: 0,
    };
    expect((await call(root + '/credit/' + to, terms)).status).toBe(201);
    let state = await json(await call(''), workspaceDataSchema);
    let portfolio = state.portfolios.find((x) => x.id === p.id)!;
    const planned = portfolio.rows.find((r) => r.transfer === 'REPAY' && !r.actual)!;
    expect(planned).toMatchObject({ date: '2027-01-10', amount: '32200000' });
    expect(portfolio.credits[0]!.bills.find((b) => b.due === '2027-01-11')).toMatchObject({
      amount: '32200000',
      paid: '0',
    });
    await call('/transfers', { from, to, amount: '32200000', date: '2027-01-10', transfer: 'REPAY', done: true });
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    expect(portfolio.credits[0]!.bills.find((b) => b.due === '2027-01-11')).toMatchObject({
      paid: '32200000',
      remaining: '0',
      late: false,
    });
    await call(root + '/accounts', {
      name: 'Поздняя',
      typeId: p.types.find((t) => t.base === 'CREDIT')!.id,
      opening: '2026-12-01',
      balance: '-32200000',
      limit: '100000000',
    });
    state = await json(await call(''), workspaceDataSchema);
    const late = state.portfolios.find((x) => x.id === p.id)!.accounts.find((a) => a.name === 'Поздняя')!.id;
    await call(root + '/credit/' + late, {
      ...terms,
      planning: 'ONLY',
      source: '',
      revision: 0,
    });
    await call('/transfers', {
      from,
      to: late,
      amount: '32200000',
      date: '2027-01-12',
      transfer: 'REPAY',
      done: true,
    });
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    expect(portfolio.credits.find((c) => c.id === late)!.bills.find((b) => b.due === '2027-01-11')).toMatchObject({
      paid: '32200000',
      late: true,
    });
  });
  test('reconciles several open obligations without replacing neighbours', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Несколько обязательств' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const base of ['DEBIT', 'CREDIT'])
      await call(root + '/accounts', {
        name: base,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-11-01',
        balance: '0',
        limit: base === 'CREDIT' ? '57000000' : '0',
      });
    let workspace = await json(await call(''), workspaceDataSchema);
    const accounts = workspace.portfolios.find((x) => x.id === p.id)!.accounts;
    const debit = accounts.find((a) => a.name === 'DEBIT')!.id;
    const card = accounts.find((a) => a.name === 'CREDIT')!.id;
    const terms = {
      planning: 'ONLY',
      start: '2026-11-01',
      mode: 'CALENDAR',
      closingDay: 18,
      paymentDay: 11,
      eligible: ['PURCHASE', 'WITHDRAW'],
      manual: [
        { due: '2027-01-11', amount: '32200000', minimum: '550000' },
        { due: '2027-02-11', amount: '21900000', minimum: '500000' },
      ],
      revision: 0,
    };
    expect((await call(root + '/credit/' + card, terms)).status).toBe(201);
    const previewBody = {
      debt: '54100000',
      available: '2900000',
      interest: '0',
      free: '0',
      bills: [
        { due: '2027-01-11', grace: '32200000', minimum: '550000' },
        { due: '2027-02-11', grace: '21900000', minimum: '500000' },
      ],
      revision: 1,
    };
    const beforePreview = await json(await call(''), workspaceDataSchema);
    const preview = await json(
      await call(root + '/credit/' + card + '/statement', previewBody),
      statementComparisonSchema,
    );
    expect(preview.previous.bills).toEqual(previewBody.bills);
    expect(preview.current.bills).toEqual(previewBody.bills);
    const afterPreview = await json(await call(''), workspaceDataSchema);
    expect(
      afterPreview.portfolios.find((x) => x.id === p.id)!.accounts.find((a) => a.id === card)!.statements,
    ).toEqual(beforePreview.portfolios.find((x) => x.id === p.id)!.accounts.find((a) => a.id === card)!.statements);
    expect(
      (
        await call(root + '/credit/' + card + '/statement', {
          ...previewBody,
          confirm: true,
          expected: preview.previous,
        })
      ).status,
    ).toBe(201);
    workspace = await json(await call(''), workspaceDataSchema);
    let credit = workspace.portfolios.find((x) => x.id === p.id)!.credits.find((c) => c.id === card)!;
    expect(credit.bills.map((b) => [b.due, b.amount, b.minimum])).toEqual([
      ['2027-01-11', '32200000', '550000'],
      ['2027-02-11', '21900000', '500000'],
    ]);
    expect(credit.debt).toBe('54100000');
    expect(credit.available).toBe('2900000');
    const secondPreview = await json(
      await call(root + '/credit/' + card + '/statement', {
        ...previewBody,
        bills: [
          { due: '2027-01-11', grace: '32200000', minimum: '550000' },
          { due: '2027-02-11', grace: '21800000', minimum: '500000' },
        ],
        revision: 2,
      }),
      statementComparisonSchema,
    );
    expect(secondPreview.current.bills![1]!.grace).toBe('21800000');
    expect(
      (
        await call(root + '/credit/' + card + '/statement', {
          ...previewBody,
          bills: [
            { due: '2027-01-11', grace: '32200000', minimum: '550000' },
            { due: '2027-02-11', grace: '21800000', minimum: '500000' },
          ],
          revision: 2,
          confirm: true,
          expected: secondPreview.previous,
        })
      ).status,
    ).toBe(201);
    workspace = await json(await call(''), workspaceDataSchema);
    credit = workspace.portfolios.find((x) => x.id === p.id)!.credits.find((c) => c.id === card)!;
    expect(credit.bills.map((b) => [b.due, b.amount, b.minimum])).toEqual([
      ['2027-01-11', '32200000', '550000'],
      ['2027-02-11', '21800000', '500000'],
    ]);
    expect(
      workspace.portfolios.find((x) => x.id === p.id)!.accounts.find((a) => a.id === card)!.statements,
    ).toHaveLength(2);
    expect(
      (
        await call(root + '/credit/' + card + '/statement', {
          ...previewBody,
          confirm: true,
          expected: secondPreview.previous,
        })
      ).status,
    ).toBe(409);
    await call('/transfers', {
      from: card,
      to: debit,
      amount: '1000000',
      date: '2027-01-18',
      transfer: 'WITHDRAW',
      done: true,
    });
    workspace = await json(await call(''), workspaceDataSchema);
    credit = workspace.portfolios.find((x) => x.id === p.id)!.credits.find((c) => c.id === card)!;
    expect(credit.bills.find((b) => b.due === '2027-01-11')).toMatchObject({ amount: '32200000' });
    expect(credit.bills.find((b) => b.due === '2027-02-11')).toMatchObject({ amount: '21800000' });
    expect(credit.bills.find((b) => b.due === '2027-03-11')).toMatchObject({ amount: '1000000' });
  });
  test('plans recurring card transfer after timely repayment and adds to a manual withdrawal', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Повторяемое снятие' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const [name, base, balance, limit] of [
      ['Зарплатный', 'DEBIT', '2000000000', '0'],
      ['Накопительный', 'SAVINGS', '0', '0'],
      ['Кредитка', 'CREDIT', '-54100000', '57000000'],
    ] as const)
      await call(root + '/accounts', {
        name,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance,
        limit,
      });
    const workspace = await json(await call(''), workspaceDataSchema);
    const accounts = workspace.portfolios.find((x) => x.id === p.id)!.accounts;
    const debit = accounts.find((a) => a.name === 'Зарплатный')!.id;
    const savings = accounts.find((a) => a.name === 'Накопительный')!.id;
    const card = accounts.find((a) => a.name === 'Кредитка')!.id;
    expect(
      (
        await call(root + '/credit/' + card, {
          planning: 'AUTO',
          source: debit,
          start: '2026-12-01',
          mode: 'CALENDAR',
          closingDay: 18,
          paymentDay: 11,
          eligible: ['TRANSFER', 'PURCHASE'],
          manual: [
            { due: '2027-01-11', amount: '32200000', minimum: '550000' },
            { due: '2027-02-11', amount: '21900000', minimum: '500000' },
          ],
          strategy: 'GRACE',
          leadDays: 1,
          rate: 0,
          minimum: '0',
          period: 'MONTH_DAY',
          monthDay: 18,
          cap: '20000000',
          paidCap: '10000000',
          applies: ['TRANSFER'],
          feeRate: 0,
          low: '0',
          high: '0',
          basis: 'EXCESS',
          interestLimit: {
            start: '2026-12-01',
            period: 'MONTH_DAY',
            monthDay: 18,
            days: 30,
            cycle: 30,
            cap: '20000000',
            applies: ['TRANSFER'],
          },
          recurringDraw: { day: 18, destination: savings },
          revision: 0,
        })
      ).status,
    ).toBe(201);
    const state = await json(await call(''), workspaceDataSchema);
    const portfolio = state.portfolios.find((x) => x.id === p.id)!;
    const credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit.draws).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: '2027-01-18', blocked: false, value: '20000000' }),
        expect.objectContaining({ date: '2027-02-18', blocked: false, value: '20000000' }),
      ]),
    );
    expect(credit.bills.find((b) => b.due === '2027-03-11')).toMatchObject({ amount: '20000000' });
    expect(credit.bills.find((b) => b.due === '2027-04-11')).toMatchObject({ amount: '20000000' });
    const planned = portfolio.rows.filter((r) => !r.actual);
    expect(planned.some((r) => r.transfer === 'REPAY' && r.date === '2027-01-10' && r.amount === '32200000')).toBe(
      true,
    );
    expect(planned.some((r) => r.transfer === 'REPAY' && r.date === '2027-02-10' && r.amount === '21900000')).toBe(
      true,
    );
    expect(planned.some((r) => r.transfer === 'REPAY' && r.date === '2027-03-10' && r.amount === '20000000')).toBe(
      true,
    );
    expect(
      planned.some((r) => r.transfer === 'WITHDRAW' && r.date === '2027-01-18' && r.amount === '20000000'),
    ).toBe(true);

    const topUp = await json(await call('', { name: 'Добор снятия' }), portfolioPresentSchema);
    const topRoot = '/' + topUp.id;
    for (const [name, base, balance, limit] of [
      ['Зарплатный', 'DEBIT', '2000000000', '0'],
      ['Накопительный', 'SAVINGS', '0', '0'],
      ['Кредитка', 'CREDIT', '-10000000', '50000000'],
    ] as const)
      await call(topRoot + '/accounts', {
        name,
        typeId: topUp.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance,
        limit,
      });
    const topState = await json(await call(''), workspaceDataSchema);
    const topAccounts = topState.portfolios.find((x) => x.id === topUp.id)!.accounts;
    const topDebit = topAccounts.find((a) => a.name === 'Зарплатный')!.id;
    const topSavings = topAccounts.find((a) => a.name === 'Накопительный')!.id;
    const topCard = topAccounts.find((a) => a.name === 'Кредитка')!.id;
    await call('/transfers', {
      from: topDebit,
      to: topCard,
      amount: '10000000',
      date: '2027-01-10',
      transfer: 'REPAY',
      done: true,
    });
    await call('/transfers', {
      from: topCard,
      to: topSavings,
      amount: '5000000',
      date: '2027-01-18',
      transfer: 'WITHDRAW',
      done: true,
    });
    expect(
      (
        await call(topRoot + '/credit/' + topCard, {
          planning: 'ONLY',
          start: '2026-12-01',
          mode: 'CALENDAR',
          closingDay: 18,
          paymentDay: 11,
          eligible: ['TRANSFER', 'WITHDRAW', 'PURCHASE'],
          manual: [{ due: '2027-01-11', amount: '10000000', minimum: '500000' }],
          period: 'MONTH_DAY',
          monthDay: 18,
          cap: '20000000',
          applies: ['TRANSFER', 'WITHDRAW'],
          interestLimit: {
            start: '2026-12-01',
            period: 'MONTH_DAY',
            monthDay: 18,
            days: 30,
            cycle: 30,
            cap: '20000000',
            applies: ['TRANSFER', 'WITHDRAW'],
          },
          recurringDraw: { day: 18, destination: topSavings },
          revision: 0,
        })
      ).status,
    ).toBe(201);
    const topped = await json(await call(''), workspaceDataSchema);
    const toppedCredit = topped.portfolios.find((x) => x.id === topUp.id)!.credits.find((c) => c.id === topCard)!;
    expect(toppedCredit.draws).toContainEqual(
      expect.objectContaining({ date: '2027-01-18', blocked: false, value: '15000000' }),
    );
  });
  test('blocks recurring transfer when the deadline payment was late', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Позднее снятие' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const [name, base, balance, limit] of [
      ['Зарплатный', 'DEBIT', '2000000000', '0'],
      ['Накопительный', 'SAVINGS', '0', '0'],
      ['Кредитка', 'CREDIT', '-10000000', '50000000'],
    ] as const)
      await call(root + '/accounts', {
        name,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance,
        limit,
      });
    const state = await json(await call(''), workspaceDataSchema);
    const accounts = state.portfolios.find((x) => x.id === p.id)!.accounts;
    const debit = accounts.find((a) => a.name === 'Зарплатный')!.id;
    const savings = accounts.find((a) => a.name === 'Накопительный')!.id;
    const card = accounts.find((a) => a.name === 'Кредитка')!.id;
    await call('/transfers', {
      from: debit,
      to: card,
      amount: '10000000',
      date: '2027-01-12',
      transfer: 'REPAY',
      done: true,
    });
    expect(
      (
        await call(root + '/credit/' + card, {
          planning: 'ONLY',
          start: '2026-12-01',
          mode: 'CALENDAR',
          closingDay: 18,
          paymentDay: 11,
          eligible: ['TRANSFER', 'PURCHASE'],
          manual: [{ due: '2027-01-11', amount: '10000000', minimum: '500000' }],
          period: 'MONTH_DAY',
          monthDay: 18,
          cap: '20000000',
          applies: ['TRANSFER'],
          interestLimit: {
            start: '2026-12-01',
            period: 'MONTH_DAY',
            monthDay: 18,
            days: 30,
            cycle: 30,
            cap: '20000000',
            applies: ['TRANSFER'],
          },
          recurringDraw: { day: 18, destination: savings },
          revision: 0,
        })
      ).status,
    ).toBe(201);
    const next = await json(await call(''), workspaceDataSchema);
    const portfolio = next.portfolios.find((x) => x.id === p.id)!;
    const credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit.bills.find((b) => b.due === '2027-01-11')).toMatchObject({ late: true });
    expect(credit.draws).toContainEqual(expect.objectContaining({ date: '2027-01-18', blocked: true }));
    expect(
      portfolio.rows.some(
        (r) => !r.actual && r.transfer === 'WITHDRAW' && r.date >= '2027-01-18' && r.accountId === savings,
      ),
    ).toBe(false);
  });
  test('creates expenses, fees, corrections and transfers from a balance difference', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Сверка трат' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const [name, base, balance, limit] of [
      ['Зарплатный', 'DEBIT', '100000000', '0'],
      ['Кредитка', 'CREDIT', '-54100000', '57000000'],
    ] as const)
      await call(root + '/accounts', {
        name,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance,
        limit,
      });
    const initial = await json(await call(''), workspaceDataSchema);
    const accounts = initial.portfolios.find((x) => x.id === p.id)!.accounts;
    const debit = accounts.find((a) => a.name === 'Зарплатный')!.id;
    const card = accounts.find((a) => a.name === 'Кредитка')!.id;
    await call(root + '/credit/' + card, {
      planning: 'ONLY',
      start: '2026-12-01',
      mode: 'CALENDAR',
      closingDay: 18,
      paymentDay: 11,
      eligible: ['PURCHASE', 'WITHDRAW', 'TRANSFER'],
      manual: [
        { due: '2027-01-11', amount: '32200000', minimum: '550000' },
        { due: '2027-02-11', amount: '21900000', minimum: '500000' },
      ],
      rate: 0,
      revision: 0,
    });
    const path = root + '/credit/' + card + '/spend';
    const preview = await json(
      await call(path, { date: '2026-12-12', available: '2500000', confirm: false }),
      creditSpendResponseSchema,
    );
    expect(preview).toMatchObject({
      expected: '2900000',
      actual: '2500000',
      difference: '-400000',
      action: 'SPEND',
    });
    expect(preview.options).toContain('EXPENSE');
    expect(preview.options).toContain('TRANSFER');
    const before = await json(await call(''), workspaceDataSchema);
    expect(before.portfolios.find((x) => x.id === p.id)!.credits[0]!.available).toBe('2900000');
    const expense = await json(
      await call(path, {
        date: '2026-12-12',
        available: '2500000',
        kind: 'EXPENSE',
        confirm: true,
        expected: preview.expected,
      }),
      creditSpendResponseSchema,
    );
    expect(expense.id).toBeTruthy();
    let state = await json(await call(''), workspaceDataSchema);
    let portfolio = state.portfolios.find((x) => x.id === p.id)!;
    const credit = portfolio.credits[0]!;
    expect(credit).toMatchObject({ debt: '54500000', available: '2500000' });
    expect(credit.bills.find((b) => b.due === '2027-01-11')).toMatchObject({
      amount: '32600000',
      minimum: '550000',
    });
    expect(
      portfolio.rows.some((r) => r.kind === 'EXPENSE' && r.accountId === card && r.amount === '400000' && r.actual),
    ).toBe(true);
    const feePreview = await json(
      await call(path, { date: '2026-12-12', available: '2400000', confirm: false }),
      creditSpendResponseSchema,
    );
    expect(feePreview).toMatchObject({ expected: '2500000', difference: '-100000', action: 'SPEND' });
    await call(path, {
      date: '2026-12-12',
      available: '2400000',
      kind: 'FEE',
      confirm: true,
      expected: feePreview.expected,
    });
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    expect(portfolio.rows.some((r) => r.kind === 'FEE' && r.amount === '100000' && r.actual)).toBe(true);
    expect(portfolio.rows.some((r) => r.kind === 'EXPENSE' && r.amount === '100000')).toBe(false);
    const increase = await json(
      await call(path, { date: '2026-12-12', available: '2450000', confirm: false }),
      creditSpendResponseSchema,
    );
    expect(increase).toMatchObject({ expected: '2400000', difference: '50000', action: 'INCREASE' });
    expect(increase.options).toEqual(['REFUND', 'CORRECTION']);
    await call(path, {
      date: '2026-12-12',
      available: '2450000',
      kind: 'CORRECTION',
      confirm: true,
      expected: increase.expected,
    });
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    expect(portfolio.rows.some((r) => r.kind === 'ADJUST_UP' && r.amount === '50000' && r.actual)).toBe(true);
    expect(portfolio.rows.some((r) => r.kind === 'INCOME' && r.amount === '50000')).toBe(false);
    const transferPreview = await json(
      await call(path, { date: '2026-12-12', available: '2300000', confirm: false }),
      creditSpendResponseSchema,
    );
    expect(transferPreview).toMatchObject({ expected: '2450000', difference: '-150000', action: 'SPEND' });
    await call(path, {
      date: '2026-12-12',
      available: '2300000',
      kind: 'TRANSFER',
      destination: debit,
      confirm: true,
      expected: transferPreview.expected,
    });
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    expect(portfolio.rows.some((r) => r.transfer === 'WITHDRAW' && r.amount === '150000' && r.actual)).toBe(true);
  });
  test('runs the full credit card acceptance scenario', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Полный сценарий карты' }), portfolioPresentSchema);
    const root = '/' + p.id;
    for (const [name, base, balance, limit] of [
      ['Зарплатный', 'DEBIT', '2000000000', '0'],
      ['Накопительный', 'SAVINGS', '0', '0'],
      ['Кредитка', 'CREDIT', '-54100000', '57000000'],
    ] as const)
      await call(root + '/accounts', {
        name,
        typeId: p.types.find((t) => t.base === base)!.id,
        opening: '2026-12-01',
        balance,
        limit,
      });
    let state = await json(await call(''), workspaceDataSchema);
    let portfolio = state.portfolios.find((x) => x.id === p.id)!;
    const accounts = portfolio.accounts;
    const debit = accounts.find((a) => a.name === 'Зарплатный')!.id;
    const savings = accounts.find((a) => a.name === 'Накопительный')!.id;
    const card = accounts.find((a) => a.name === 'Кредитка')!.id;
    const terms = {
      planning: 'AUTO',
      source: debit,
      start: '2026-12-01',
      mode: 'CALENDAR',
      closingDay: 18,
      paymentDay: 11,
      eligible: ['TRANSFER', 'PURCHASE'],
      manual: [
        { due: '2027-01-11', amount: '32200000', minimum: '550000' },
        { due: '2027-02-11', amount: '21900000', minimum: '500000' },
      ],
      strategy: 'GRACE',
      leadDays: 1,
      rate: 100,
      minimum: '500000',
      minimumCap: 800,
      minimumStep: '10000',
      period: 'MONTH_DAY',
      monthDay: 18,
      cap: '20000000',
      paidCap: '10000000',
      applies: ['TRANSFER'],
      feeRate: 0,
      low: '0',
      high: '0',
      basis: 'EXCESS',
      interestLimit: {
        start: '2026-12-01',
        period: 'MONTH_DAY',
        monthDay: 18,
        days: 30,
        cycle: 30,
        cap: '20000000',
        applies: ['TRANSFER'],
      },
      recurringDraw: { day: 18, destination: savings },
      revision: 0,
    };
    expect((await call(root + '/credit/' + card, terms)).status).toBe(201);
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    let credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit).toMatchObject({ debt: '54100000', available: '2900000' });
    expect(credit.bills.find((b) => b.due === '2027-01-11')).toMatchObject({
      amount: '32200000',
      minimum: '550000',
    });
    expect(credit.bills.find((b) => b.due === '2027-02-11')).toMatchObject({
      amount: '21900000',
      minimum: '500000',
    });
    const planned = () => portfolio.rows.filter((r) => !r.actual);
    expect(
      planned().some((r) => r.transfer === 'REPAY' && r.date === '2027-01-10' && r.amount === '32200000'),
    ).toBe(true);
    expect(
      planned().some((r) => r.transfer === 'WITHDRAW' && r.date === '2027-01-18' && r.amount === '20000000'),
    ).toBe(true);
    expect(
      planned().some((r) => r.transfer === 'REPAY' && r.date === '2027-02-10' && r.amount === '21900000'),
    ).toBe(true);
    expect(
      planned().some((r) => r.transfer === 'WITHDRAW' && r.date === '2027-02-18' && r.amount === '20000000'),
    ).toBe(true);
    expect(
      planned().some((r) => r.transfer === 'REPAY' && r.date === '2027-03-10' && r.amount === '20000000'),
    ).toBe(true);
    await call('/transfers', {
      from: debit,
      to: card,
      amount: '32200000',
      date: '2027-01-10',
      transfer: 'REPAY',
      done: true,
    });
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit.bills.find((b) => b.due === '2027-01-11')).toMatchObject({
      paid: '32200000',
      remaining: '0',
      late: false,
    });
    const januaryDraw = portfolio.rows.find(
      (r) => !r.actual && r.transfer === 'WITHDRAW' && r.date === '2027-01-18' && r.amount === '20000000',
    )!;
    expect(
      (await call('/transfers/' + januaryDraw.group + '/confirm', { date: '2027-01-18', amount: '20000000' }))
        .status,
    ).toBe(204);
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit.bills.find((b) => b.due === '2027-03-11')).toMatchObject({ amount: '20000000' });
    expect(
      portfolio.rows.some(
        (r) => r.actual && r.transfer === 'WITHDRAW' && r.date === '2027-01-18' && r.amount === '20000000',
      ),
    ).toBe(true);
    const februaryPayment = portfolio.rows.find(
      (r) => !r.actual && r.transfer === 'REPAY' && r.date === '2027-02-10' && r.amount === '21900000',
    )!;
    expect(
      (await call('/transfers/' + februaryPayment.group + '/confirm', { date: '2027-02-10', amount: '21900000' }))
        .status,
    ).toBe(204);
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit.bills.find((b) => b.due === '2027-02-11')).toMatchObject({
      paid: '21900000',
      remaining: '0',
      late: false,
    });
    expect(
      portfolio.rows.some(
        (r) => !r.actual && r.transfer === 'WITHDRAW' && r.date === '2027-02-18' && r.amount === '20000000',
      ),
    ).toBe(true);
    expect(
      portfolio.rows.some(
        (r) => !r.actual && r.transfer === 'REPAY' && r.date === '2027-03-10' && r.amount === '20000000',
      ),
    ).toBe(true);
    const spendPath = root + '/credit/' + card + '/spend';
    const preview = await json(
      await call(spendPath, { date: '2026-12-12', available: '2500000', confirm: false }),
      creditSpendResponseSchema,
    );
    expect(preview).toMatchObject({
      expected: '2900000',
      actual: '2500000',
      difference: '-400000',
      action: 'SPEND',
    });
    expect(
      (
        await call(spendPath, {
          date: '2026-12-12',
          available: '2500000',
          kind: 'EXPENSE',
          confirm: true,
          expected: preview.expected,
        })
      ).status,
    ).toBe(201);
    state = await json(await call(''), workspaceDataSchema);
    portfolio = state.portfolios.find((x) => x.id === p.id)!;
    credit = portfolio.credits.find((c) => c.id === card)!;
    expect(credit.bills.find((b) => b.due === '2027-01-11')).toMatchObject({ amount: '32600000' });
    expect(portfolio.rows.some((r) => r.actual && r.kind === 'EXPENSE' && r.amount === '400000')).toBe(true);
    const analytics = await json(
      await call('/analytics?portfolio=' + p.id + '&from=2026-12-01&to=2026-12-31&today=2026-12-12'),
      analyticsReportSchema,
    );
    expect(analytics.stats).toMatchObject({ expense: '400000' });
  });
}
