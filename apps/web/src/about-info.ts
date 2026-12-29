import { SCREEN_TREE } from './routing/screen-route';
import type { AppMode, SystemStatus } from './system-info';

export const INFO_UNKNOWN = 'неизвестно';
export const INFO_CHECKING = 'Проверка…';

export type BrowserFamily =
  'Chrome' | 'Safari' | 'Firefox' | 'Edge' | 'Opera' | 'Яндекс.Браузер' | 'другое' | 'неизвестно';

export type BrowserInfo = {
  readonly family: BrowserFamily;
  readonly major: string;
};

export type DeviceClass = 'телефон' | 'планшет' | 'компьютер' | 'неизвестно';

export type DeviceHints = {
  readonly touch?: boolean | undefined;
  readonly maxTouchPoints?: number | undefined;
};

export type SystemStatusKey =
  | 'clientVersion'
  | 'serverVersion'
  | 'clientState'
  | 'apiState'
  | 'databaseState'
  | 'responseTime'
  | 'checkedAt'
  | 'versionMismatch';

export type SupportDetailsKey =
  | 'browser'
  | 'deviceClass'
  | 'appMode'
  | 'network'
  | 'offlineMode'
  | 'timezone'
  | 'offlineLastSync'
  | 'offlineQueue';

export type TechnicalDiagnosticsKey =
  | 'buildId'
  | 'serviceWorkerRegistration'
  | 'serviceWorkerActive'
  | 'shellCachePresent'
  | 'shellCacheVersion'
  | 'apiResult'
  | 'apiCheckedAt'
  | 'apiLatency'
  | 'screen';

export type InfoRowKey = SystemStatusKey | SupportDetailsKey | TechnicalDiagnosticsKey;

export type InfoRow = {
  readonly key: InfoRowKey;
  readonly label: string;
  readonly value: string;
};

export type SystemHealthInput = {
  readonly status?: SystemStatus | undefined;
  readonly serverVersion?: string | undefined;
  readonly lastKnownVersion?: string | undefined;
  readonly latencyMs?: number | undefined;
  readonly checkedAt?: number | undefined;
};

export type SystemStatusInput = {
  readonly clientVersion?: string | undefined;
  readonly health?: SystemHealthInput | undefined;
  readonly timeZone?: string | undefined;
};

export type SupportOfflineInput = {
  readonly enabled?: boolean | undefined;
  readonly lastSyncAt?: number | undefined;
  readonly pendingOutbox?: number | undefined;
};

export type SupportDetailsInput = {
  readonly userAgent: string;
  readonly deviceHints?: DeviceHints | undefined;
  readonly appMode?: AppMode | undefined;
  readonly online?: boolean | undefined;
  readonly offline?: SupportOfflineInput | null | undefined;
  readonly timeZone?: string | undefined;
};

export type ServiceWorkerRegistrationState = 'registered' | 'unregistered' | 'unsupported' | 'unknown';

export type TechnicalApiCheckInput = {
  readonly status?: SystemStatus | undefined;
  readonly checkedAt?: number | undefined;
  readonly latencyMs?: number | undefined;
};

export type TechnicalDiagnosticsInput = {
  readonly buildId?: string | undefined;
  readonly serviceWorkerRegistration?: ServiceWorkerRegistrationState | undefined;
  readonly serviceWorkerActive?: boolean | undefined;
  readonly shellCachePresent?: boolean | undefined;
  readonly shellCacheVersion?: string | undefined;
  readonly apiCheck?: TechnicalApiCheckInput | undefined;
  readonly screenKey?: string | undefined;
  readonly routeTemplate?: string | undefined;
  readonly timeZone?: string | undefined;
};

const ROW_LABELS: Record<InfoRowKey, string> = {
  clientVersion: 'Версия клиента',
  serverVersion: 'Версия сервера',
  clientState: 'Состояние клиента',
  apiState: 'Состояние сервера (API)',
  databaseState: 'Состояние PostgreSQL',
  responseTime: 'Время ответа сервера',
  checkedAt: 'Время последней проверки',
  versionMismatch: 'Предупреждение о расхождении версий',
  browser: 'Браузер и основная версия',
  deviceClass: 'Класс устройства',
  appMode: 'Режим запуска',
  network: 'Состояние сети',
  offlineMode: 'Офлайн-режим',
  timezone: 'Часовой пояс',
  offlineLastSync: 'Последняя синхронизация',
  offlineQueue: 'Очередь синхронизации',
  buildId: 'Публичный идентификатор сборки',
  serviceWorkerRegistration: 'Регистрация service worker',
  serviceWorkerActive: 'Активность service worker',
  shellCachePresent: 'Кэш оболочки',
  shellCacheVersion: 'Версия кэша оболочки',
  apiResult: 'Результат проверки API',
  apiCheckedAt: 'Время проверки API',
  apiLatency: 'Время ответа',
  screen: 'Экран или шаблон маршрута',
};

