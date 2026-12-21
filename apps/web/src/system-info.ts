import { parseResponse } from './api';
import { healthStatusSchema } from './contracts';

export type SystemStatus = 'checking' | 'online' | 'api-down' | 'db-down';

export type HealthCheck = {
  status: SystemStatus;
  serverVersion?: string;
  lastKnownVersion?: string;
  latencyMs?: number;
  checkedAt?: number;
};

export type AppMode = 'browser' | 'pwa' | 'telegram';

export const LAST_SERVER_VERSION_KEY = 'mintyflow.serverVersion';

type VersionStorage = Pick<Storage, 'getItem' | 'setItem'>;

type HealthOptions = {
  fetch?: typeof fetch;
  now?: () => number;
  elapsed?: () => number;
  storage?: VersionStorage | null;
};

function defaultStorage(): VersionStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readLastServerVersion(storage: VersionStorage | null = defaultStorage()) {
  try {
    return storage?.getItem(LAST_SERVER_VERSION_KEY) || undefined;
  } catch {
    return undefined;
  }
}

export function saveLastServerVersion(version: string, storage: VersionStorage | null = defaultStorage()) {
  try {
    storage?.setItem(LAST_SERVER_VERSION_KEY, version);
  } catch {
    /* Хранилище недоступно. */
  }
}

export async function checkHealth(options: HealthOptions = {}): Promise<HealthCheck> {
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const elapsed = options.elapsed ?? (() => performance.now());
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const previousVersion = readLastServerVersion(storage);
  const started = elapsed();
  try {
    const response = await request('/api/health', {
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    const result = await parseResponse(response, healthStatusSchema);
    const latencyMs = Math.max(0, Math.round(elapsed() - started));
    const checkedAt = now();
    const serverVersion = result.version || undefined;
    if (serverVersion) saveLastServerVersion(serverVersion, storage);
    const knownVersion = serverVersion ?? previousVersion;
    const base = {
      ...(serverVersion ? { serverVersion } : {}),
      ...(knownVersion ? { lastKnownVersion: knownVersion } : {}),
      latencyMs,
      checkedAt,
    };
    if (response.status === 503 && result.database === 'error') return { status: 'db-down', ...base };
    if (response.ok && result.status === 'ok' && result.database === 'ok') return { status: 'online', ...base };
    return { status: 'api-down', ...base };
  } catch {
    return {
      status: 'api-down',
      ...(previousVersion ? { lastKnownVersion: previousVersion } : {}),
      checkedAt: now(),
    };
  }
}

export function formatLatency(milliseconds: number) {
  if (milliseconds < 1000) return `${Math.max(0, Math.round(milliseconds))} мс`;
  return `${(milliseconds / 1000).toFixed(1).replace('.', ',')} с`;
}

export function detectAppMode(input: { telegram: boolean; standalone: boolean }): AppMode {
  if (input.telegram) return 'telegram';
  return input.standalone ? 'pwa' : 'browser';
}

// После обработки приглашения приложение может очистить фрагмент URL.
const launchedFromTelegram = typeof window !== 'undefined' && location.hash.includes('tgWebApp');

export function isTelegramWebApp() {
  return (
    typeof window !== 'undefined' &&
    (launchedFromTelegram ||
      !!window.Telegram?.WebApp?.initData ||
      location.hash.includes('tgWebApp') ||
      'TelegramWebviewProxy' in window ||
      navigator.userAgent.includes('Telegram'))
  );
}

export function currentAppMode(): AppMode {
  if (typeof window === 'undefined') return 'browser';
  return detectAppMode({
    telegram: isTelegramWebApp(),
    standalone: window.matchMedia('(display-mode: standalone)').matches,
  });
}
