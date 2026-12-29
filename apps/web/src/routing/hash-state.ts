export interface HashComponent {
  readonly raw: string;
  readonly rawKey: string | null;
  readonly rawValue: string | null;
  readonly decodedKey: string | null;
  readonly decodedValue: string | null;
  readonly telegram: boolean;
}

export interface TelegramWebAppHash {
  readonly components: readonly HashComponent[];
  readonly params: Readonly<Record<string, string>>;
}

export interface TelegramHashCapture {
  readonly processed: boolean;
  readonly payload: TelegramWebAppHash | null;
}

export interface TelegramHashCaptureResult {
  readonly state: TelegramHashCapture;
  readonly payload: TelegramWebAppHash | null;
  readonly fresh: boolean;
}

export const initialTelegramHashCapture: TelegramHashCapture = {
  processed: false,
  payload: null,
};

function decodeComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function decodeFormValue(value: string): string | null {
  return decodeComponent(value.replace(/\+/g, ' '));
}

export function isTelegramHashKey(decodedKey: string): boolean {
  return decodedKey.startsWith('tgWebApp');
}

export function parseHashComponents(hash: string): readonly HashComponent[] {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (body === '') return [];
  return body.split('&').map((raw): HashComponent => {
    const equals = raw.indexOf('=');
    if (equals < 0) {
      return {
        raw,
        rawKey: null,
        rawValue: null,
        decodedKey: null,
        decodedValue: null,
        telegram: false,
      };
    }
    const rawKey = raw.slice(0, equals);
    const rawValue = raw.slice(equals + 1);
    const decodedKey = decodeComponent(rawKey);
    const decodedValue = decodeFormValue(rawValue);
    return {
      raw,
      rawKey,
      rawValue,
      decodedKey,
      decodedValue,
      telegram: decodedKey !== null && decodedValue !== null && isTelegramHashKey(decodedKey),
    };
  });
}

function serializeComponents(components: readonly HashComponent[]): string {
  const raw = components.map((component) => component.raw).join('&');
  return raw === '' ? '' : `#${raw}`;
}

export function hasTelegramHash(hash: string): boolean {
  return parseHashComponents(hash).some((component) => component.telegram);
}

export function stripTelegramHash(hash: string): string {
  return serializeComponents(parseHashComponents(hash).filter((component) => !component.telegram));
}

export function stripHashKey(hash: string, key: string): string {
  return serializeComponents(
    parseHashComponents(hash).filter((component) => component.decodedKey !== key && component.rawKey !== key),
  );
}

export function removeInviteFromHash(hash: string, token?: string): string {
  return serializeComponents(
    parseHashComponents(hash).filter((component) => {
      if (component.rawKey !== 'invite' && component.decodedKey !== 'invite') return true;
      if (token === undefined) return false;
      if (component.decodedValue === token) return false;
      if (component.rawValue === token) return false;
      return true;
    }),
  );
}

export function hasInviteHash(hash: string): boolean {
  return parseHashComponents(hash).some(
    (component) => component.rawKey === 'invite' || component.decodedKey === 'invite',
  );
}

export function extractTelegramHash(hash: string): TelegramWebAppHash | null {
  const components = parseHashComponents(hash).filter((component) => component.telegram);
  if (components.length === 0) return null;
  const params: Record<string, string> = {};
  for (const component of components) {
    if (component.decodedKey === null || component.decodedValue === null) continue;
    if (component.decodedKey in params) continue;
    params[component.decodedKey] = component.decodedValue;
  }
  return { components, params };
}

export function telegramInitData(payload: TelegramWebAppHash | null): string {
  return payload?.params.tgWebAppData ?? '';
}

export function captureTelegramHashOnce(state: TelegramHashCapture, hash: string): TelegramHashCaptureResult {
  if (state.processed) {
    return { state, payload: state.payload, fresh: false };
  }
  const payload = extractTelegramHash(hash);
  return {
    state: { processed: true, payload },
    payload,
    fresh: payload !== null,
  };
}
