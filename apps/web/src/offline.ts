import { signalSystem } from './system-notifications-source';
import { isTelegramWebApp } from './system-info';
import {
  offlineRead,
  offlineToday,
  projectOfflineSnapshot,
  type OfflinePortfolio,
  type OfflineReadRequest,
  type OfflineSnapshot,
  type OutboxAction,
  type OutboxCommand,
  type OutboxStatus,
} from './offline-projection';
import { ru } from './ru';

export { offlineToday };
export type { OfflinePortfolio, OfflineSnapshot, OutboxAction, OutboxCommand, OutboxStatus };

const DB_NAME = 'mintyflow-offline';
const DB_VERSION = 2;
const SCHEMA_VERSION = 1;
const PIN_ITERATIONS = 310_000;
export const OFFLINE_READ_TTL = 180 * 86400000;
export const OFFLINE_WRITE_TTL = 60 * 86400000;
const SYNC_THROTTLE = 20_000;
const LOGOUT_PENDING_KEY = 'mintyflow-offline-logout-pending';

export function setOfflineLogoutPending() {
  try {
    localStorage.setItem(LOGOUT_PENDING_KEY, '1');
  } catch {
    /* Хранилище браузера отключено. */
  }
}

export function hasOfflineLogoutPending() {
  try {
    return localStorage.getItem(LOGOUT_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearOfflineLogoutPending() {
  try {
    localStorage.removeItem(LOGOUT_PENDING_KEY);
  } catch {
    /* Хранилище браузера отключено. */
  }
}

type OfflineState = {
  schemaVersion: number;
  enabled: true;
  userId: string;
  trustedUntil: string;
  idleMinutes: number;
  pinSalt: string;
  pinIterations: number;
  publicKey: string;
  wrappedPrivate: { iv: string; data: string };
  pinFailures: number;
  blocked: boolean;
  lastSyncAt: number;
  pendingOutbox?: number | undefined;
  biometric?:
    | {
        credentialId: string;
        rpId: string;
        prfSalt: string;
        wrappedPrivate: { iv: string; data: string };
      }
    | undefined;
  etag?: string | undefined;
  version?: string | undefined;
};

type EncryptedSnapshot = {
  iv: string;
  data: string;
  wrappedKey: string;
  version: string;
  savedAt: number;
};

export type OfflineStatus = {
  enabled: boolean;
  hasSnapshot: boolean;
  blocked: boolean;
  pinFailures: number;
  pendingOutbox: number;
  biometric?: boolean | undefined;
  userId?: string | undefined;
  lastSyncAt?: number | undefined;
  trustedUntil?: string | undefined;
  idleMinutes?: number | undefined;
};

export type OfflineRuntime = {
  baseSnapshot: OfflineSnapshot;
  outbox: OutboxCommand[];
  projected?: OfflineSnapshot | undefined;
  dirty: boolean;
  privateKey: CryptoKey;
  state: OfflineState;
  userId: string;
  trustedUntil: string;
  idleMinutes: number;
  lastSyncAt: number;
  lastActivity: number;
  active: boolean;
};

let runtime: OfflineRuntime | null = null;
let lastRefreshAttempt = 0;

export function offlineClientSupported() {
  return typeof window !== 'undefined' && !isTelegramWebApp();
}

export function offlineCryptoSupported() {
  return (
    typeof window !== 'undefined' &&
    offlineClientSupported() &&
    window.isSecureContext &&
    typeof indexedDB !== 'undefined' &&
    typeof crypto !== 'undefined' &&
    !!crypto.subtle
  );
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('keys')) db.createObjectStore('keys');
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots');
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(request.error?.message ?? 'IndexedDB open failed'));
  });
}

function getRecord<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(store, 'readonly').objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(new Error(request.error?.message ?? 'IndexedDB read failed'));
  });
}

function putRecord(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    transaction.objectStore(store).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error(transaction.error?.message ?? 'IndexedDB write failed'));
    transaction.onabort = () => reject(new Error(transaction.error?.message ?? 'IndexedDB write aborted'));
  });
}

