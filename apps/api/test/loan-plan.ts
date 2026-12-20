import {
  loanImpactSchema,
  loanPlanSchema,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json } from './http';

export function loanPlanTests(cookie: () => string) {
  test('loan plan is previewed, materialized once, protected against stale edits and keeps paid and pinned rows', async () => {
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
    const loan = await account('LOAN', '-360000');
    const path = '/' + p.id + '/loans/' + loan;
    const rows = Array.from({ length: 360 }, (_, i) => ({
      due: new Date(Date.UTC(2027, i, 10)).toISOString().slice(0, 10),
      principal: '1000',
      interest: '85',
      fee: '15',
      pinned: i === 1,
    }));
    const input = { sourceId, revision: 0, rows, reason: 'Переход с ручного учёта' };
    const view = async () => json(await call(path), loanPlanSchema);
    const preview = async (data: object) => json(await call(path + '/preview', data), loanImpactSchema);
    const apply = async (data: object, token: string) => call(path + '/apply', { ...data, token });
    const first = await preview(input);
    expect(first).toMatchObject({ created: 36, updated: 0, removed: 0, payment: '1100', overpayment: '36000' });
    expect(first.newGaps[0]).toBe('2027-01-10');
    expect((await at()).rows).toHaveLength(0);
    expect((await view()).revision).toBe(0);
    await account('DEBIT', '1');
    expect((await apply(input, first.token)).status).toBe(409);
    const valid = await preview(input);
    expect((await apply(input, valid.token)).status).toBe(204);
    expect((await apply(input, valid.token)).status).toBe(409);
    const saved = await view();
    expect(saved.rows).toHaveLength(360);
    expect(saved.history[0]?.revision).toBe(1);
    const plan = await at();
    expect(plan.rows).toHaveLength(36);
    const next = plan.rows.find((r) => r.date === '2027-01-10')!;
    expect(next).toMatchObject({ expense: '100', free: '-99' });
    expect(
      (await call('/transfers/' + next.group + '/confirm', { date, amount: '1000', allowNegative: true })).ok,
    ).toBe(true);
    const changed = { ...input, revision: 1, reason: 'Сверка с банком', rows: rows.slice(1) };
    changed.rows[0] = { ...changed.rows[0]!, interest: '70' };
    expect((await call(path + '/preview', changed)).status).toBe(409);
    changed.rows[0] = rows[1]!;
    changed.rows[1] = { ...changed.rows[1]!, interest: '100' };
    const impact = await preview(changed);
    expect(impact).toMatchObject({ created: 0, removed: 0, updated: 1 });
    expect((await apply(changed, impact.token)).status).toBe(204);
    const final = await view();
    expect(final.rows[0]?.locked).toBe(true);
    expect(final.rows[1]?.pinned).toBe(true);
    expect(final.history).toHaveLength(2);
    expect((await at()).rows.filter((r) => r.actual)).toHaveLength(1);
  }, 30000);
}