const SYSTEM_STATUS_KEY_ORDER: readonly SystemStatusKey[] = [
  'clientVersion',
  'serverVersion',
  'clientState',
  'apiState',
  'databaseState',
  'responseTime',
  'checkedAt',
  'versionMismatch',
];

const SUPPORT_DETAILS_KEY_ORDER: readonly SupportDetailsKey[] = [
  'browser',
  'deviceClass',
  'appMode',
  'network',
  'offlineMode',
  'timezone',
  'offlineLastSync',
  'offlineQueue',
];

const SCREEN_KEYS: ReadonlySet<string> = new Set(SCREEN_TREE.map((entry) => entry.key));
const ROUTE_TEMPLATES: readonly string[] = [...new Set(SCREEN_TREE.map((entry) => entry.pathTemplate))];

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function templatePattern(template: string) {
  if (template === '/') return /^\/$/;
  const source = template
    .split('/')
    .slice(1)
    .map((segment) => (/^\{[^}]+\}$/.test(segment) ? '[^/]+' : escapeRegExp(segment)))
    .join('/');
  return new RegExp(`^/${source}$`);
}

const ROUTE_MATCHERS = ROUTE_TEMPLATES.map((template) => ({
  template,
  literalSegments: template.split('/').filter((segment) => segment.length > 0 && !/^\{[^}]+\}$/.test(segment))
    .length,
  pattern: templatePattern(template),
})).sort(
  (left, right) => right.literalSegments - left.literalSegments || right.template.length - left.template.length,
);

function makeRow(key: InfoRowKey, value: string): InfoRow {
  return { key, label: ROW_LABELS[key], value };
}

function hasControlCharacters(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function safeVersion(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return undefined;
  if (!/^(?:dev|v?\d[0-9A-Za-z._+-]{0,63})$/.test(trimmed)) return undefined;
  return trimmed;
}

function safeBuildId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return undefined;
  if (trimmed === 'dev') return trimmed;
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(trimmed)) return undefined;
  if (/\d/.test(trimmed) || /^[0-9a-fA-F]{6,64}$/.test(trimmed)) return trimmed;
  return undefined;
}

function safeCacheVersion(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(trimmed)) return undefined;
  if (/\d/.test(trimmed)) return trimmed;
  const hash = trimmed.startsWith('mintyflow-shell-') ? trimmed.slice('mintyflow-shell-'.length) : trimmed;
  return /^[0-9a-fA-F]{6,128}$/.test(hash) ? trimmed : undefined;
}

function normalizeTimeZone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(trimmed)) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(0);
    return trimmed;
  } catch {
    return undefined;
  }
}

function firstMajor(userAgent: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(userAgent);
  const value = match?.[1];
  return value && /^\d+$/.test(value) ? value : undefined;
}

export function formatInfoTime(timestamp: number | undefined, timeZone?: string): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return INFO_UNKNOWN;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return INFO_UNKNOWN;
  const zone = normalizeTimeZone(timeZone) ?? 'UTC';
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(date);
  } catch {
    return INFO_UNKNOWN;
  }
}

export function formatInfoLatency(milliseconds: number | undefined): string {
  if (typeof milliseconds !== 'number' || !Number.isFinite(milliseconds) || milliseconds < 0) {
    return INFO_UNKNOWN;
  }
  if (milliseconds < 1000) return `${Math.max(0, Math.round(milliseconds))} мс`;
  return `${(milliseconds / 1000).toFixed(1).replace('.', ',')} с`;
}

export function formatApiStatus(status: SystemStatus | undefined): string {
  if (status === 'checking') return INFO_CHECKING;
  if (status === 'online' || status === 'db-down') return 'Доступен';
  if (status === 'api-down') return 'Нет связи';
  return INFO_UNKNOWN;
}

export function formatInfoRows(rows: readonly InfoRow[]): string {
  return rows.map((item) => `${item.label}: ${item.value}`).join('\n');
}

