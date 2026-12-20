import { expect, test } from 'vitest';
import {
  LAST_SERVER_VERSION_KEY,
  checkHealth,
  detectAppMode,
  formatLatency,
  readLastServerVersion,
} from './system-info';

function memoryStorage(initial?: Record<string, string>) {
  const data = new Map(Object.entries(initial ?? {}));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function elapsedSequence(values: number[]) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)] ?? 0;
}

test('online health returns backend version, latency and remembers it', async () => {
  const storage = memoryStorage();
  const result = await checkHealth({
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ status: 'ok', database: 'ok', version: '1.17.1' }), { status: 200 }),
      ),
    elapsed: elapsedSequence([10, 52]),
    now: () => 1000,
    storage,
  });
  expect(result).toEqual({
    status: 'online',
    serverVersion: '1.17.1',
    lastKnownVersion: '1.17.1',
    latencyMs: 42,
    checkedAt: 1000,
  });
  expect(readLastServerVersion(storage)).toBe('1.17.1');
});

test('database failure keeps server version from the 503 response', async () => {
  const storage = memoryStorage();
  const result = await checkHealth({
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ status: 'unavailable', database: 'error', version: '1.17.1' }), {
          status: 503,
        }),
      ),
    elapsed: elapsedSequence([0, 12]),
    now: () => 2000,
    storage,
  });
  expect(result).toEqual({
    status: 'db-down',
    serverVersion: '1.17.1',
    lastKnownVersion: '1.17.1',
    latencyMs: 12,
    checkedAt: 2000,
  });
});

test('503 from an older server without version still reports database failure', async () => {
  const storage = memoryStorage();
  const result = await checkHealth({
    fetch: () =>
      Promise.resolve(new Response(JSON.stringify({ status: 'unavailable', database: 'error' }), { status: 503 })),
    elapsed: elapsedSequence([0, 5]),
    now: () => 5000,
    storage,
  });
  expect(result).toEqual({ status: 'db-down', latencyMs: 5, checkedAt: 5000 });
});

test('network failure reports the last known backend version from cache', async () => {
  const storage = memoryStorage({ [LAST_SERVER_VERSION_KEY]: '1.16.0' });
  const result = await checkHealth({
    fetch: () => Promise.reject(new Error('offline')),
    now: () => 3000,
    storage,
  });
  expect(result).toEqual({ status: 'api-down', lastKnownVersion: '1.16.0', checkedAt: 3000 });
});

test('invalid health payload is treated as unavailable API', async () => {
  const storage = memoryStorage({ [LAST_SERVER_VERSION_KEY]: '1.15.6' });
  const result = await checkHealth({
    fetch: () => Promise.resolve(new Response('<html>bad gateway</html>', { status: 502 })),
    now: () => 4000,
    storage,
  });
  expect(result).toEqual({ status: 'api-down', lastKnownVersion: '1.15.6', checkedAt: 4000 });
});

test('formats latency and detects app mode', () => {
  expect(formatLatency(42)).toBe('42 мс');
  expect(formatLatency(1500)).toBe('1,5 с');
  expect(detectAppMode({ telegram: true, standalone: true })).toBe('telegram');
  expect(detectAppMode({ telegram: false, standalone: true })).toBe('pwa');
  expect(detectAppMode({ telegram: false, standalone: false })).toBe('browser');
});