function clearStores(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['meta', 'keys', 'snapshots', 'outbox'], 'readwrite');
    for (const store of ['meta', 'keys', 'snapshots', 'outbox']) transaction.objectStore(store).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error(transaction.error?.message ?? 'IndexedDB clear failed'));
    transaction.onabort = () => reject(new Error(transaction.error?.message ?? 'IndexedDB clear aborted'));
  });
}

async function readState(): Promise<OfflineState | undefined> {
  const db = await openDb();
  try {
    return await getRecord<OfflineState>(db, 'meta', 'state');
  } finally {
    db.close();
  }
}

async function writeState(state: OfflineState) {
  const db = await openDb();
  try {
    await putRecord(db, 'meta', 'state', state);
  } finally {
    db.close();
  }
}

function bytesToB64(bytes: Uint8Array) {
  let result = '';
  for (const byte of bytes) result += String.fromCharCode(byte);
  return btoa(result);
}

function b64ToBytes(text: string) {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function randomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function aesEncrypt(key: CryptoKey, data: ArrayBuffer) {
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  return { iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(cipher)) };
}

async function aesDecrypt(key: CryptoKey, value: { iv: string; data: string }) {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(value.iv) },
    key,
    b64ToBytes(value.data),
  );
  return new Uint8Array(plain);
}

async function derivePinKey(pin: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', bufferOf(new TextEncoder().encode(pin)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: bufferOf(salt), iterations, hash: 'SHA-256' },
    base,
    256,
  );
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function publicKeyOf(state: OfflineState) {
  return crypto.subtle.importKey(
    'spki',
    b64ToBytes(state.publicKey),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  );
}

type EncryptedBlob = { iv: string; data: string; wrappedKey: string };

async function encryptBlobWithPublic(value: unknown, state: OfflineState): Promise<EncryptedBlob> {
  const publicKey = await publicKeyOf(state);
  const dataKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const rawKey = await crypto.subtle.exportKey('raw', dataKey);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const encrypted = await aesEncrypt(dataKey, bufferOf(plain));
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, rawKey);
  return { ...encrypted, wrappedKey: bytesToB64(new Uint8Array(wrapped)) };
}

async function decryptBlobWithPrivate<T>(value: EncryptedBlob, privateKey: CryptoKey): Promise<T> {
  const rawKey = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, b64ToBytes(value.wrappedKey));
  const dataKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await aesDecrypt(dataKey, value);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

async function deviceKey() {
  const db = await openDb();
  try {
    const key = await getRecord<CryptoKey>(db, 'keys', 'device');
    if (!key) throw new Error('device key missing');
    return key;
  } finally {
    db.close();
  }
}

async function importPrivateKey(privateBytes: Uint8Array) {
  return crypto.subtle.importKey('pkcs8', bufferOf(privateBytes), { name: 'RSA-OAEP', hash: 'SHA-256' }, true, [
    'decrypt',
  ]);
}

async function decryptPrivateKey(state: OfflineState, pin: string) {
  const device = await deviceKey();
  const innerBytes = await aesDecrypt(device, state.wrappedPrivate);
  const inner = JSON.parse(new TextDecoder().decode(innerBytes)) as { iv: string; data: string };
  const pinKey = await derivePinKey(pin, b64ToBytes(state.pinSalt), state.pinIterations);
  const privateBytes = await aesDecrypt(pinKey, inner);
  return importPrivateKey(privateBytes);
}

