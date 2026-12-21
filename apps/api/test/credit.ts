import { portfolioPresentSchema, statementComparisonSchema, workspaceDataSchema } from '@mintyflow/contracts';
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
}