export function detectBrowser(userAgent: string): BrowserInfo {
  const ua = typeof userAgent === 'string' ? userAgent.trim() : '';
  if (!ua) return { family: 'неизвестно', major: INFO_UNKNOWN };

  const families = new Map<BrowserFamily, string>();
  const addFamily = (family: BrowserFamily, major: string | undefined) => {
    if (!families.has(family)) families.set(family, major ?? INFO_UNKNOWN);
  };

  const edge = firstMajor(ua, /\bEdg(?:A|iOS)?\/(\d+)/i);
  const opera = firstMajor(ua, /\b(?:OPR|OPiOS)\/(\d+)/i) ?? firstMajor(ua, /\bOpera[ /](\d+)/i);
  const yandex = firstMajor(ua, /\bYaBrowser\/(\d+)/i);
  const chromeIos = firstMajor(ua, /\bCriOS\/(\d+)/i);
  const firefoxIos = firstMajor(ua, /\bFxiOS\/(\d+)/i);
  const firefox = firstMajor(ua, /\bFirefox\/(\d+)/i);
  const chrome = firstMajor(ua, /\b(?:Chrome|Chromium)\/(\d+)/i);
  const other =
    /\b(SamsungBrowser|Vivaldi|DuckDuckGo|UCBrowser|Puffin|Silk|Maxthon|SeaMonkey|Waterfox|Brave)\b(?:[ /](\d+))?/i.exec(
      ua,
    );

  if (edge) addFamily('Edge', edge);
  if (opera) addFamily('Opera', opera);
  if (yandex) addFamily('Яндекс.Браузер', yandex);
  if (other?.[1]) addFamily('другое', other[2] && /^\d+$/.test(other[2]) ? other[2] : INFO_UNKNOWN);
  if (chromeIos) addFamily('Chrome', chromeIos);
  if (firefoxIos) addFamily('Firefox', firefoxIos);
  if (firefox) addFamily('Firefox', firefox);
  if (chrome) addFamily('Chrome', chrome);

  if (families.size === 1) {
    const [family, major] = [...families.entries()][0]!;
    return { family, major };
  }
  if (families.size === 2 && families.has('Chrome')) {
    const otherFamily = [...families.keys()].find((family) => family !== 'Chrome');
    if (
      otherFamily === 'Edge' ||
      otherFamily === 'Opera' ||
      otherFamily === 'Яндекс.Браузер' ||
      otherFamily === 'другое'
    ) {
      return { family: otherFamily, major: families.get(otherFamily) ?? INFO_UNKNOWN };
    }
  }
  if (families.size > 0) return { family: 'неизвестно', major: INFO_UNKNOWN };

  const isIos = /\b(?:iPhone|iPad|iPod)\b/i.test(ua) || /\bCPU (?:iPhone )?OS\b/i.test(ua);
  const isMac = /\bMacintosh\b|\bMac OS X\b/i.test(ua);
  const hasAppleWebKit = /\bAppleWebKit\//i.test(ua);
  const hasSafari = /\bSafari\//i.test(ua);
  const version = firstMajor(ua, /\bVersion\/(\d+)/i);

  if (isIos && hasAppleWebKit) {
    if (version) return { family: 'Safari', major: version };
    const iosMajor = firstMajor(ua, /\bCPU (?:iPhone )?OS (\d+)/i);
    return { family: 'Safari', major: iosMajor ?? INFO_UNKNOWN };
  }
  if (isMac && hasAppleWebKit) {
    if (version) return { family: 'Safari', major: version };
    if (hasSafari) return { family: 'Safari', major: INFO_UNKNOWN };
  }

  const msie = firstMajor(ua, /\bMSIE (\d+)/i) ?? firstMajor(ua, /\brv:(\d+)/i);
  if (msie) return { family: 'другое', major: msie };

  return { family: 'неизвестно', major: INFO_UNKNOWN };
}