async function derivePrfKey(output: ArrayBuffer) {
  const base = await crypto.subtle.importKey('raw', output, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bufferOf(new TextEncoder().encode('mintyflow-prf-salt-v1')),
      info: bufferOf(new TextEncoder().encode('mintyflow-offline-private-key-v1')),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptSnapshot(snapshot: OfflineSnapshot, state: OfflineState): Promise<EncryptedSnapshot> {
  return { ...(await encryptBlobWithPublic(snapshot, state)), version: snapshot.version, savedAt: Date.now() };
}

export async function readOfflineStatus(): Promise<OfflineStatus> {
  if (typeof indexedDB === 'undefined')
    return { enabled: false, hasSnapshot: false, blocked: false, pinFailures: 0, pendingOutbox: 0 };
  try {
    const state = await readState();
    if (!state?.enabled || state.schemaVersion !== SCHEMA_VERSION)
      return { enabled: false, hasSnapshot: false, blocked: false, pinFailures: 0, pendingOutbox: 0 };
    return {
      enabled: true,
      hasSnapshot: state.lastSyncAt > 0,
      blocked: state.blocked || state.pinFailures >= 5,
      pinFailures: state.pinFailures,
      pendingOutbox: state.pendingOutbox ?? 0,
      biometric: !!state.biometric,
      userId: state.userId,
      lastSyncAt: state.lastSyncAt,
      trustedUntil: state.trustedUntil,
      idleMinutes: state.idleMinutes,
    };
  } catch {
    return { enabled: false, hasSnapshot: false, blocked: false, pinFailures: 0, pendingOutbox: 0 };
  }
}

export async function enableOffline(userId: string, pin: string, trustedUntil: string, idleMinutes: number) {
  if (!offlineCryptoSupported()) throw new Error(ru.offlineCryptoUnavailable);
  if (!/^\d{6}$/.test(pin)) throw new Error(ru.pinHint);
  const salt = randomBytes(16);
  const pinKey = await derivePinKey(pin, salt, PIN_ITERATIONS);
  const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const pair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  );
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const inner = await aesEncrypt(pinKey, pkcs8);
  const outer = await aesEncrypt(deviceKey, bufferOf(new TextEncoder().encode(JSON.stringify(inner))));
  const db = await openDb();
  try {
    await clearStores(db);
    await putRecord(db, 'keys', 'device', deviceKey);
    await putRecord(db, 'meta', 'state', {
      schemaVersion: SCHEMA_VERSION,
      enabled: true,
      userId,
      trustedUntil,
      idleMinutes,
      pinSalt: bytesToB64(salt),
      pinIterations: PIN_ITERATIONS,
      publicKey: bytesToB64(new Uint8Array(spki)),
      wrappedPrivate: outer,
      pinFailures: 0,
      blocked: false,
      pendingOutbox: 0,
      lastSyncAt: 0,
    });
  } finally {
    db.close();
  }
  runtime = null;
}

export async function wipeOffline() {
  runtime = null;
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openDb();
    try {
      await clearStores(db);
    } finally {
      db.close();
    }
  } catch {
    /* Хранилище уже недоступно. */
  }
}

export function clearOfflineRuntime() {
  runtime = null;
}

export function deactivateOfflineRuntime() {
  if (runtime) runtime.active = false;
}

export function offlineRuntimeForSync() {
  return runtime;
}

export async function unlockOffline(
  pin: string,
  activate = true,
): Promise<
  | { ok: true; snapshot: OfflineSnapshot; status: OfflineStatus }
  | { ok: false; reason: 'pin' | 'blocked' | 'expired' | 'missing' | 'error'; remaining?: number }
> {
  if (!offlineCryptoSupported()) return { ok: false, reason: 'error' };
  let state: OfflineState | undefined;
  try {
    state = await readState();
  } catch {
    return { ok: false, reason: 'error' };
  }
  if (!state?.enabled) return { ok: false, reason: 'missing' };
  if (state.schemaVersion !== SCHEMA_VERSION) return { ok: false, reason: 'missing' };
  if (state.blocked || state.pinFailures >= 5) return { ok: false, reason: 'blocked' };
  const now = Date.now();
  if (Date.parse(state.trustedUntil) <= now || !state.lastSyncAt || now - state.lastSyncAt > OFFLINE_READ_TTL)
    return { ok: false, reason: 'expired' };
  const db = await openDb();
  let snapshot: EncryptedSnapshot | undefined;
  let outboxBlob: EncryptedBlob | undefined;
  try {
    snapshot = await getRecord<EncryptedSnapshot>(db, 'snapshots', 'current');
    outboxBlob = await getRecord<EncryptedBlob>(db, 'outbox', 'current');
  } finally {
    db.close();
  }
  if (!snapshot) return { ok: false, reason: 'missing' };
  try {
    const privateKey = await decryptPrivateKey(state, pin);
    const decrypted = await decryptBlobWithPrivate<OfflineSnapshot>(snapshot, privateKey);
    const outbox = outboxBlob ? await decryptBlobWithPrivate<OutboxCommand[]>(outboxBlob, privateKey) : [];
    if (state.pinFailures) {
      state.pinFailures = 0;
      await writeState(state);
    }
    runtime = {
      baseSnapshot: decrypted,
      outbox,
      dirty: true,
      privateKey,
      state,
      userId: state.userId,
      trustedUntil: state.trustedUntil,
      idleMinutes: state.idleMinutes,
      lastSyncAt: state.lastSyncAt,
      lastActivity: Date.now(),
      active: activate,
    };
    return {
      ok: true,
      snapshot: offlineRuntimeSnapshot() ?? decrypted,
      status: {
        enabled: true,
        hasSnapshot: true,
        blocked: false,
        pinFailures: 0,
        pendingOutbox: outbox.length,
        userId: state.userId,
        lastSyncAt: state.lastSyncAt,
        trustedUntil: state.trustedUntil,
        idleMinutes: state.idleMinutes,
      },
    };
  } catch {
    state.pinFailures = Math.min(5, state.pinFailures + 1);
    state.blocked = state.pinFailures >= 5;
    await writeState(state);
    return {
      ok: false,
      reason: state.blocked ? 'blocked' : 'pin',
      remaining: Math.max(0, 5 - state.pinFailures),
    };
  }
}

