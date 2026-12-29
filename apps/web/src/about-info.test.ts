import { expect, test } from 'vitest';
import {
  INFO_CHECKING,
  INFO_UNKNOWN,
  detectBrowser,
  detectDeviceClass,
  formatApiStatus,
  formatInfoLatency,
  formatInfoRows,
  formatInfoTime,
  prepareSupportCopy,
  prepareSupportDetails,
  prepareSystemStatus,
  prepareTechnicalDiagnostics,
} from './about-info';

const CHECKED_AT = Date.UTC(2026, 11, 29, 10, 5, 0);
const LAST_SYNC_AT = Date.UTC(2026, 11, 28, 22, 15, 30);

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0';
const SAFARI_MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15';
const SAFARI_IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const EDGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91';
const EDGE_ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.2210.126';
const EDGE_IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/120.0.2210.126 Mobile/15E148 Safari/605.1.15';
const OPERA_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36 OPR/105.0.0.0';
const OPERA_IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/16.0.14 Mobile/15E148 Safari/605.1.15';
const YANDEX_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 YaBrowser/23.11.0.0 Yowser/2.5 Safari/537.36';
const ANDROID_WEBVIEW_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.144 Mobile Safari/537.36';
const TELEGRAM_ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 13; SM-S918B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 Telegram-Android/10.2.0';
const TELEGRAM_IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IOS_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/122.0.6261.89 Mobile/15E148 Safari/604.1';
const IOS_FIREFOX_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/122.0 Mobile/15E148 Safari/605.1.15';

const ANDROID_PHONE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET_UA =
  'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

test('formats latency, time and api status safely', () => {
  expect(formatInfoLatency(42)).toBe('42 мс');
  expect(formatInfoLatency(1500)).toBe('1,5 с');
  expect(formatInfoLatency(undefined)).toBe(INFO_UNKNOWN);
  expect(formatInfoLatency(-1)).toBe(INFO_UNKNOWN);
  expect(formatInfoTime(CHECKED_AT, 'UTC')).toMatch(/29\.12\.2026/);
  expect(formatInfoTime(CHECKED_AT, 'UTC')).toMatch(/10:05:00/);
  expect(formatInfoTime(undefined, 'UTC')).toBe(INFO_UNKNOWN);
  expect(formatInfoTime(0, 'UTC')).toBe(INFO_UNKNOWN);
  expect(formatInfoTime(CHECKED_AT, 'Некорректный пояс?token=1')).toMatch(/29\.12\.2026/);
  expect(formatApiStatus('online')).toBe('Доступен');
  expect(formatApiStatus('db-down')).toBe('Доступен');
  expect(formatApiStatus('api-down')).toBe('Нет связи');
  expect(formatApiStatus('checking')).toBe(INFO_CHECKING);
  expect(formatApiStatus(undefined)).toBe(INFO_UNKNOWN);
});

test('system status rows keep order and show fresh values', () => {
  const rows = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: {
      status: 'online',
      serverVersion: '2.28.0',
      lastKnownVersion: '2.28.0',
      latencyMs: 42,
      checkedAt: CHECKED_AT,
    },
    timeZone: 'UTC',
  });
  expect(rows.map((row) => row.key)).toEqual([
    'clientVersion',
    'serverVersion',
    'clientState',
    'apiState',
    'databaseState',
    'responseTime',
    'checkedAt',
  ]);
  expect(rows.map((row) => row.label)).toEqual([
    'Версия клиента',
    'Версия сервера',
    'Состояние клиента',
    'Состояние сервера (API)',
    'Состояние PostgreSQL',
    'Время ответа сервера',
    'Время последней проверки',
  ]);
  expect(rows.map((row) => row.value)).toEqual([
    '2.28.0',
    '2.28.0',
    'Доступен',
    'Доступен',
    'Доступен',
    '42 мс',
    formatInfoTime(CHECKED_AT, 'UTC'),
  ]);
});

