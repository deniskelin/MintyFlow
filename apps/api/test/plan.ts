import { test, expect } from 'vitest';
import { api } from './portfolios';

export function planTests(cookie: () => string) {
  test('writes materialize the plan and reads stay pure', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const portfolio = await (await call('', { name: 'План на записи' })).json();
    const root = '/' + portfolio.id;
    const history = async () => (await call(root + '/operations/history')).json();

    const { id: seriesId } = await (
      await call(root + '/series', {
        name: 'Аренда',
        kind: 'EXPENSE',
        amount: '10000',
        schedule: { unit: 'MONTH', start: '2026-12-15' },
      })
    ).json();
    const occurrences = (await history()).filter((o: { name: string }) => o.name === 'Аренда');
    expect(occurrences.length).toBeGreaterThan(12);
    expect(occurrences.some((o: { due: string }) => o.due === '2026-12-15')).toBe(true);

    const state = () => call('?date=2026-12-12&today=2026-12-12').then((response: Response) => response.json());
    const historyBeforeRead = await history();
    const firstRead = await state();
    expect(await history()).toEqual(historyBeforeRead);
    expect(await state()).toEqual(firstRead);

    const typeId = (base: string) => portfolio.types.find((t: { base: string }) => t.base === base).id as string;
    expect(
      (
        await call(root + '/accounts', {
          name: 'Дебет',
          typeId: typeId('DEBIT'),
          opening: '2026-12-01',
          balance: '30000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(root + '/accounts', {
          name: 'Карта',
          typeId: typeId('CREDIT'),
          opening: '2026-12-01',
          balance: '-10000000',
          limit: '10000000',
        })
      ).ok,
    ).toBe(true);
    const afterAccounts = (await state()).portfolios.find((p: { id: string }) => p.id === portfolio.id).accounts;
    const debit = afterAccounts.find((a: { name: string }) => a.name === 'Дебет');
    const card = afterAccounts.find((a: { name: string }) => a.name === 'Карта');

    expect(
      (
        await call(root + '/credit/' + card.id, {
          revision: 0,
          source: debit.id,
          start: '2026-12-01',
          manual: [{ due: '2026-12-25', amount: '1000000' }],
        })
      ).status,
    ).toBe(201);
    const repay = (await history()).filter(
      (o: { transfer: string; group: string | null }) => o.transfer === 'REPAY' && o.group,
    );
    expect(repay).toHaveLength(2);
    expect(
      repay.every((o: { amount: string; due: string }) => o.amount === '1000000' && o.due === '2026-12-25'),
    ).toBe(true);

    const changed = await call(root + '/series/' + seriesId + '/change', {
      revision: 1,
      scope: 'ONE',
      action: 'EDIT',
      slot: '2027-01-15',
      amount: '20000',
    });
    expect(changed.status).toBe(201);
    expect((await changed.json()).revision).toBe(2);
    const edited = (await history()).filter((o: { name: string }) => o.name === 'Аренда');
    expect(edited.find((o: { due: string }) => o.due === '2027-01-15').amount).toBe('20000');

    const conflict = await call(root + '/series/' + seriesId + '/change', {
      revision: 1,
      scope: 'ONE',
      action: 'EDIT',
      slot: '2027-02-15',
      amount: '30000',
    });
    expect(conflict.status).toBe(409);
    expect((await history()).filter((o: { name: string }) => o.name === 'Аренда')).toEqual(edited);
  });

  test('a cross-portfolio transfer actualizes the target credit plan without a read', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const sourcePortfolio = await (await call('', { name: 'Источник перевода' })).json();
    const targetPortfolio = await (await call('', { name: 'Получатель перевода' })).json();
    const sourceRoot = '/' + sourcePortfolio.id;
    const targetRoot = '/' + targetPortfolio.id;
    const typeId = (p: { types: { id: string; base: string }[] }, base: string) =>
      p.types.find((t) => t.base === base).id;
    expect(
      (
        await call(sourceRoot + '/accounts', {
          name: 'Дебет источника',
          typeId: typeId(sourcePortfolio, 'DEBIT'),
          opening: '2026-12-01',
          balance: '30000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(targetRoot + '/accounts', {
          name: 'Дебет получателя',
          typeId: typeId(targetPortfolio, 'DEBIT'),
          opening: '2026-12-01',
          balance: '30000000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(targetRoot + '/accounts', {
          name: 'Карта получателя',
          typeId: typeId(targetPortfolio, 'CREDIT'),
          opening: '2026-12-01',
          balance: '-10000000',
          limit: '10000000',
        })
      ).ok,
    ).toBe(true);
    const state = await (await call('?date=2026-12-12&today=2026-12-12')).json();
    const accounts = (base: string, name: string) =>
      state.portfolios
        .find((p: { id: string }) => p.id === base)
        .accounts.find((a: { name: string }) => a.name === name);
    const sourceDebit = accounts(sourcePortfolio.id, 'Дебет источника');
    const targetDebit = accounts(targetPortfolio.id, 'Дебет получателя');
    const targetCard = accounts(targetPortfolio.id, 'Карта получателя');
    expect(
      (
        await call(targetRoot + '/credit/' + targetCard.id, {
          revision: 0,
          source: targetDebit.id,
          start: '2026-12-01',
          manual: [{ due: '2026-12-25', amount: '1000000' }],
        })
      ).status,
    ).toBe(201);
    const history = async () => (await call(targetRoot + '/operations/history')).json();
    const autoRepayment = async () =>
      (await history()).find(
        (o: { accountId: string; transfer: string; due: string }) =>
          o.accountId === targetCard.id && o.transfer === 'REPAY' && o.due === '2026-12-25',
      );
    expect((await autoRepayment()).amount).toBe('1000000');

    expect(
      (
        await call('/transfers', {
          from: sourceDebit.id,
          to: targetCard.id,
          amount: '400000',
          date: '2026-12-10',
          transfer: 'REPAY',
          done: true,
        })
      ).status,
    ).toBe(201);
    expect((await autoRepayment()).amount).toBe('600000');
  });
}