export async function unlockOfflineForSync(pin: string) {
  return unlockOffline(pin, false);
}

function base64UrlToBytes(text: string) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  return b64ToBytes(padded);
}

export async function prfAssertion(credentialId: string, rpId: string, salt: Uint8Array) {
  if (typeof navigator === 'undefined' || !navigator.credentials || !window.PublicKeyCredential) return null;
  try {
    const publicKey = {
      challenge: randomBytes(32),
      rpId,
      allowCredentials: [{ id: bufferOf(base64UrlToBytes(credentialId)), type: 'public-key' }],
      userVerification: 'required',
      timeout: 60000,
      extensions: { prf: { eval: { first: bufferOf(salt) } } },
    } as unknown as PublicKeyCredentialRequestOptions;
    const credential = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
    if (!credential) return null;
    const results = credential.getClientExtensionResults() as {
      prf?: { results?: { first?: ArrayBuffer }; first?: ArrayBuffer };
    };
    const output = results.prf?.results?.first ?? results.prf?.first;
    return output instanceof ArrayBuffer ? output : null;
  } catch {
    return null;
  }
}

export async function unlockOfflineBiometric(
  activate = true,
  allowBlocked = false,
): Promise<
  | { ok: true; snapshot: OfflineSnapshot; status: OfflineStatus }
  | { ok: false; reason: 'pin' | 'blocked' | 'expired' | 'missing' | 'error' | 'biometric'; remaining?: number }
