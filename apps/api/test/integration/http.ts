function baseUrl(name: string, fallback: string) {
  return (process.env[name] || fallback).replace(/\/+$/, '');
}

export const origin = baseUrl('MINTYFLOW_TEST_ORIGIN', 'http://web:8080');
export const internalOrigin = baseUrl('MINTYFLOW_INTERNAL_ORIGIN', 'http://api:3000');

export type JsonSchema<T> = {
  parse(value: unknown): T;
};

export function sessionCookie(response: Response) {
  const cookie = /(?:^|,\s*)(mintyflow_session=[^;,]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1];
  if (!cookie) throw new Error('В ответе нет сессионной cookie');
  return cookie;
}

export function api(cookie: string, path = '', body?: object) {
  return fetch(origin + '/api/portfolios' + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function post(path: string, body: object, cookie = '', requestOrigin = origin) {
  return fetch(origin + path, {
    method: 'POST',
    headers: { origin: requestOrigin, 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

export async function json<T>(response: Response, schema: JsonSchema<T>): Promise<T> {
  const value = (await response.json()) as unknown;
  return schema.parse(value);
}

export async function jsonObject(response: Response): Promise<Record<string, unknown>> {
  const value = (await response.json()) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Expected a JSON object');
  }
  return { ...value };
}