export function detectDeviceClass(userAgent: string, hints?: DeviceHints): DeviceClass {
  const ua = typeof userAgent === 'string' ? userAgent.trim() : '';
  if (!ua) return 'неизвестно';

  const hasTouch = hints?.touch === true || (typeof hints?.maxTouchPoints === 'number' && hints.maxTouchPoints > 0);

  if (/\biPad\b/i.test(ua)) return 'планшет';
  if (/\biPhone\b|\biPod\b/i.test(ua)) return 'телефон';
  if (/\bMacintosh\b/i.test(ua) && hasTouch) return 'планшет';

  if (/\bAndroid\b/i.test(ua)) {
    if (/\bMobile\b|\bMobi\b/i.test(ua)) return 'телефон';
    if (/\bTablet\b/i.test(ua)) return 'планшет';
    return 'планшет';
  }

  if (/\bWindows Phone\b|\bIEMobile\b/i.test(ua)) return 'телефон';
  if (/\bTablet\b|\bKindle\b|\bSilk\b|\bPlayBook\b/i.test(ua)) return 'планшет';
  if (/\bMobile\b|\bMobi\b/i.test(ua)) return 'телефон';

  if (/\bWindows NT\b|\bWindows\b|\bMacintosh\b|\bMac OS X\b|\bCrOS\b|\bLinux\b|\bX11\b|\bDesktop\b/i.test(ua)) {
    return 'компьютер';
  }
  return 'неизвестно';
}

function formatBrowserValue(browser: BrowserInfo): string {
  if (browser.family === 'неизвестно') return INFO_UNKNOWN;
  if (!browser.major || browser.major === INFO_UNKNOWN) {
    return `${browser.family} (основная версия неизвестна)`;
  }
  return `${browser.family} ${browser.major}`;
}

function formatAppMode(mode: AppMode | undefined): string {
  if (mode === 'browser') return 'Браузер';
  if (mode === 'pwa') return 'Установленное приложение (PWA)';
  if (mode === 'telegram') return 'Telegram Web App';
  return INFO_UNKNOWN;
}

function formatDatabaseStatus(status: SystemStatus | undefined): string {
  if (status === 'checking') return INFO_CHECKING;
  if (status === 'online') return 'Доступен';
  if (status === 'db-down') return 'Недоступен';
  return INFO_UNKNOWN;
}

function formatDiagnosticsApiResult(status: SystemStatus | undefined): string {
  if (status === 'online') return 'Доступен';
  if (status === 'db-down') return 'Доступен, PostgreSQL недоступен';
  if (status === 'api-down') return 'Нет связи';
  return INFO_UNKNOWN;
}

export function prepareSystemStatus(input: SystemStatusInput): InfoRow[] {
  const health = input.health ?? {};
  const status = health.status;
  const checking = status === 'checking';
  const clientVersion = safeVersion(input.clientVersion);
  const freshServerVersion = checking ? undefined : safeVersion(health.serverVersion);
  const lastKnownVersion = safeVersion(health.lastKnownVersion);

  const serverVersionValue = freshServerVersion
    ? freshServerVersion
    : lastKnownVersion
      ? `${lastKnownVersion} (последняя известная)`
      : checking
        ? INFO_CHECKING
        : INFO_UNKNOWN;

  const rows: InfoRow[] = [
    makeRow('clientVersion', clientVersion ?? INFO_UNKNOWN),
    makeRow('serverVersion', serverVersionValue),
    makeRow('clientState', 'Доступен'),
    makeRow('apiState', checking ? INFO_CHECKING : formatApiStatus(status)),
    makeRow('databaseState', checking ? INFO_CHECKING : formatDatabaseStatus(status)),
    makeRow('responseTime', checking ? INFO_CHECKING : formatInfoLatency(health.latencyMs)),
    makeRow('checkedAt', checking ? INFO_CHECKING : formatInfoTime(health.checkedAt, input.timeZone)),
  ];

  if (!checking && freshServerVersion && clientVersion && freshServerVersion !== clientVersion) {
    rows.push(
      makeRow('versionMismatch', `Интерфейс ${clientVersion}, сервер ${freshServerVersion} — обновите приложение.`),
    );
  }
  return rows;
}

export function prepareSupportDetails(input: SupportDetailsInput): InfoRow[] {
  const userAgent = typeof input.userAgent === 'string' ? input.userAgent : '';
  const offline = input.offline;
  const offlineKnown = offline !== null && typeof offline === 'object' && typeof offline.enabled === 'boolean';
  const offlineMode = !offlineKnown ? INFO_CHECKING : offline.enabled ? 'Включён' : 'Выключен';

  const rows: InfoRow[] = [
    makeRow('browser', formatBrowserValue(detectBrowser(userAgent))),
    makeRow('deviceClass', detectDeviceClass(userAgent, input.deviceHints)),
    makeRow('appMode', formatAppMode(input.appMode)),
    makeRow('network', input.online === true ? 'Онлайн' : input.online === false ? 'Офлайн' : INFO_UNKNOWN),
    makeRow('offlineMode', offlineMode),
    makeRow('timezone', normalizeTimeZone(input.timeZone) ?? INFO_UNKNOWN),
  ];

  if (offlineKnown && offline.enabled === true) {
    rows.push(makeRow('offlineLastSync', formatInfoTime(offline.lastSyncAt, input.timeZone)));
    const queue =
      typeof offline.pendingOutbox === 'number' &&
      Number.isInteger(offline.pendingOutbox) &&
      offline.pendingOutbox >= 0
        ? String(offline.pendingOutbox)
        : INFO_UNKNOWN;
    rows.push(makeRow('offlineQueue', queue));
  }
  return rows;
}

