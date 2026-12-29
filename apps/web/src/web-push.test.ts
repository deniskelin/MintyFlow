import { afterEach, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import swSource from '../sw.js?raw';
import { connectPush, pushPermission } from './web-push';
import { WebPushSettings, type WebPushSettingsProps } from './web-push-settings';
import { webPushRu as t } from './web-push-ru';

afterEach(() => {
  vi.unstubAllGlobals();
});

function browser() {
  const notification = { permission: 'default', requestPermission: vi.fn().mockResolvedValue('denied') };
  const keys = { auth: 'auth', p256dh: 'key' };
  const subscribe = vi
    .fn()
    .mockResolvedValue({ endpoint: 'address', toJSON: () => ({ keys, expirationTime: 123 }) });
  vi.stubGlobal('window', { isSecureContext: true, PushManager: {}, Notification: notification });
  vi.stubGlobal('Notification', notification);
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: () => Promise.resolve({ active: {}, pushManager: { subscribe } }) },
  });
  return { notification, subscribe, keys };
}

test('Различает отсутствие поддержки и отказ без повторного запроса', async () => {
  vi.stubGlobal('window', {});
  const save = vi.fn();
  expect(await connectPush('key', save)).toBe('unsupported');
  const { notification, subscribe } = browser();
  expect(pushPermission()).toBe('default');
  expect(notification.requestPermission).not.toHaveBeenCalled();
  expect(await connectPush('key', save)).toBe('denied');
  notification.permission = 'denied';
  expect(await connectPush('key', save)).toBe('denied');
  expect(notification.requestPermission).toHaveBeenCalledTimes(1);
  expect(subscribe).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

test('Передаёт только адрес и ключи подписки', async () => {
  const { notification, subscribe, keys } = browser();
  notification.permission = 'granted';
  const save = vi.fn();
  expect(await connectPush('key', save)).toBe('granted');
  expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'key' });
  expect(save).toHaveBeenCalledWith({ endpoint: 'address', keys });
  expect(notification.requestPermission).not.toHaveBeenCalled();
});

test('Список устройств доступен при запрете, офлайн запрещены изменения, при блокировке скрыты имена', () => {
  const { notification } = browser();
  notification.permission = 'denied';
  const props: WebPushSettingsProps = {
    publicKey: 'key',
    locked: false,
    offline: false,
    connect: vi.fn(),
    test: vi.fn(),
    rename: vi.fn(),
    disconnect: vi.fn(),
    devices: [
      { id: '1', name: 'Телефон', state: 'active', version: 1, current: true },
      { id: '2', name: 'Ноутбук', state: 'expired', version: 2, current: false },
    ],
  };
  const render = (changes: Partial<WebPushSettingsProps>) =>
    renderToStaticMarkup(createElement(WebPushSettings, { ...props, ...changes }));
  const html = render({});
  for (const label of ['Телефон', 'Ноутбук', t.expired, t.denied, t.rename, t.test, t.disconnect])
    expect(html).toContain(label);
  expect(render({ offline: true })).toContain('<fieldset disabled');
  expect(render({ locked: true })).not.toContain('Телефон');
  expect(notification.requestPermission).not.toHaveBeenCalled();
});

test('Worker отбрасывает посторонний текст и ссылки, открывает только центр с UUID', () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const openWindow = vi.fn().mockResolvedValue(undefined);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const start = new Function('self', 'shell', swSource) as (worker: unknown, shell: unknown) => void;
  start(
    {
      addEventListener: listeners.set.bind(listeners),
      registration: { showNotification },
      clients: { openWindow },
    },
    { version: '12345678' },
  );
  const notificationId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const waitUntil = vi.fn();
  const foreign = 'https://example.org/';
  listeners.get('push')?.({ data: { json: () => ({ notificationId, body: 'private', url: foreign }) }, waitUntil });
  expect(showNotification).toHaveBeenCalledWith('MintyFlow', {
    body: 'В MintyFlow есть важное уведомление',
    data: { notificationId },
  });
  for (const id of [notificationId, foreign]) {
    const close = vi.fn();
    listeners.get('notificationclick')?.({
      notification: { data: { notificationId: id, url: foreign }, close },
      waitUntil,
    });
    expect(close).toHaveBeenCalledOnce();
  }
  expect(openWindow.mock.calls).toEqual([['/notifications#card=' + notificationId], ['/notifications']]);
});