> {
  if (!offlineCryptoSupported()) return { ok: false, reason: 'error' };
  let state: OfflineState | undefined;
  try {
    state = await readState();
  } catch {
    return { ok: false, reason: 'error' };
  }
  if (!state?.enabled || !state.biometric) return { ok: false, reason: 'missing' };
  if (state.schemaVersion !== SCHEMA_VERSION) return { ok: false, reason: 'missing' };
  if ((state.blocked || state.pinFailures >= 5) && !allowBlocked) return { ok: false, reason: 'blocked' };
  const now = Date.now();
  if (Date.parse(state.trustedUntil) <= now || !state.lastSyncAt || now - state.lastSyncAt > OFFLINE_READ_TTL)
    return { ok: false, reason: 'expired' };
  const output = await prfAssertion(
    state.biometric.credentialId,
    state.biometric.rpId,
    b64ToBytes(state.biometric.prfSalt),
  );
  if (!output) return { ok: false, reason: 'biometric' };
  try {
    const device = await deviceKey();
    const innerBytes = await aesDecrypt(device, state.biometric.wrappedPrivate);
    const inner = JSON.parse(new TextDecoder().decode(innerBytes)) as { iv: string; data: string };
    const prfKey = await derivePrfKey(output);
    const privateBytes = await aesDecrypt(prfKey, inner);
    const privateKey = await importPrivateKey(privateBytes);
    const db = await openDb();
    let snapshotBlob: EncryptedSnapshot | undefined;
    let outboxBlob: EncryptedBlob | undefined;
    try {
      snapshotBlob = await getRecord<EncryptedSnapshot>(db, 'snapshots', 'current');
      outboxBlob = await getRecord<EncryptedBlob>(db, 'outbox', 'current');
    } finally {
      db.close();
    }
    if (!snapshotBlob) return { ok: false, reason: 'missing' };
    const decrypted = await decryptBlobWithPrivate<OfflineSnapshot>(snapshotBlob, privateKey);
    const outbox = outboxBlob ? await decryptBlobWithPrivate<OutboxCommand[]>(outboxBlob, privateKey) : [];
    const changed = (allowBlocked && state.blocked) || state.pinFailures > 0;
    if (allowBlocked) state.blocked = false;
    if (state.pinFailures) state.pinFailures = 0;
    if (changed) await writeState(state);
    runtime = {
      baseSnapshot: decrypted,
      outbox,
      dirty: true,
      privateKey,
      state,
      userId: state.userId,
      trustedUntil: state.trustedUntil,
      idleMinutes: state.idleMinutes,
      lastSyncAt: state.lastSyncAt,
      lastActivity: Date.now(),
      active: activate,
    };
    return {
      ok: true,
      snapshot: offlineRuntimeSnapshot() ?? decrypted,
      status: {
        enabled: true,
        hasSnapshot: true,
        blocked: false,
        pinFailures: 0,
        pendingOutbox: outbox.length,
        biometric: true,
        userId: state.userId,
        lastSyncAt: state.lastSyncAt,
        trustedUntil: state.trustedUntil,
        idleMinutes: state.idleMinutes,
      },
    };
  } catch {
    return { ok: false, reason: 'biometric' };
  }
}

export function offlinePrivateKeyAvailable() {
  return !!runtime?.privateKey;
}

export async function enableOfflineBiometric(
  credentialId: string,
  rpId: string,
  prfSalt: string,
  output: ArrayBuffer,
) {
  if (!runtime) return false;
  const state = await readState();
  if (!state?.enabled) return false;
  try {
    const device = await deviceKey();
    const privateBytes = await crypto.subtle.exportKey('pkcs8', runtime.privateKey);
    const prfKey = await derivePrfKey(output);
    const inner = await aesEncrypt(prfKey, privateBytes);
    const outer = await aesEncrypt(device, bufferOf(new TextEncoder().encode(JSON.stringify(inner))));
    state.biometric = { credentialId, rpId, prfSalt, wrappedPrivate: outer };
    await writeState(state);
    runtime.state = state;
    return true;
  } catch {
    return false;
  }
}

export async function verifyOfflineBiometric(output: ArrayBuffer) {
  try {
    const state = await readState();
    if (!state?.biometric) return false;
    const device = await deviceKey();
    const innerBytes = await aesDecrypt(device, state.biometric.wrappedPrivate);
    const inner = JSON.parse(new TextDecoder().decode(innerBytes)) as { iv: string; data: string };
    const prfKey = await derivePrfKey(output);
    const privateBytes = await aesDecrypt(prfKey, inner);
    await importPrivateKey(privateBytes);
    return true;
  } catch {
    return false;
  }
}

export async function removeOfflineBiometric(credentialId?: string) {
  const state = await readState();
  if (!state?.biometric) return false;
  if (credentialId && state.biometric.credentialId !== credentialId) return false;
  delete state.biometric;
  await writeState(state);
  if (runtime) runtime.state = state;
  return true;
}

export async function updateOfflineTrust(trustedUntil?: string, idleMinutes?: number) {
  if (!runtime) return false;
  try {
    const state = await readState();
    if (!state?.enabled || runtime.userId !== state.userId) return false;
    if (trustedUntil) state.trustedUntil = trustedUntil;
    if (idleMinutes) state.idleMinutes = idleMinutes;
    await writeState(state);
    runtime.state = state;
    runtime.trustedUntil = state.trustedUntil;
    runtime.idleMinutes = state.idleMinutes;
    return true;
  } catch {
    return false;
  }
}

