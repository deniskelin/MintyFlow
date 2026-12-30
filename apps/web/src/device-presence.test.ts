import { afterEach, expect, test, vi } from 'vitest';
import { reportDevicePresence } from './device-presence';

afterEach(() => vi.unstubAllGlobals());

test('presence heartbeat is best effort and never throws', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);

  await reportDevicePresence(true);
  const first = fetchMock.mock.calls[0]!;
  expect(first[0]).toBe('/api/auth/devices/presence');
  expect(first[1]).toMatchObject({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ online: true }),
    keepalive: true,
  });
  expect(first[1]?.signal).toBeInstanceOf(AbortSignal);

  await reportDevicePresence(false);
  const last = fetchMock.mock.calls.at(-1)!;
  expect(last[1]).toMatchObject({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ online: false }),
    keepalive: true,
  });

  fetchMock.mockRejectedValue(new Error('offline'));
  await expect(reportDevicePresence(true)).resolves.toBeUndefined();
});