test('first system check shows checking for dependent values without warning', () => {
  const rows = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'checking' },
    timeZone: 'UTC',
  });
  expect(rows.map((row) => row.key)).toEqual([
    'clientVersion',
    'serverVersion',
    'clientState',
    'apiState',
    'databaseState',
    'responseTime',
    'checkedAt',
  ]);
  expect(rows.map((row) => row.value)).toEqual([
    '2.28.0',
    INFO_CHECKING,
    'Доступен',
    INFO_CHECKING,
    INFO_CHECKING,
    INFO_CHECKING,
    INFO_CHECKING,
  ]);
});

test('system status uses last known version with label and unknown fallbacks', () => {
  const staleRows = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: {
      status: 'api-down',
      lastKnownVersion: '2.27.0',
      checkedAt: CHECKED_AT,
    },
    timeZone: 'UTC',
  });
  expect(staleRows.find((row) => row.key === 'serverVersion')?.value).toBe('2.27.0 (последняя известная)');
  expect(staleRows.find((row) => row.key === 'apiState')?.value).toBe('Нет связи');
  expect(staleRows.find((row) => row.key === 'databaseState')?.value).toBe(INFO_UNKNOWN);
  expect(staleRows.find((row) => row.key === 'responseTime')?.value).toBe(INFO_UNKNOWN);
  expect(staleRows.find((row) => row.key === 'checkedAt')?.value).toBe(formatInfoTime(CHECKED_AT, 'UTC'));
  expect(staleRows.some((row) => row.key === 'versionMismatch')).toBe(false);

  const checkingWithKnown = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'checking', lastKnownVersion: '2.27.0' },
  });
  expect(checkingWithKnown.find((row) => row.key === 'serverVersion')?.value).toBe('2.27.0 (последняя известная)');

  const unknownRows = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'api-down' },
  });
  expect(unknownRows.find((row) => row.key === 'serverVersion')?.value).toBe(INFO_UNKNOWN);
  expect(unknownRows.find((row) => row.key === 'checkedAt')?.value).toBe(INFO_UNKNOWN);

  const dbDownRows = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: {
      status: 'db-down',
      serverVersion: '2.29.0',
      latencyMs: 1500,
      checkedAt: CHECKED_AT,
    },
    timeZone: 'UTC',
  });
  expect(dbDownRows.find((row) => row.key === 'apiState')?.value).toBe('Доступен');
  expect(dbDownRows.find((row) => row.key === 'databaseState')?.value).toBe('Недоступен');
  expect(dbDownRows.find((row) => row.key === 'responseTime')?.value).toBe('1,5 с');
  expect(dbDownRows.some((row) => row.key === 'versionMismatch')).toBe(true);
});

test('version mismatch warning appears for mismatch and rollback only with a fresh server version', () => {
  const mismatch = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'online', serverVersion: '2.29.0', checkedAt: CHECKED_AT },
    timeZone: 'UTC',
  });
  expect(mismatch.at(-1)?.key).toBe('versionMismatch');
  expect(mismatch.at(-1)?.value).toBe('Интерфейс 2.28.0, сервер 2.29.0 — обновите приложение.');

  const rollback = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'online', serverVersion: '2.27.0', checkedAt: CHECKED_AT },
  });
  expect(rollback.some((row) => row.key === 'versionMismatch')).toBe(true);

  const equal = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'online', serverVersion: '2.28.0', checkedAt: CHECKED_AT },
  });
  expect(equal.some((row) => row.key === 'versionMismatch')).toBe(false);

  const savedOnly = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'api-down', lastKnownVersion: '2.29.0', checkedAt: CHECKED_AT },
  });
  expect(savedOnly.some((row) => row.key === 'versionMismatch')).toBe(false);
});

