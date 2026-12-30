import { afterEach, expect, test, vi } from 'vitest';
import { cardId } from './channel-connections-card';
import { command, connections } from './channel-connections-api';
import { NotificationError } from './notification-preferences';

const id = '11111111-1111-4111-8111-111111111111';
afterEach(() => vi.unstubAllGlobals());
test('Ссылка допускает только один идентификатор без адреса источника', () => {
  expect(cardId('#card=' + id)).toBe(id);
  for (const value of [
    '',
    '#card=../settings',
    '#card=' + id + '&card=' + id,
    '#card=' + id + '?url=https://example.org',
    '#card=' + id + '%2f',
  ])
    expect(cardId(value)).toBeUndefined();
});
test('Не отправляет подменённые адреса, некорректный код или команду без сети', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('navigator', { onLine: true });
  const keys = { auth: 'a'.repeat(22), p256dh: 'BA' + 'a'.repeat(85) };
  for (const endpoint of [
    'https://127.0.0.1/x',
    'https://fcm.googleapis.com.evil.test/fcm/send/a',
    'https://fcm.googleapis.com@evil.test/fcm/send/a',
    'https://fcm.googleapis.com/fcm/send/a?token=x',
  ]) {
    await expect(command({ action: 'connectPush', subscription: { endpoint, keys } })).rejects.toThrow('channel');
  }
  await expect(command({ action: 'confirmEmail', code: '123' })).rejects.toThrow('channel');
  vi.stubGlobal('navigator', { onLine: false });
  await expect(command({ action: 'requestEmail' })).rejects.toThrow('channel');
  expect(fetch).not.toHaveBeenCalled();
});
test('Тест одного устройства передаёт только версию и идентификатор, не повторяет запрос при ошибке', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const target = { action: 'testPush', id, version: 3 } as const;
  for (const status of [409, 429, 500]) {
    fetch.mockResolvedValueOnce(new Response(null, { status }));
    await expect(command(target)).rejects.toEqual(new NotificationError(status));
  }
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenCalledWith(
    '/api/notification-channels',
    expect.objectContaining({ method: 'POST', body: JSON.stringify(target), cache: 'no-store' }),
  );
});
test('После смены адреса статус перечитывается без кэша, лишние данные отклоняются', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const verified of [true, false]) {
    fetch.mockResolvedValueOnce(
      Response.json({ email: { available: true, verified }, publicKey: null, devices: [] }),
    );
    expect((await connections()).email.verified).toBe(verified);
  }
  fetch.mockResolvedValueOnce(
    Response.json({
      email: { available: true, verified: false, address: 'private' },
      publicKey: null,
      devices: [],
    }),
  );
  await expect(connections()).rejects.toThrow();
  expect(fetch).toHaveBeenCalledWith(
    '/api/notification-channels',
    expect.objectContaining({ method: 'GET', cache: 'no-store' }),
  );
});
