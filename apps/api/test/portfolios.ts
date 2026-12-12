import { expect, test } from 'vitest';

const origin = 'http://web:8080';
export function api(cookie: string, path = '', body?: object) {
  return fetch(origin + '/api/portfolios' + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
export function portfolioTests(cookie: () => string) {
  test('onboarding is optional and creation seeds each portfolio independently', async () => {
    expect((await api('')).status).toBe(401);
    const request = (path = '', body?: object) => api(cookie(), path, body);
    expect(await (await request()).json()).toMatchObject({ onboarded: false, portfolios: [] });
    expect((await request('/skip', {})).ok).toBe(true);
    expect(await (await request()).json()).toMatchObject({ onboarded: true, portfolios: [] });
    const settings = { name: 'Семья', color: '#059669', minimum: '12345678901234567' };
    const first = await (await request('', settings)).json();
    expect(first).toMatchObject({ ...settings, role: 'OWNER' });
    expect(first.categories.length).toBeGreaterThan(2);
    const other = await (await request('', { name: 'Личное' })).json();
    expect(other.minimum).toBe('0');
    const category = first.categories[0];
    expect(other.categories[0].id).not.toBe(category.id);
    const path = '/' + first.id;
    expect((await request(path + '/settings', { ...settings, minimum: '-1' })).status).toBe(400);
    expect((await request(path + '/settings', { ...settings, name: 'Дом', minimum: '1250' })).ok).toBe(true);
    expect((await request(path + '/categories', { name: '  ' })).status).toBe(400);
    expect((await request(path + '/categories', { name: '  Сад  ' })).ok).toBe(true);
    expect((await request(path + '/categories', { name: 'сад' })).status).toBe(409);
    expect((await request('/' + other.id + '/categories/' + category.id, { name: 'Дача' })).status).toBe(404);
    expect((await request(path + '/categories/' + category.id, { name: 'Дача', archived: true })).ok).toBe(true);
    const result = await request();
    expect(result.headers.get('cache-control')).toBe('no-store');
    const { portfolios } = await result.json();
    expect(portfolios[1]).toEqual(other);
    expect(portfolios[0]).toMatchObject({ name: 'Дом', minimum: '1250' });
    expect(portfolios[0].categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Дача', archived: true }),
        expect.objectContaining({ name: 'Сад' }),
      ]),
    );
  });
}