test('support details keep order and include offline rows only when enabled', () => {
  const disabled = prepareSupportDetails({
    userAgent: CHROME_UA,
    appMode: 'pwa',
    online: true,
    offline: { enabled: false, lastSyncAt: LAST_SYNC_AT, pendingOutbox: 4 },
    timeZone: 'Europe/Moscow',
  });
  expect(disabled.map((row) => row.key)).toEqual([
    'browser',
    'deviceClass',
    'appMode',
    'network',
    'offlineMode',
    'timezone',
  ]);
  expect(disabled.map((row) => row.value)).toEqual([
    'Chrome 120',
    'компьютер',
    'Установленное приложение (PWA)',
    'Онлайн',
    'Выключен',
    'Europe/Moscow',
  ]);

  const enabled = prepareSupportDetails({
    userAgent: ANDROID_PHONE_UA,
    appMode: 'telegram',
    online: false,
    offline: { enabled: true, lastSyncAt: LAST_SYNC_AT, pendingOutbox: 0 },
    timeZone: 'UTC',
  });
  expect(enabled.map((row) => row.key)).toEqual([
    'browser',
    'deviceClass',
    'appMode',
    'network',
    'offlineMode',
    'timezone',
    'offlineLastSync',
    'offlineQueue',
  ]);
  expect(enabled.map((row) => row.value)).toEqual([
    'Chrome 120',
    'телефон',
    'Telegram Web App',
    'Офлайн',
    'Включён',
    'UTC',
    formatInfoTime(LAST_SYNC_AT, 'UTC'),
    '0',
  ]);

  const unknownSync = prepareSupportDetails({
    userAgent: SAFARI_IOS_UA,
    appMode: 'browser',
    online: true,
    offline: { enabled: true, pendingOutbox: 2 },
    timeZone: 'UTC',
  });
  expect(unknownSync.find((row) => row.key === 'offlineLastSync')?.value).toBe(INFO_UNKNOWN);
  expect(unknownSync.find((row) => row.key === 'offlineQueue')?.value).toBe('2');

  const checking = prepareSupportDetails({
    userAgent: SAFARI_IOS_UA,
    appMode: 'browser',
    online: true,
    offline: null,
    timeZone: 'UTC',
  });
  expect(checking.find((row) => row.key === 'offlineMode')?.value).toBe(INFO_CHECKING);
  expect(checking.some((row) => row.key === 'offlineLastSync')).toBe(false);
  expect(checking.some((row) => row.key === 'offlineQueue')).toBe(false);
});

test('technical diagnostics always return all rows and unknown fallbacks', () => {
  const keys = [
    'buildId',
    'serviceWorkerRegistration',
    'serviceWorkerActive',
    'shellCachePresent',
    'shellCacheVersion',
    'apiResult',
    'apiCheckedAt',
    'apiLatency',
    'screen',
  ];
  const empty = prepareTechnicalDiagnostics({});
  expect(empty.map((row) => row.key)).toEqual(keys);
  expect(empty.map((row) => row.value)).toEqual(Array(keys.length).fill(INFO_UNKNOWN));

  const full = prepareTechnicalDiagnostics({
    buildId: '1a2b3c4d',
    serviceWorkerRegistration: 'registered',
    serviceWorkerActive: true,
    shellCachePresent: true,
    shellCacheVersion: 'mintyflow-shell-1a2b3c4d',
    apiCheck: { status: 'online', checkedAt: CHECKED_AT, latencyMs: 1500 },
    screenKey: 'accountSection',
    routeTemplate: '/accounts/secret?token=1#hash',
    timeZone: 'UTC',
  });
  expect(full.map((row) => row.key)).toEqual(keys);
  expect(full.map((row) => row.value)).toEqual([
    '1a2b3c4d',
    'Зарегистрирован',
    'Активен',
    'Есть',
    'mintyflow-shell-1a2b3c4d',
    'Доступен',
    formatInfoTime(CHECKED_AT, 'UTC'),
    '1,5 с',
    'accountSection',
  ]);
});

