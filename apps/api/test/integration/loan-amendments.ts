import {
  loanImpactSchema,
  loanPlanSchema,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function loanAmendmentTests(cookie: () => string) {
  test('loan amendments preserve history and atomically replace a refinanced balance', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const p = await json(await call('', { name: 'Ипотека' }), portfolioPresentSchema);
    const date = '2026-12-12';
    const at = async () =>
      (await json(await call('?date=' + date + '&today=' + date), workspaceDataSchema)).portfolios.find(
        (v) => v.id === p.id,
      )!;
    const account = async (base: string, balance: string) => {
      const typeId = p.types.find((t) => t.base === base)!.id;
      await call('/' + p.id + '/accounts', { name: base, opening: date, typeId, balance });
      return (await at()).accounts.find((a) => a.typeId === typeId)!.id;
    };
    const sourceId = await account('CASH', '1000');
    const loan = await account('LOAN', '-3000');
    const path = '/' + p.id + '/loans/' + loan;
    const rows = ['2027-01-15', '2027-02-15', '2027-03-15'].map((due) => ({
      due,
      principal: '1000',
      fee: '0',
      interest: '100',
    }));
    const view = async () => json(await call(path), loanPlanSchema);
    const preview = async (data: object) => json(await call(path + '/preview', data), loanImpactSchema);
    const apply = async (data: object, token: string) => call(path + '/apply', { ...data, token });

    const base = { rows, revision: 0, sourceId, reason: 'Банк' };
    expect((await apply(base, (await preview(base)).token)).status).toBe(204);
    const fee = { ...base, revision: 1, amendment: { kind: 'INSURANCE', effective: '2027-02-01', amount: '50' } };
    const review = await preview(fee);
    expect(review.forecast).toEqual({ before: '-2300', after: '-2350' });
    expect(review.overpayment).toBe('350');
    expect(review.schedule?.map((r) => r.fee)).toEqual(['0', '50', '0']);
    expect((await view()).history).toHaveLength(1);
    expect((await apply(fee, review.token)).status).toBe(204);
    const refinance = {
      ...base,
      revision: 2,
      amendment: {
        kind: 'REFINANCE',
        effective: '2027-02-01',
        firstDue: '2027-04-01',
        annual: 0,
        months: 2,
        method: 'ANNUITY',
        name: 'Договор Б',
      },
    };
    const impact = await preview(refinance);
    expect(impact).toMatchObject({ created: 2, removed: 2, oldOverpayment: '350', overpayment: '150' });
    const before = await view();
    await account('DEBIT', '1');
    expect((await apply(refinance, impact.token)).status).toBe(409);
    expect(await view()).toEqual(before);
    expect((await at()).rows.map((r) => r.date)).toEqual(rows.map((r) => r.due));
    expect((await apply(refinance, (await preview(refinance)).token)).status).toBe(204);
    const saved = await view();
    expect(saved.history).toHaveLength(3);
    expect(saved.history[0]?.refinancing).toMatchObject({ closed: loan, principal: '2000' });
    expect(saved.history[0]?.refinancing?.opened).not.toBe(loan);
    expect(saved.history[1]?.rows[1]?.fee).toBe('50');
    expect(saved.rows.map((r) => r.due)).toEqual(['2027-01-15', '2027-04-01', '2027-05-01']);
    expect((await at()).rows.map((r) => r.date)).toEqual(saved.rows.map((r) => r.due));
    expect(saved.rows.reduce((sum, r) => sum + BigInt(r.principal), 0n)).toBe(3000n);
    const duplicate = { ...refinance, revision: 3, amendment: { ...refinance.amendment, months: 3 } };
    const repeated = await preview(duplicate);
    expect((await apply(duplicate, repeated.token)).status).toBe(409);
    expect(await view()).toEqual(saved);
    expect((await at()).rows.map((r) => r.date)).toEqual(saved.rows.map((r) => r.due));
    const first = (await at()).rows[0]!;
    expect(
      (await call('/transfers/' + first.group + '/confirm', { date, amount: '1100', allowNegative: true })).ok,
    ).toBe(true);
    const successor = {
      ...duplicate,
      amendment: { ...duplicate.amendment, effective: '2027-03-01', name: 'Договор В' },
    };
    expect((await apply(successor, (await preview(successor)).token)).status).toBe(204);
    const final = await view();
    expect(final.history[0]?.refinancing?.closed).toBe(saved.history[0]?.refinancing?.opened);
    expect(final.rows[0]?.locked).toBe(true);
    expect((await at()).rows.filter((r) => r.actual)).toHaveLength(1);
  }, 30000);
}