export async function updateOfflinePin(newPin: string, trustedUntil?: string, idleMinutes?: number) {
  if (!runtime || !/^\d{6}$/.test(newPin)) return false;
  try {
    const state = await readState();
    if (!state?.enabled || runtime.userId !== state.userId) return false;
    const device = await deviceKey();
    const privateBytes = await crypto.subtle.exportKey('pkcs8', runtime.privateKey);
    const salt = randomBytes(16);
    const pinKey = await derivePinKey(newPin, salt, PIN_ITERATIONS);
    const inner = await aesEncrypt(pinKey, privateBytes);
    const outer = await aesEncrypt(device, bufferOf(new TextEncoder().encode(JSON.stringify(inner))));
    state.wrappedPrivate = outer;
    state.pinSalt = bytesToB64(salt);
    state.pinIterations = PIN_ITERATIONS;
    state.pinFailures = 0;
    state.blocked = false;
    if (trustedUntil) state.trustedUntil = trustedUntil;
    if (idleMinutes) state.idleMinutes = idleMinutes;
    await writeState(state);
    runtime.state = state;
    runtime.trustedUntil = state.trustedUntil;
    runtime.idleMinutes = state.idleMinutes;
    return true;
  } catch {
    return false;
  }
}

function projectedRuntimeSnapshot(current: OfflineRuntime) {
  if (!current.dirty && current.projected) return current.projected;
  current.projected = current.outbox.some((command) => command.status === 'pending' || command.status === 'sending')
    ? projectOfflineSnapshot(current.baseSnapshot, current.outbox)
    : current.baseSnapshot;
  current.dirty = false;
  return current.projected;
}

export function offlineRuntimeSnapshot() {
  if (!runtime?.active) return null;
  const now = Date.now();
  if (Date.parse(runtime.trustedUntil) <= now || now - runtime.lastSyncAt > OFFLINE_READ_TTL) {
    runtime = null;
    return null;
  }
  return projectedRuntimeSnapshot(runtime);
}

export function offlineRuntimeMeta() {
  return runtime?.active
    ? {
        userId: runtime.userId,
        trustedUntil: runtime.trustedUntil,
        idleMinutes: runtime.idleMinutes,
        lastSyncAt: runtime.lastSyncAt,
        lastActivity: runtime.lastActivity,
      }
    : null;
}

export function touchOfflineRuntime() {
  if (runtime) runtime.lastActivity = Date.now();
}

export function offlineRuntimeIdleMs() {
  return runtime ? Date.now() - runtime.lastActivity : 0;
}

