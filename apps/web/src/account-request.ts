import type { ResponseSchema } from './api';

export class AccountRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AccountRequestError';
  }
}

export async function accountRequest<T>(path: string, schema: ResponseSchema<T>, data?: object): Promise<T>;
export async function accountRequest(path: string, schema: null, data?: object): Promise<undefined>;
export async function accountRequest<T>(
  path: string,
  schema: ResponseSchema<T> | null,
  data?: object,
): Promise<T | undefined> {
  const response = await fetch('/api/auth/' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    ...(data ? { body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    let message = '';
    try {
      const body: unknown = await response.json();
      if (body && typeof body === 'object' && 'message' in body) {
        const raw = (body as { message?: unknown }).message;
        message = Array.isArray(raw) ? raw.join(' ') : typeof raw === 'string' ? raw : '';
      }
    } catch {
      /* Ответ без JSON. */
    }
    throw new AccountRequestError(response.status, message);
  }
  if (response.status === 204) return undefined;
  const payload: unknown = await response.json();
  return schema ? schema.parse(payload) : undefined;
}
