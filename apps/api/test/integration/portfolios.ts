import { portfolioPresentSchema, workspaceDataSchema } from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json } from './http';

export function portfolioTests(cookie: () => string) {
  test('onboarding is optional and creation seeds each portfolio independently', async () => {
    expect((await api('')).status).toBe(401);
    const request = (path = '', body?: object) => api(cookie(), path, body);
    expect(await json(await request(), workspaceDataSchema)).toMatchObject({ onboarded: false, portfolios: [] });
    const skips = await Promise.all([request('/skip', {}), request('/skip', {})]);
    expect(skips.map((r) => r.status)).toEqual([204, 204]);
    expect(await json(await request(), workspaceDataSchema)).toMatchObject({
      onboarded: true,
      intro: { status: 'skipped' },
      portfolios: [{ name: 'Личный', accounts: [], rows: [] }],
    });
    const settings = { name: 'Семья', color: '#059669', icon: 'home', minimum: '12345678901234567' };
    const first = await json(await request('', settings), portfolioPresentSchema);
    expect(first).toMatchObject({ ...settings, role: 'OWNER' });
    expect(first.categories.length).toBeGreaterThan(2);
    const other = await json(await request('', { name: 'Личное' }), portfolioPresentSchema);
    expect(other.icon).toBe('wallet');
    expect(other.minimum).toBe('0');
    const category = first.categories[0]!;
    expect(other.categories[0]!.id).not.toBe(category.id);
    const path = '/' + first.id;
    expect((await request(path + '/settings', { ...settings, minimum: '-1' })).status).toBe(400);
    expect((await request(path + '/settings', { ...settings, icon: 'invalid' })).status).toBe(400);
    expect(
      (
        await request(path + '/settings', {
          ...settings,
          icon: 'star',
          color: '#124abc',
          name: 'Дом',
          minimum: '1250',
        })
      ).ok,
    ).toBe(true);
    expect((await request(path + '/categories', { name: '  ' })).status).toBe(400);
    expect((await request(path + '/categories', { name: 'Сад', color: 'red' })).status).toBe(400);
    expect((await request(path + '/categories', { name: 'Сад', icon: 'unknown' })).status).toBe(400);
    expect(
      (await request(path + '/categories', { name: '  Сад  ', icon: 'lucide:Flower', color: '#059669' })).ok,
    ).toBe(true);
    expect((await request(path + '/categories', { name: 'сад' })).status).toBe(409);
    expect((await request('/' + other.id + '/categories/' + category.id, { name: 'Дача' })).status).toBe(404);
    expect((await request(path + '/categories/' + category.id, { name: 'Дача', archived: true })).ok).toBe(true);
    const result = await request();
    expect(result.headers.get('cache-control')).toBe('no-store');
    const {
      portfolios: [, ...portfolios],
    } = await json(result, workspaceDataSchema);
    expect(portfolios[1]).toEqual(other);
    expect(portfolios[0]).toMatchObject({ icon: 'star', color: '#124abc', name: 'Дом', minimum: '1250' });
    expect(portfolios[0]!.categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Дача', archived: true }),
        expect.objectContaining({ name: 'Сад', icon: 'lucide:Flower', color: '#059669' }),
      ]),
    );
  });
}