export async function syncOfflineCache(force = false) {
  if (!offlineClientSupported() || !navigator.onLine || !offlineCryptoSupported()) return false;
  if (!force && runtime?.outbox.length) return false;
  if (!force && Date.now() - lastRefreshAttempt < SYNC_THROTTLE) return false;
  lastRefreshAttempt = Date.now();
  let state: OfflineState | undefined;
  try {
    state = await readState();
  } catch {
    return false;
  }
  if (!state?.enabled || state.schemaVersion !== SCHEMA_VERSION) return false;
  try {
    const response = await fetch('/api/portfolios/offline?today=' + encodeURIComponent(offlineToday()), {
      headers: state.etag ? { 'If-None-Match': state.etag } : {},
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 304) {
      state.lastSyncAt = Date.now();
      await writeState(state);
      return true;
    }
    if (response.status === 401 || response.status === 403) {
      await handleRejectedSync();
      return false;
    }
    if (!response.ok) return false;
    const incoming = (await response.json()) as OfflineSnapshot;
    if (incoming.userId !== state.userId) return false;
    try {
      const snapshot = cacheableSnapshot(incoming);
      const encrypted = await encryptSnapshot(snapshot, state);
      const db = await openDb();
      try {
        await putRecord(db, 'snapshots', 'current', encrypted);
      } finally {
        db.close();
      }
      state.lastSyncAt = Date.now();
      state.version = snapshot.version;
      state.etag = response.headers.get('etag') ?? undefined;
      await writeState(state);
    } catch {
      signalSystem({ type: 'copy', userId: state.userId, ok: false });
      return false;
    }
    signalSystem({ type: 'copy', userId: state.userId, ok: true });
    return true;
  } catch {
    return false;
  }
}

async function handleRejectedSync() {
  try {
    const response = await fetch('/api/auth/session', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    const session = (await response.json()) as { user?: unknown; locked?: boolean };
    if (!session.user && !session.locked) await wipeOffline();
  } catch {
    /* Сеть нестабильна — повторим позже. */
  }
}

export async function getOfflineSyncMeta() {
  const state = await readState();
  if (!state?.enabled || state.schemaVersion !== SCHEMA_VERSION) return null;
  return {
    userId: state.userId,
    etag: state.etag,
    lastSyncAt: state.lastSyncAt,
    trustedUntil: state.trustedUntil,
    idleMinutes: state.idleMinutes,
    pendingOutbox: state.pendingOutbox ?? 0,
  };
}

export async function persistOfflineOutbox(outbox: OutboxCommand[]) {
  const state = await readState();
  if (!state?.enabled) return;
  const copy = JSON.parse(JSON.stringify(outbox)) as OutboxCommand[];
  const encrypted = await encryptBlobWithPublic(copy, state);
  const db = await openDb();
  try {
    await putRecord(db, 'outbox', 'current', encrypted);
  } finally {
    db.close();
  }
  state.pendingOutbox = copy.length;
  await writeState(state);
  if (runtime) {
    runtime.outbox = copy;
    runtime.state = state;
    runtime.dirty = true;
    runtime.projected = undefined;
  }
}

function cacheableSnapshot(snapshot: OfflineSnapshot): OfflineSnapshot {
  const portfolios = snapshot.portfolios.filter((portfolio) => portfolio.role !== 'VIEWER');
  const ids = new Set(portfolios.map((portfolio) => portfolio.id));
  return { ...snapshot, portfolios, selection: snapshot.selection.filter((id) => ids.has(id)) };
}

export async function saveServerSnapshot(input: OfflineSnapshot, etag?: string) {
  const state = await readState();
  if (!state?.enabled || input.userId !== state.userId) return false;
  const snapshot = cacheableSnapshot(input);
  const encrypted = await encryptSnapshot(snapshot, state);
  const db = await openDb();
  try {
    await putRecord(db, 'snapshots', 'current', encrypted);
  } finally {
    db.close();
  }
  state.lastSyncAt = Date.now();
  state.version = snapshot.version;
  state.etag = etag;
  await writeState(state);
  if (runtime) {
    runtime.baseSnapshot = snapshot;
    runtime.state = state;
    runtime.lastSyncAt = state.lastSyncAt;
    runtime.trustedUntil = state.trustedUntil;
    runtime.idleMinutes = state.idleMinutes;
    runtime.dirty = true;
    runtime.projected = undefined;
  }
  return true;
}

export function markOfflineRuntimeOutbox(outbox: OutboxCommand[]) {
  if (!runtime) return;
  runtime.outbox = outbox;
  runtime.dirty = true;
  runtime.projected = undefined;
}

export async function reloadOfflineRuntimeFromStorage() {
  if (!runtime) return;
  const db = await openDb();
  let snapshotBlob: EncryptedSnapshot | undefined;
  let outboxBlob: EncryptedBlob | undefined;
  try {
    snapshotBlob = await getRecord<EncryptedSnapshot>(db, 'snapshots', 'current');
    outboxBlob = await getRecord<EncryptedBlob>(db, 'outbox', 'current');
  } finally {
    db.close();
  }
  if (snapshotBlob) {
    try {
      runtime.baseSnapshot = await decryptBlobWithPrivate<OfflineSnapshot>(snapshotBlob, runtime.privateKey);
    } catch {
      /* Повреждённый снимок не заменяет текущий. */
    }
  }
  try {
    runtime.outbox = outboxBlob
      ? await decryptBlobWithPrivate<OutboxCommand[]>(outboxBlob, runtime.privateKey)
      : [];
  } catch {
    /* Повреждённая очередь не заменяет текущую. */
  }
  runtime.dirty = true;
  runtime.projected = undefined;
}

export function offlineFinance(request: OfflineReadRequest): unknown {
  const snapshot = offlineRuntimeSnapshot();
  if (!snapshot) throw new Error(ru.offlineExpired);
  if (!request) throw new Error(ru.offlineUnavailable);
  return offlineRead(snapshot, request);
}