test('technical diagnostics screens never contain query, hash or substituted identifiers', () => {
  const uuidOne = '11111111-1111-4111-8111-111111111111';
  const uuidTwo = '22222222-2222-4222-8222-222222222222';
  const accountRows = prepareTechnicalDiagnostics({
    routeTemplate: `/accounts/${uuidOne}/${uuidTwo}?token=secret#fragment`,
  });
  expect(accountRows.find((row) => row.key === 'screen')?.value).toBe('/accounts/{portfolioId}/{accountId}');

  const settingsRows = prepareTechnicalDiagnostics({
    routeTemplate: '/settings/about?token=secret#fragment',
  });
  expect(settingsRows.find((row) => row.key === 'screen')?.value).toBe('/settings/{section}');

  const templateRows = prepareTechnicalDiagnostics({
    routeTemplate: '/accounts/{portfolioId}/settings',
  });
  expect(templateRows.find((row) => row.key === 'screen')?.value).toBe('/accounts/{portfolioId}/settings');

  const invalidRows = prepareTechnicalDiagnostics({
    screenKey: 'https://example.test/?token=secret#hash',
    routeTemplate: `https://example.test/${uuidOne}?token=secret#hash`,
  });
  expect(invalidRows.find((row) => row.key === 'screen')?.value).toBe(INFO_UNKNOWN);

  const unknownSectionRows = prepareTechnicalDiagnostics({
    routeTemplate: `/private/${uuidOne}?token=secret#hash`,
  });
  expect(unknownSectionRows.find((row) => row.key === 'screen')?.value).toBe(INFO_UNKNOWN);
});

test('browser detection recognizes families, mobile wrappers and iOS browsers', () => {
  expect(detectBrowser(CHROME_UA)).toEqual({ family: 'Chrome', major: '120' });
  expect(detectBrowser(FIREFOX_UA)).toEqual({ family: 'Firefox', major: '121' });
  expect(detectBrowser(SAFARI_MAC_UA)).toEqual({ family: 'Safari', major: '17' });
  expect(detectBrowser(SAFARI_IOS_UA)).toEqual({ family: 'Safari', major: '17' });
  expect(detectBrowser(EDGE_UA)).toEqual({ family: 'Edge', major: '120' });
  expect(detectBrowser(EDGE_ANDROID_UA)).toEqual({ family: 'Edge', major: '120' });
  expect(detectBrowser(EDGE_IOS_UA)).toEqual({ family: 'Edge', major: '120' });
  expect(detectBrowser(OPERA_UA)).toEqual({ family: 'Opera', major: '105' });
  expect(detectBrowser(OPERA_IOS_UA)).toEqual({ family: 'Opera', major: '16' });
  expect(detectBrowser(YANDEX_UA)).toEqual({ family: 'Яндекс.Браузер', major: '23' });
  expect(detectBrowser(ANDROID_WEBVIEW_UA)).toEqual({ family: 'Chrome', major: '120' });
  expect(detectBrowser(TELEGRAM_ANDROID_UA)).toEqual({ family: 'Chrome', major: '116' });
  expect(detectBrowser(TELEGRAM_IOS_UA)).toEqual({ family: 'Safari', major: '17' });
  expect(detectBrowser(IOS_CHROME_UA)).toEqual({ family: 'Chrome', major: '122' });
  expect(detectBrowser(IOS_FIREFOX_UA)).toEqual({ family: 'Firefox', major: '122' });

  const other = detectBrowser(
    'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
  );
  expect(other).toEqual({ family: 'другое', major: '23' });
  expect(detectBrowser('')).toEqual({ family: 'неизвестно', major: INFO_UNKNOWN });
  expect(
    detectBrowser('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0.0.0 Firefox/121.0 Safari/537.36'),
  ).toEqual({ family: 'неизвестно', major: INFO_UNKNOWN });
  expect(detectBrowser('Telegram-Android/10.2.0')).toEqual({
    family: 'неизвестно',
    major: INFO_UNKNOWN,
  });
});

