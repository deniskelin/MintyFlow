import {
  idResponse,
  planSnapshotSchema,
  portfolioPresentSchema,
  snapshotCompareSchema,
  snapshotListSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json } from './http';

export function snapshotTests(cookie: () => string) {
  test('snapshots freeze plan and forecast, compare months, and attribute changes', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const portfolio = await json(await call('', { name: 'Снимки' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const typeId = (base: string) => portfolio.types.find((t) => t.base === base)!.id;
    await call(root + '/accounts', {
      name: 'Дебет',
      typeId: typeId('DEBIT'),
      opening: '2026-12-01',
      balance: '10000000',
      limit: '0',
    });
    const state = await json(await call('?date=2026-12-10&today=2026-12-10'), workspaceDataSchema);
    const account = state.portfolios.find((p) => p.id === portfolio.id)!.accounts[0]!.id;
    const created = await json(
      await call(root + '/operations', {
        kind: 'EXPENSE',
        amount: '3000000',
        date: '2026-12-20',
        accountId: account,
        name: 'Еда',
      }),
      idResponse,
    );

    const snapshots = root + '/snapshots';
    const createdSnapshot = await call(snapshots, { name: 'Начало', today: '2026-12-05' });
    expect(createdSnapshot.status).toBe(201);
    const snapshot = await json(createdSnapshot, planSnapshotSchema);
    expect(snapshot).toMatchObject({ portfolioId: portfolio.id, name: 'Начало', asOf: '2026-12-05' });
    expect(snapshot.through > snapshot.asOf).toBe(true);
    const unnamedResponse = await call(snapshots, { name: ' ', today: '2026-12-05' });
    expect(unnamedResponse.status).toBe(201);
    const unnamed = await json(unnamedResponse, planSnapshotSchema);
    expect(unnamed.name).toBe('Снимок на 2026-12-05');
    expect((await call(snapshots, { name: 'x'.repeat(81), today: '2026-12-05' })).status).toBe(400);
    expect((await call(snapshots, { today: 'not-a-date' })).status).toBe(400);
    expect((await call(snapshots + '/' + snapshot.id + '/remove', {})).status).toBe(204);
    expect((await call(snapshots + '/' + unnamed.id + '/remove', {})).status).toBe(204);
    const again = await json(await call(snapshots, { name: 'Начало', today: '2026-12-05' }), planSnapshotSchema);
    expect(await json(await call(snapshots), snapshotListSchema)).toEqual([again]);

    const compare = async (today = '2026-12-10', horizon = '12') =>
      await json(
        await call(snapshots + '/' + again.id + '/compare?today=' + today + '&horizon=' + horizon),
        snapshotCompareSchema,
      );
    const unchanged = await compare();
    expect(unchanged).toMatchObject({
      snapshot: { id: again.id },
      today: '2026-12-10',
      through: '2027-11-30',
      summary: {
        snapshotFreeToday: '10000000',
        currentFreeToday: '10000000',
        baseline: '0',
        totalDelta: '0',
      },
      changes: [],
    });
    expect(unchanged.points[0]).toMatchObject({
      date: '2026-12-31',
      snapshotFree: '7000000',
      currentFree: '7000000',
      delta: '0',
    });
    expect(unchanged.points).toHaveLength(12);
    expect((await compare('2026-12-10', '24')).points).toHaveLength(24);
    expect((await compare('2026-12-10', '36')).points).toHaveLength(36);
    expect((await call(snapshots + '/' + again.id + '/compare?today=2026-12-10&horizon=6')).status).toBe(400);
    expect((await call(snapshots + '/' + again.id + '/compare?today=2026-12-04&horizon=12')).status).toBe(400);
    expect((await call(snapshots + '/' + again.id + '/compare?today=2030-01-01&horizon=12')).status).toBe(400);

    const extra = await json(
      await call(root + '/operations', {
        kind: 'EXPENSE',
        amount: '500000',
        date: '2026-12-25',
        accountId: account,
        name: 'Такси',
      }),
      idResponse,
    );
    const after = await compare();
    expect(after).toMatchObject({ summary: { baseline: '0', totalDelta: '-500000' } });
    expect(after.points.at(-1)).toMatchObject({ date: '2027-11-30', currentFree: '6500000', delta: '-500000' });
    expect(after.changes).toEqual([
      {
        kind: 'ADDED',
        operationId: extra.id,
        name: 'Такси',
        date: '2026-12-25',
        impact: '-500000',
        beforeFlow: null,
        afterFlow: '-500000',
      },
    ]);
    const withExtra = await json(
      await call(snapshots, { name: 'С такси', today: '2026-12-10' }),
      planSnapshotSchema,
    );

    // Подтверждение на другую сумму и дату заменяет плановый поток фактическим.
    expect(
      (
        await call(root + '/operations/' + created.id + '/confirm', {
          accountId: account,
          amount: '2500000',
          date: '2026-12-22',
          remainder: 'FINISH',
        })
      ).ok,
    ).toBe(true);
    const confirmed = await compare();
    expect(confirmed.summary.totalDelta).toBe('0');
    expect(confirmed.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'CHANGED', operationId: created.id, impact: '500000', date: '2026-12-20' }),
      ]),
    );
    const sum = confirmed.changes.reduce(
      (total, change) => total + BigInt(change.impact),
      BigInt(confirmed.summary.baseline),
    );
    expect(sum.toString()).toBe(confirmed.summary.totalDelta);

    // Отмена плана, который был на снимке, отражается как удалённый поток.
    await call(root + '/operations/' + extra.id + '/cancel', {});
    const removed = await json(
      await call(snapshots + '/' + withExtra.id + '/compare?today=2026-12-10&horizon=12'),
      snapshotCompareSchema,
    );
    expect(removed.changes.find((change) => change.operationId === extra.id)).toMatchObject({
      kind: 'REMOVED',
      impact: '500000',
    });
    expect(
      removed.changes.reduce((total, change) => total + BigInt(change.impact), BigInt(removed.summary.baseline)),
    ).toBe(BigInt(removed.summary.totalDelta));

    // Недоступный портфель и чужой снимок не раскрываются.
    expect((await call(snapshots + '/' + again.id + '/remove', {})).status).toBe(204);
    expect((await call(snapshots + '/' + withExtra.id + '/remove', {})).status).toBe(204);
    expect(await json(await call(snapshots), snapshotListSchema)).toEqual([]);
    expect((await call(snapshots + '/' + again.id + '/remove', {})).status).toBe(404);
  });
}
