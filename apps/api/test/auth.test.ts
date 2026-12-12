import { beforeAll, expect, test } from 'vitest';

const origin = 'http://web:8080';
const password = 'MintyFlow test fixture 2026';

function post(path: string, data: object, cookie = '', requestOrigin = origin) {
  return fetch(origin + '/api/auth/' + path, {
    method: 'POST',
    headers: { origin: requestOrigin, 'content-type': 'application/json', cookie },
    body: JSON.stringify(data),
  });
}

async function session(cookie = '') {
  const result = await fetch(origin + '/api/auth/session', { headers: { cookie } });
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  return result.json();
}

function sessionCookie(response: Response) {
  const cookie = response.headers.get('set-cookie')!;
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Strict');
  return cookie.split(';')[0];
}

let responses: Response[];
let admin: { email: string; isAdmin: boolean };
beforeAll(async () => {
  expect(await session()).toEqual({ user: null, registrationOpen: true });
  responses = await Promise.all(['one@example.test', 'two@example.test'].map(
    email => post('register', { email, password }),
  ));
  admin = (await responses.find(r => r.ok)!.clone().json()).user;
});

test('only one concurrent registration becomes administrator and closes public signup', async () => {
  expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
  const winner = responses.find(r => r.ok)!;
  expect(await winner.json()).toMatchObject({ user: { isAdmin: true }, registrationOpen: false });
  expect((await post('register', { email: 'third@example.test', password })).status).toBe(409);
});

test('login rejects an incorrect password without issuing a session', async () => {
  const result = await post('login', { email: admin.email, password: password + '!' });
  expect(result.status).toBe(401);
  expect(result.headers.has('set-cookie')).toBe(false);
});

test('login creates a separate session and logout revokes only its token', async () => {
  const first = sessionCookie(responses.find(r => r.ok)!);
  expect(admin).not.toHaveProperty('passwordHash');
  const result = await post('login', { email: ' ' + admin.email.toUpperCase() + ' ', password });
  expect(result.status).toBe(200);
  expect((await result.json()).user).toEqual(admin);
  const second = sessionCookie(result);
  expect(second).not.toBe(first);
  expect((await session(second)).user).toEqual(admin);
  expect((await post('logout', {}, second, 'https://other.example')).status).toBe(403);
  expect((await session(second)).user).toEqual(admin);
  const logout = await post('logout', {}, second);
  expect(logout.status).toBe(204);
  expect(logout.headers.get('set-cookie')).toMatch(/Expires=Thu, 01 Jan 1970/);
  expect(await session(second)).toMatchObject({ user: null, registrationOpen: false });
  expect((await session(first)).user).toEqual(admin);
});

test('invalid input and foreign origins are rejected', async () => {
  expect((await post('register', { email: admin.email, password: 'short' })).status).toBe(400);
  expect((await post('login', { email: 'unknown@example.test', password })).status).toBe(401);
  for (const action of ['register', 'login']) {
    expect((await post(action, { email: admin.email, password }, '', 'https://other.example')).status).toBe(403);
  }
});

test('attempts for the same normalized email are limited before password verification', async () => {
  const credentials = { email: 'limit@example.test', password };
  for (let i = 0; i < 10; i++) {
    expect((await post('login', credentials)).status).toBe(401);
  }
  const result = await post('login', { ...credentials, email: 'LIMIT@example.test' });
  expect(result.status).toBe(429);
  expect(result.headers.has('set-cookie')).toBe(false);
});
