import { randomUUID } from 'node:crypto';
import { invitationResponse, portfolioPresentSchema } from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { json } from './http';

const origin = 'http://web:8080';
const password = 'MintyFlow test fixture 2026';

export function contractTests(cookie: () => string) {
  test('contract validation preserves authentication and documented authorization precedence', async () => {
    const post = (path: string, body: object, session = cookie()) =>
      fetch(origin + '/api/portfolios' + path, {
        method: 'POST',
        headers: { cookie: session, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    // 401 важнее синтаксической валидации: без сессии невалидное тело и query не дают 400.
    expect(
      (
        await fetch(origin + '/api/portfolios', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify({ name: 123 }),
        })
      ).status,
    ).toBe(401);
    expect((await fetch(origin + '/api/portfolios/forecast?start=bad&today=bad')).status).toBe(401);

    // С валидной сессией сначала проверяется контракт (400) до доменных проверок и прав на ресурс.
    expect((await post('', { name: 123 })).status).toBe(400);
    const portfolio = await post('', { name: 'Права и контракты' });
    expect(portfolio.status).toBe(201);
    const { id } = await json(portfolio, portfolioPresentSchema);
    const { token } = await json(await post('/' + id + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `contracts-${randomUUID().slice(0, 8)}@example.test`,
        password,
        invite: token,
      }),
    });
    expect(registered.status).toBe(201);
    const viewer = registered.headers.get('set-cookie')!.split(';')[0];

    expect((await post('/' + id + '/categories', { name: 123 }, viewer)).status).toBe(400);
    expect((await post('/' + id + '/categories', { name: 'Чужая категория' }, viewer)).status).toBe(403);
    // Единственное исключение: permissive-схема batch пропускает неполное тело, чтобы зритель получил 403.
    expect((await post('/' + id + '/operations/batch', { items: [{ id }], action: 'CANCEL' }, viewer)).status).toBe(
      403,
    );
    expect((await post('/' + id + '/operations/batch', { action: 'UNKNOWN', items: [] })).status).toBe(400);
  });
}
