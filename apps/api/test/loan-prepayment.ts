import {
  loanImpactSchema,
  loanPlanSchema,
  portfolioPresentSchema,
  prepaymentReviewSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function prepaymentTests(cookie: () => string) {
  test('prepayment compares from one snapshot, invalidates the review and replaces the plan with a single payment', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Досрочно', minimum: '80000' }), portfolioPresentSchema);
    const root = '/' + p.id,
      date = '2026-12-12';
    const state = async () =>
      (await json(await call('?date=' + date + '&today=' + date), workspaceDataSchema)).portfolios.find(
        (v) => v.id === p.id,
      )!;
    async function account(base: string, balance: string) {
      const typeId = p.types.find((t) => t.base === base)!.id;
      await call(root + '/accounts', { name: base, opening: date, typeId, balance });
      return (await state()).accounts.find((a) => a.typeId === typeId)!.id;
    }
    const sourceId = await account('CASH', '100000');
    const savings = await account('SAVINGS', '120000');
    const loan = await account('LOAN', '-120000');
    const path = root + '/loans/' + loan;
    async function plan() {
      return json(await call(path), loanPlanSchema);
    }
    const terms = {
      mode: 'quick',
      method: 'ANNUITY',
      annual: '0',
      basis: '365',
      weekend: 'KEEP',
      rounding: 'HALF_UP',
      start: date,
      amount: '1200',
      firstDue: '2027-01-12',
      months: '4',
      payment: '',
      original: '',
      issued: '',
      history: '',
      rates: '',
    };
    const proposal = {
      sourceId,
      revision: 0,
      terms,
      reason: 'График',
      rows: [1, 2, 3, 4].map((i) => ({ due: '2027-0' + i + '-12', principal: '30000', interest: '0', fee: '0' })),
    };
    const { token } = await json(await call(path + '/preview', proposal), loanImpactSchema);
    expect((await call(path + '/apply', { ...proposal, token })).status).toBe(204);
    const input = { sourceId: savings, date, amount: '60000' };
    const preview = async (data = input) =>
      json(await call(path + '/prepayment/preview', data), prepaymentReviewSchema);
    const apply = (token: string, data = input) =>
      call(path + '/prepayment/apply', { ...data, token, strategy: 'term' });
    expect((await call(path + '/prepayment/apply', { ...input, strategy: 'term' })).status).toBe(400);
    const first = await preview();
    expect((await apply(first.token, { ...input, amount: '1' })).status).toBe(409);
    const fromCash = await preview({ ...input, sourceId });
    expect(fromCash.term.free).toBe(String(BigInt(fromCash.before.free) - 60000n));
    expect(fromCash.term.gaps[0]).toBe(date);
    expect(first.term).toMatchObject({ count: 2, payment: '30000' });
    expect(first.payment).toMatchObject({ count: 4, payment: '15000' });
    expect(first.before.gaps[0]).toBe('2027-01-12');
    expect((await plan()).revision).toBe(1);
    expect((await state()).rows).toHaveLength(4);
    expect(
      (
        await call(root + '/goals', {
          name: 'Отпуск',
          targetAmount: '120000',
          targetDate: '2027-01-01',
          accountIds: [savings],
          contributions: [],
        })
      ).ok,
    ).toBe(true);
    expect((await apply(first.token)).status).toBe(409);
    const review = await preview();
    expect(review.before.goals[0]?.projected).toBe('120000');
    expect(review.term.goals[0]?.projected).toBe('60000');
    expect((await apply(review.token)).status).toBe(204);
    expect((await apply(review.token)).status).toBe(409);
    const rows = (await state()).rows;
    expect(rows).toHaveLength(3);
    const group = rows.find((r) => r.date === date)!.group;
    const confirm = () => call('/transfers/' + group + '/confirm', { date, amount: '60000' });
    expect((await confirm()).status).toBe(204);
    expect((await confirm()).status).toBe(409);
    expect((await state()).rows).toHaveLength(3);
    expect((await state()).accounts.find((a) => a.id === savings)?.balance).toBe('60000');
    const rest = { ...input, date: '2026-12-14' };
    const full = await preview(rest);
    expect(full.term.count).toBe(0);
    expect((await apply(full.token, rest)).status).toBe(204);
    expect((await state()).rows).toHaveLength(2);
    expect((await plan()).rows[0]?.locked).toBe(true);
    const final = (await state()).rows.find((r) => !r.actual)!;
    expect((await call('/transfers/' + final.group + '/confirm', { date, amount: '60000' })).status).toBe(204);
    const paid = await state();
    expect(paid.accounts.find((a) => a.id === loan)?.balance).toBe('0');
    expect(paid.rows.every((r) => r.actual)).toBe(true);
  }, 30000);
}
