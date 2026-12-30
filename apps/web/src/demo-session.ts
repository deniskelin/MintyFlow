import { demoSessionSchema, type DemoSession } from './contracts';

type LockManager = {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
};

async function withDemoLock<T>(callback: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks?.request) return locks.request('mintyflow-demo-transition', callback);
  return callback();
}

async function failure(response: Response) {
  const payload: unknown = await response.json().catch(() => null);
  if (payload && typeof payload === 'object' && 'message' in payload && typeof payload.message === 'string')
    return new Error(payload.message);
  return new Error('Не удалось выполнить действие демо.');
}

export async function fetchDemoSession(): Promise<DemoSession> {
  const response = await fetch('/api/demo/session', { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Не удалось проверить демо-сессию.');
  return demoSessionSchema.parse(await response.json());
}

export async function startDemoSession() {
  await withDemoLock(async () => {
    const response = await fetch('/api/demo/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw await failure(response);
  });
  window.location.assign('/');
}

export async function resetDemoSession(expectedSessionId: string) {
  await withDemoLock(async () => {
    const response = await fetch('/api/demo/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedSessionId }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw await failure(response);
  });
  window.location.assign('/');
}

export async function endDemoSession(expectedSessionId: string) {
  await withDemoLock(async () => {
    const response = await fetch('/api/demo/end', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedSessionId }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok && response.status !== 401) throw await failure(response);
  });
  window.location.assign('/');
}