function resolveScreenValue(screenKey: unknown, routeTemplate: unknown): string {
  if (typeof screenKey === 'string' && SCREEN_KEYS.has(screenKey)) return screenKey;
  if (typeof routeTemplate !== 'string') return INFO_UNKNOWN;

  const trimmed = routeTemplate.trim();
  if (!trimmed || trimmed.length > 512) return INFO_UNKNOWN;
  const path = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!path.startsWith('/') || path.includes('://')) return INFO_UNKNOWN;
  if (/\s/.test(path) || hasControlCharacters(path)) return INFO_UNKNOWN;
  if (ROUTE_TEMPLATES.includes(path)) return path;
  for (const matcher of ROUTE_MATCHERS) {
    if (matcher.pattern.test(path)) return matcher.template;
  }
  return INFO_UNKNOWN;
}

export function prepareTechnicalDiagnostics(input: TechnicalDiagnosticsInput): InfoRow[] {
  const buildId = safeBuildId(input.buildId) ?? INFO_UNKNOWN;
  const registration =
    input.serviceWorkerRegistration === 'registered'
      ? 'Зарегистрирован'
      : input.serviceWorkerRegistration === 'unregistered'
        ? 'Не зарегистрирован'
        : input.serviceWorkerRegistration === 'unsupported'
          ? 'Не поддерживается'
          : INFO_UNKNOWN;
  const active =
    input.serviceWorkerActive === true
      ? 'Активен'
      : input.serviceWorkerActive === false
        ? 'Неактивен'
        : INFO_UNKNOWN;
  const cachePresent =
    input.shellCachePresent === true ? 'Есть' : input.shellCachePresent === false ? 'Нет' : INFO_UNKNOWN;
  const cacheVersion = safeCacheVersion(input.shellCacheVersion) ?? INFO_UNKNOWN;
  const apiCheck = input.apiCheck ?? {};

  return [
    makeRow('buildId', buildId),
    makeRow('serviceWorkerRegistration', registration),
    makeRow('serviceWorkerActive', active),
    makeRow('shellCachePresent', cachePresent),
    makeRow('shellCacheVersion', cacheVersion),
    makeRow('apiResult', formatDiagnosticsApiResult(apiCheck.status)),
    makeRow('apiCheckedAt', formatInfoTime(apiCheck.checkedAt, input.timeZone)),
    makeRow('apiLatency', formatInfoLatency(apiCheck.latencyMs)),
    makeRow('screen', resolveScreenValue(input.screenKey, input.routeTemplate)),
  ];
}

const SAFE_VERSION_TOKEN = '(?:dev|v?\\d[0-9A-Za-z._+-]{0,63})';
const SAFE_CLIENT_VERSION_PATTERN = new RegExp(`^${SAFE_VERSION_TOKEN}$`);
const SAFE_SERVER_VERSION_PATTERN = new RegExp(
  `^(?:${SAFE_VERSION_TOKEN}(?: \\(последняя известная\\))?|Проверка…|неизвестно)$`,
);
const SAFE_LATENCY_PATTERN = /^(?:\d+(?:,\d)? (?:мс|с)|Проверка…|неизвестно)$/;
const SAFE_TIME_PATTERN = /^(?:[\d.,:\s\u00a0\u202f]+|Проверка…|неизвестно)$/;
const SAFE_BROWSER_PATTERN =
  /^(?:(?:Chrome|Safari|Firefox|Edge|Opera|Яндекс\.Браузер|другое) (?:\d+|\(основная версия неизвестна\))|неизвестно)$/;
const SAFE_MISMATCH_PATTERN = new RegExp(
  `^Интерфейс ${SAFE_VERSION_TOKEN}, сервер ${SAFE_VERSION_TOKEN} — обновите приложение\\.$`,
);

