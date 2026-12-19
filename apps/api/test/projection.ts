import { portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json } from './http';

export function projectionTests(cookie: () => string) {
  test('projection slice returns one portfolio matching workspace projection', async () => {
    const c = cookie();
    const created = await json(await api(c, '', { name: 'Проекция' }), portfolioPresentSchema);
    const projection = await json(
      await api(c, '/' + created.id + '/projection?date=2026-12-12&today=2026-12-12'),
      portfolioPresentSchema,
    );
    expect(projection).toEqual(created);
    const workspace = await json(await api(c, '?date=2026-12-12&today=2026-12-12'), workspaceDataSchema);
    expect(projection).toEqual(workspace.portfolios.find((item) => item.id === created.id));
  });
}