test('device class uses UA and touch hints without exposing a model', () => {
  expect(detectDeviceClass(ANDROID_PHONE_UA)).toBe('телефон');
  expect(detectDeviceClass(ANDROID_TABLET_UA)).toBe('планшет');
  expect(detectDeviceClass(`${ANDROID_TABLET_UA} Tablet`)).toBe('планшет');
  expect(detectDeviceClass(SAFARI_IOS_UA)).toBe('телефон');
  expect(detectDeviceClass('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15')).toBe(
    'телефон',
  );
  expect(detectDeviceClass('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15')).toBe('планшет');
  expect(detectDeviceClass(SAFARI_MAC_UA, { touch: true, maxTouchPoints: 5 })).toBe('планшет');
  expect(detectDeviceClass(SAFARI_MAC_UA)).toBe('компьютер');
  expect(detectDeviceClass(CHROME_UA)).toBe('компьютер');
  expect(detectDeviceClass(CHROME_UA, { touch: true, maxTouchPoints: 10 })).toBe('компьютер');
  expect(detectDeviceClass('')).toBe('неизвестно');
  expect(detectDeviceClass('CustomClient/1.0')).toBe('неизвестно');
});

test('support copy combines system and support rows in fixed order without duplicates', () => {
  const systemRows = prepareSystemStatus({
    clientVersion: '2.28.0',
    health: { status: 'online', serverVersion: '2.29.0', latencyMs: 42, checkedAt: CHECKED_AT },
    timeZone: 'UTC',
  });
  const supportRows = prepareSupportDetails({
    userAgent: CHROME_UA,
    appMode: 'browser',
    online: true,
    offline: { enabled: true, lastSyncAt: LAST_SYNC_AT, pendingOutbox: 0 },
    timeZone: 'UTC',
  });

  const copy = prepareSupportCopy(systemRows, supportRows);
  expect(copy.map((row) => row.key)).toEqual([
    'clientVersion',
    'serverVersion',
    'clientState',
    'apiState',
    'databaseState',
    'responseTime',
    'checkedAt',
    'versionMismatch',
    'browser',
    'deviceClass',
    'appMode',
    'network',
    'offlineMode',
    'timezone',
    'offlineLastSync',
    'offlineQueue',
  ]);
  expect(copy.map((row) => row.value)).toEqual([...systemRows, ...supportRows].map((row) => row.value));
  expect(new Set(copy.map((row) => row.key)).size).toBe(copy.length);

  const withDuplicates = prepareSupportCopy(
    [
      ...systemRows,
      { key: 'serverVersion', label: 'Чужой ярлык', value: '9.9.9' },
      { key: 'clientVersion', label: 'Чужой ярлык', value: '2.29.0' },
      { key: 'secretExtra', label: 'Секрет', value: 'https://evil.test/?token=secret' },
    ] as never,
    [
      ...supportRows,
      { key: 'clientVersion', label: 'Дубль', value: '1.0.0' },
      { key: 'browser', label: 'Дубль', value: 'https://evil.test/?token=secret' },
    ] as never,
  );
  expect(withDuplicates.map((row) => row.key)).toEqual(copy.map((row) => row.key));
  expect(withDuplicates.find((row) => row.key === 'serverVersion')).toEqual({
    key: 'serverVersion',
    label: 'Версия сервера',
    value: '2.29.0',
  });
  expect(withDuplicates.find((row) => row.key === 'clientVersion')?.value).toBe('2.28.0');
  expect(withDuplicates.find((row) => row.key === 'browser')?.value).toBe('Chrome 120');
  expect(formatInfoRows(copy).split('\n')).toHaveLength(copy.length);
});

