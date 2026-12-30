import type { Passkey } from './contracts';
import { ru } from './ru';

const ZERO_AAGUID = '00000000-0000-0000-0000-000000000000';
const APPLE_PROVIDER = 'Apple Passwords / iCloud Keychain';

const PROVIDERS: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': APPLE_PROVIDER,
  'f24a8e70-d0d3-f82c-2937-32523cc4de5a': APPLE_PROVIDER,
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'iCloud Keychain (управляемый)',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
  '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': 'Keeper',
  '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
  'f3809540-7f14-49c1-a8b3-8f813b225541': 'Enpass',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  'd3452668-01fd-4c12-926c-83a4204853aa': 'Microsoft Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  'b5397666-4885-aa6b-cebf-e52262a439a2': 'Chromium',
  '771b48fd-d3d4-4f74-9232-fc157ab0507a': 'Edge on Mac',
  'cb69481e-8ff7-4039-93ec-0a2729a154a8': 'YubiKey',
  'ee882879-721c-4913-9775-3dfcce97072a': 'YubiKey',
  'fa2b99dc-9e39-4257-8f92-4a30d23c4118': 'YubiKey',
};

type KeyIdentity = Pick<Passkey, 'aaguid' | 'platform' | 'browser'>;

export function passkeyProviderName(key: KeyIdentity): string | null {
  const aaguid = key.aaguid?.trim().toLowerCase();
  if (aaguid && aaguid !== ZERO_AAGUID) {
    const known = PROVIDERS[aaguid];
    if (known) return known;
  }
  if (key.platform === 'iPhone' || key.platform === 'iPad') return APPLE_PROVIDER;
  if (key.platform === 'macOS' && key.browser === 'Safari') return APPLE_PROVIDER;
  if (key.platform === 'Windows') return 'Windows Hello';
  if (key.platform === 'Android') return 'Google Password Manager';
  return null;
}

export function passkeyDeviceLabel(key: Pick<Passkey, 'platform' | 'browser'>): string | null {
  const parts: string[] = [];
  if (key.platform && key.platform !== 'Other') parts.push(key.platform);
  if (key.browser && key.browser !== 'Other') parts.push(key.browser);
  return parts.length ? parts.join(' · ') : null;
}

export function passkeyProviderFromUserAgent(userAgent: string): string | null {
  if (/(iPhone|iPad|iPod)/i.test(userAgent)) return APPLE_PROVIDER;
  if (
    /Macintosh/i.test(userAgent) &&
    /Safari/i.test(userAgent) &&
    !/(Chrome|Chromium|Edg|Firefox)/i.test(userAgent)
  )
    return APPLE_PROVIDER;
  if (/Android/i.test(userAgent)) return 'Google Password Manager';
  if (/Windows/i.test(userAgent)) return 'Windows Hello';
  return null;
}

export function passkeyDuplicateProvider(keys: KeyIdentity[], userAgent = ''): string | null {
  const providers = [...new Set(keys.map(passkeyProviderName).filter((name): name is string => !!name))];
  if (providers.length === 1) return providers[0]!;
  const inferred = passkeyProviderFromUserAgent(userAgent);
  if (inferred && providers.includes(inferred)) return inferred;
  if (!providers.length) return inferred;
  return null;
}

function errorText(error: unknown, field: 'name' | 'code' | 'message'): string {
  if (!error || typeof error !== 'object' || !(field in error)) return '';
  const value = (error as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : '';
}

export function isDuplicatePasskeyError(error: unknown): boolean {
  const name = errorText(error, 'name');
  const code = errorText(error, 'code');
  const message = errorText(error, 'message');
  if (/no longer, usable/i.test(message)) return false;
  return (
    code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' ||
    name === 'InvalidStateError' ||
    /already registered|excludeCredentials|already exists/i.test(message)
  );
}

export function passkeyRegistrationError(error: unknown, keys: KeyIdentity[], userAgent = ''): string {
  if (isDuplicatePasskeyError(error)) {
    const provider = passkeyDuplicateProvider(keys, userAgent);
    return provider ? ru.passkeyDuplicate.replace('{provider}', provider) : ru.passkeyDuplicateUnknown;
  }
  const name = errorText(error, 'name');
  const code = errorText(error, 'code');
  const message = errorText(error, 'message');
  if (
    code === 'ERROR_CEREMONY_ABORTED' ||
    name === 'AbortError' ||
    name === 'NotAllowedError' ||
    /timed out|aborted|not allowed/i.test(message)
  )
    return ru.passkeyCancelled;
  if (
    name === 'NotSupportedError' ||
    code === 'ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG' ||
    code === 'ERROR_MALFORMED_PUBKEYCREDPARAMS'
  )
    return ru.passkeyUnsupported;
  if (name === 'ConstraintError' || code.startsWith('ERROR_AUTHENTICATOR_MISSING_')) return ru.passkeySetupRequired;
  if (name === 'SecurityError' || code === 'ERROR_INVALID_DOMAIN' || code === 'ERROR_INVALID_RP_ID')
    return ru.passkeyDomainError;
  if (name === 'TypeError' || code.startsWith('ERROR_INVALID_USER_ID')) return ru.passkeyUnsupported;
  return ru.passkeyError;
}

export function passkeyVerificationError(error: unknown): string {
  if (error instanceof Error && error.message.startsWith(ru.blockedLogin)) return error.message;
  const status =
    error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
      ? error.status
      : undefined;
  if (status === 401) return ru.passkeyExpired;
  if (status === 400) return ru.passkeyInvalid;
  if (status === 429) return ru.tooMany;
  return ru.connectionError;
}
