import { test, expect } from 'vitest';
import { loanSchedule, kopeks, parseDateOnly } from '@mintyflow/core';
import {
  loanImpactSchema,
  loanPlanSchema,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { api, json } from './http';

// This runs in the isolated API suite. Record timings without machine-dependent CI thresholds.
export function loanLoadTests(cookie: () => string) {
  test.each([360, 1200])(
    'loan load: %i months, parallel previews, competing writes and reads',
    async (months) => {
      const times: Record<string, number[]> = {};
      async function measure<T>(name: string, task: () => Promise<T>) {
        const start = performance.now();
        const result = await task();
        (times[name] ??= []).push(Math.round(performance.now() - start));
        return result;
      }
      async function burst<T>(task: () => Promise<T>) {
        const results: T[] = [];
        for (let i = 0; i < 5; i++) results.push(...(await Promise.all(Array.from({ length: 4 }, task))));
        return results;
      }
      const call = (path: string, data?: object) => api(cookie(), path, data);
      const portfolio = await json(await call('', { name: 'Длинный график ' + months }), portfolioPresentSchema);
      const root = '/' + portfolio.id;
      const today = '2026-12-12';
      const workspace = async () =>
        (await json(await call('?date=' + today + '&today=' + today), workspaceDataSchema)).portfolios.find(
          (p) => p.id === portfolio.id,
        )!;
      const total = BigInt(months) * 1000000n;
      for (const base of ['CASH', 'LOAN']) {
        const typeId = portfolio.types.find((t) => t.base === base)!.id;
        expect(
          (
            await call(root + '/accounts', {
              name: base,
              opening: today,
              typeId,
              balance: String(base === 'CASH' ? total : -total),
            })
          ).ok,
        ).toBe(true);
      }
      const accounts = (await workspace()).accounts;
      const sourceId = accounts.find((a) => a.name === 'CASH')!.id;
      const path = root + '/loans/' + accounts.find((a) => a.name === 'LOAN')!.id;
      const started = performance.now();
      const rows = loanSchedule({
        principal: kopeks(total),
        method: months === 360 ? 'ANNUITY' : 'DIFFERENTIAL',
        annual: 900,
        start: parseDateOnly(today),
        firstDue: parseDateOnly('2027-01-12'),
        months,
      }).map((r) => ({
        due: r.due,
        principal: String(r.principal),
        interest: String(r.interest),
        fee: '10000',
        pinned: false,
      }));
      times.calculate = [Math.round(performance.now() - started)];
      expect(rows.reduce((sum, r) => sum + BigInt(r.principal), 0n)).toBe(total);
      const input = { revision: 0, sourceId, reason: 'Проверка длинного графика', rows };
      if (months === 1200) {
        expect(Buffer.byteLength(JSON.stringify(input))).toBeGreaterThan(100 * 1024);
        expect((await call(root + '/accounts', input)).status).toBe(413);
        expect((await call(path + '/preview', { ...input, reason: 'x'.repeat(512 * 1024) })).status).toBe(413);
      }
      const preview = () =>
        measure('preview', async () => {
          const response = await call(path + '/preview', input);
          expect(response.status).toBe(200);
          return json(response, loanImpactSchema);
        });
      const previews = await burst(preview);
      for (const result of previews)
        expect(result).toMatchObject({ created: 36, updated: 0, removed: 0, token: previews[0]!.token });
      expect((await workspace()).rows).toHaveLength(0);
      const applied = await Promise.all(
        previews
          .slice(0, 2)
          .map(({ token }) =>
            measure('apply', async () => (await call(path + '/apply', { ...input, token })).status),
          ),
      );
      expect(applied.sort()).toEqual([204, 409]);
      const read = () => measure('read', async () => json(await call(path), loanPlanSchema));
      const views = await burst(read);
      for (const view of views) {
        expect(view.revision).toBe(1);
        expect(view.history).toHaveLength(1);
        expect(view.rows).toHaveLength(months);
        expect(view.rows.at(-1)).toMatchObject(rows.at(-1)!);
      }
      const journal = await measure('workspace', workspace);
      expect(journal.rows).toHaveLength(36);
      expect(new Set(journal.rows.map((r) => r.group)).size).toBe(36);
      console.log(
        'loan-load (ms)',
        JSON.stringify({
          months,
          bytes: Buffer.byteLength(JSON.stringify(input)),
          timings: Object.fromEntries(
            Object.entries(times).map(([name, samples]) => {
              samples.sort((a, b) => a - b);
              return [
                name,
                {
                  n: samples.length,
                  median: samples[Math.ceil(samples.length / 2) - 1],
                  p95: samples[Math.ceil(samples.length * 0.95) - 1],
                  max: samples.at(-1),
                },
              ];
            }),
          ),
        }),
      );
    },
    30000,
  );
}