function sanitizeRowValue(key: InfoRowKey, value: unknown): string {
  if (typeof value !== 'string') return INFO_UNKNOWN;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return INFO_UNKNOWN;
  if (hasControlCharacters(trimmed)) return INFO_UNKNOWN;
  if (/https?:\/\/|www\./i.test(trimmed)) return INFO_UNKNOWN;
  if (/[?#]/.test(trimmed)) return INFO_UNKNOWN;
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(trimmed)) return INFO_UNKNOWN;
  if (/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(trimmed)) {
    return INFO_UNKNOWN;
  }

  switch (key) {
    case 'clientVersion':
      return SAFE_CLIENT_VERSION_PATTERN.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'serverVersion':
      return SAFE_SERVER_VERSION_PATTERN.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'clientState':
      return trimmed === 'Доступен' ? trimmed : INFO_UNKNOWN;
    case 'apiState':
      return ['Доступен', 'Нет связи', INFO_CHECKING, INFO_UNKNOWN].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'databaseState':
      return ['Доступен', 'Недоступен', INFO_CHECKING, INFO_UNKNOWN].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'responseTime':
    case 'apiLatency':
      return SAFE_LATENCY_PATTERN.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'checkedAt':
    case 'apiCheckedAt':
    case 'offlineLastSync':
      return SAFE_TIME_PATTERN.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'versionMismatch':
      return SAFE_MISMATCH_PATTERN.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'browser':
      return SAFE_BROWSER_PATTERN.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'deviceClass':
      return ['телефон', 'планшет', 'компьютер', 'неизвестно'].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'appMode':
      return ['Браузер', 'Установленное приложение (PWA)', 'Telegram Web App', 'неизвестно'].includes(trimmed)
        ? trimmed
        : INFO_UNKNOWN;
    case 'network':
      return ['Онлайн', 'Офлайн', 'неизвестно'].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'offlineMode':
      return ['Включён', 'Выключен', 'Проверка…'].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'timezone':
      return normalizeTimeZone(trimmed) === trimmed ? trimmed : INFO_UNKNOWN;
    case 'offlineQueue':
      return /^\d+$/.test(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'buildId':
      return safeBuildId(trimmed) ?? INFO_UNKNOWN;
    case 'shellCacheVersion':
      return safeCacheVersion(trimmed) ?? INFO_UNKNOWN;
    case 'serviceWorkerRegistration':
      return ['Зарегистрирован', 'Не зарегистрирован', 'Не поддерживается', 'неизвестно'].includes(trimmed)
        ? trimmed
        : INFO_UNKNOWN;
    case 'serviceWorkerActive':
      return ['Активен', 'Неактивен', 'неизвестно'].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'shellCachePresent':
      return ['Есть', 'Нет', 'неизвестно'].includes(trimmed) ? trimmed : INFO_UNKNOWN;
    case 'apiResult':
      return ['Доступен', 'Доступен, PostgreSQL недоступен', 'Нет связи', 'неизвестно'].includes(trimmed)
        ? trimmed
        : INFO_UNKNOWN;
    case 'screen':
      return SCREEN_KEYS.has(trimmed) || ROUTE_TEMPLATES.includes(trimmed) || trimmed === INFO_UNKNOWN
        ? trimmed
        : INFO_UNKNOWN;
  }
}

export function prepareSupportCopy(systemRows: readonly InfoRow[], supportRows: readonly InfoRow[]): InfoRow[] {
  const picked = new Map<InfoRowKey, string>();
  const sources: readonly (readonly InfoRow[])[] = [systemRows, supportRows];
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (!item || typeof item !== 'object') continue;
      const key = (item as { key?: unknown }).key;
      if (typeof key !== 'string' || !(key in ROW_LABELS)) continue;
      const typedKey = key as InfoRowKey;
      if (picked.has(typedKey)) continue;
      picked.set(typedKey, sanitizeRowValue(typedKey, (item as { value?: unknown }).value));
    }
  }

  const result: InfoRow[] = [];
  for (const key of SYSTEM_STATUS_KEY_ORDER) {
    if (picked.has(key)) result.push(makeRow(key, picked.get(key) ?? INFO_UNKNOWN));
  }
  for (const key of SUPPORT_DETAILS_KEY_ORDER) {
    if (picked.has(key)) result.push(makeRow(key, picked.get(key) ?? INFO_UNKNOWN));
  }
  return result;
}