test('white list drops secrets, personal data, urls, raw errors, UUIDs and full user agent', () => {
  const secrets = [
    'super-secret-token',
    'user@example.com',
    'https://evil.example/account?token=secret#fragment',
    'Bearer abc.def.ghi',
    'session=abc123',
    'password=hunter2',
    'balance=123456789',
    'Портфель семьи',
    '11111111-1111-4111-8111-111111111111',
    'TypeError: raw failure\n    at secret.ts:42',
  ];
  const secretUserAgent = CHROME_UA;
  const timestamp = Date.UTC(2026, 11, 29, 12, 0, 0);

  const systemRows = prepareSystemStatus({
    clientVersion: `2.28.0?token=${secrets[0]}`,
    health: {
      status: 'online',
      serverVersion: `2.29.0?token=${secrets[0]}`,
      lastKnownVersion: secrets[0],
      latencyMs: Number.NaN,
      checkedAt: timestamp,
      headers: `Authorization: Bearer ${secrets[3]}`,
      error: secrets[9],
      user: { email: secrets[1], balance: secrets[6] },
      url: `${secrets[2]}`,
    },
    timeZone: `${secrets[2]}`,
    token: secrets[0],
    email: secrets[1],
  } as never);

  const supportRows = prepareSupportDetails({
    userAgent: secretUserAgent,
    deviceHints: { touch: false, maxTouchPoints: 0 },
    appMode: 'browser',
    online: true,
    offline: {
      enabled: true,
      lastSyncAt: LAST_SYNC_AT,
      pendingOutbox: 3,
      userId: secrets[8],
      token: secrets[0],
      email: secrets[1],
      portfolioName: secrets[7],
      balance: 123456789,
      rawError: secrets[9],
    },
    timeZone: secrets[2],
    headers: `Cookie: ${secrets[4]}`,
    cookie: secrets[4],
    password: 'hunter2',
  } as never);

  const diagnosticsRows = prepareTechnicalDiagnostics({
    buildId: secrets[0],
    serviceWorkerRegistration: 'registered',
    serviceWorkerActive: true,
    shellCachePresent: true,
    shellCacheVersion: `token?${secrets[0]}#${secrets[4]}`,
    apiCheck: {
      status: 'api-down',
      checkedAt: timestamp,
      latencyMs: 15,
      error: secrets[9],
      response: { token: secrets[0], email: secrets[1], stack: secrets[9] },
    },
    screenKey: secrets[2],
    routeTemplate: `${secrets[2]}/${secrets[8]}`,
    timeZone: 'UTC',
    token: secrets[0],
    cookie: secrets[4],
  } as never);

  const copy = prepareSupportCopy(systemRows, supportRows);
  const serialized = JSON.stringify({
    systemRows,
    supportRows,
    diagnosticsRows,
    copy,
    text: formatInfoRows(copy),
  });

  for (const secret of secrets) expect(serialized).not.toContain(secret);
  expect(serialized).not.toContain('?token=');
  expect(serialized).not.toContain('#fragment');
  expect(serialized).not.toContain(secretUserAgent);
  expect(systemRows.map((row) => row.key)).toEqual([
    'clientVersion',
    'serverVersion',
    'clientState',
    'apiState',
    'databaseState',
    'responseTime',
    'checkedAt',
  ]);
  expect(systemRows.find((row) => row.key === 'clientVersion')?.value).toBe(INFO_UNKNOWN);
  expect(systemRows.find((row) => row.key === 'serverVersion')?.value).toBe(INFO_UNKNOWN);
  expect(systemRows.find((row) => row.key === 'responseTime')?.value).toBe(INFO_UNKNOWN);
  expect(supportRows.find((row) => row.key === 'timezone')?.value).toBe(INFO_UNKNOWN);
  expect(supportRows.find((row) => row.key === 'browser')?.value).toBe('Chrome 120');
  expect(diagnosticsRows.find((row) => row.key === 'buildId')?.value).toBe(INFO_UNKNOWN);
  expect(diagnosticsRows.find((row) => row.key === 'shellCacheVersion')?.value).toBe(INFO_UNKNOWN);
  expect(diagnosticsRows.find((row) => row.key === 'screen')?.value).toBe(INFO_UNKNOWN);
  expect(diagnosticsRows.find((row) => row.key === 'apiResult')?.value).toBe('Нет связи');
  expect(diagnosticsRows.find((row) => row.key === 'apiLatency')?.value).toBe('15 мс');
});
