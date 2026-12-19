import { startRegistration } from '@simplewebauthn/browser';
import {
  enableOfflineBiometric,
  offlineCryptoSupported,
  prfAssertion,
  removeOfflineBiometric,
  unlockOfflineForSync,
  verifyOfflineBiometric,
} from './offline';
import { canUseKey, request } from './security';
import { registrationOptionsSchema, securityResponseSchema, webAuthnCredentialSchema } from './contracts';

function bytesToB64(bytes: Uint8Array) {
  let result = '';
  for (const byte of bytes) result += String.fromCharCode(byte);
  return btoa(result);
}

function randomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function enableFromPrf(credentialId: string, rpId: string, salt: Uint8Array, output: ArrayBuffer) {
  if (!(await enableOfflineBiometric(credentialId, rpId, bytesToB64(salt), output))) return 'error' as const;
  const second = await prfAssertion(credentialId, rpId, salt);
  if (!second || !(await verifyOfflineBiometric(second))) {
    await removeOfflineBiometric();
    return 'prf' as const;
  }
  return 'ok' as const;
}

export function biometricSupported() {
  return (
    offlineCryptoSupported() &&
    canUseKey &&
    typeof window !== 'undefined' &&
    typeof PublicKeyCredential !== 'undefined' &&
    !!navigator.credentials
  );
}

export async function enrollOfflineBiometric(
  password: string,
  code: string,
  pin: string,
): Promise<
  | { ok: true }
  | {
      ok: false;
      error: 'pin' | 'blocked' | 'expired' | 'denied' | 'prf' | 'enroll' | 'device' | 'register' | 'error';
    }
> {
  const unlocked = await unlockOfflineForSync(pin);
  if (!unlocked.ok) {
    if (unlocked.reason === 'pin' || unlocked.reason === 'blocked' || unlocked.reason === 'expired')
      return { ok: false, error: unlocked.reason };
    return { ok: false, error: 'error' };
  }
  let options: { rp?: { id?: string } };
  try {
    options = await request('passkeys/enroll', registrationOptionsSchema, {
      password,
      ...(code ? { code } : {}),
      mode: 'additional',
    });
  } catch {
    return { ok: false, error: 'enroll' };
  }
  const rpId = options.rp?.id || location.hostname;
  const salt = randomBytes(32);
  let existing: { id: string; rpId: string; createdAt: string }[] = [];
  try {
    existing = (await request('security', securityResponseSchema)).keys;
  } catch {
    /* Список ключей недоступен — добавим новый Passkey. */
  }
  for (const key of existing.filter((item) => item.rpId === rpId).slice(0, 3)) {
    const output = await prfAssertion(key.id, rpId, salt);
    if (!output) continue;
    const result = await enableFromPrf(key.id, rpId, salt, output);
    return result === 'ok' ? { ok: true } : { ok: false, error: result };
  }
  let credential: Awaited<ReturnType<typeof startRegistration>>;
  try {
    credential = await startRegistration({
      optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]['optionsJSON'],
    });
  } catch {
    return { ok: false, error: 'device' };
  }
  try {
    await request('passkeys/register', null, {
      ...credential,
      ...webAuthnCredentialSchema.parse(credential),
    });
  } catch {
    return { ok: false, error: 'register' };
  }
  const output = await prfAssertion(credential.id, rpId, salt);
  if (!output) return { ok: false, error: 'prf' };
  const result = await enableFromPrf(credential.id, rpId, salt, output);
  return result === 'ok' ? { ok: true } : { ok: false, error: result };
}
