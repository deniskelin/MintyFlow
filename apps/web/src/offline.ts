import { isTelegramWebApp } from './system-info';
import {
  analyticsReport,
  balanceView,
  feeAmount,
  forecastReport,
  kopeks,
  spendingRoomView,
  type ReadOperation,
  type ReadType,
} from '@mintyflow/core';
import type { LoanPlanView, LoanRow } from '@mintyflow/contracts';
import { loanSettlement } from './offline-loan';
import { ru } from './ru';
import type { Data, Portfolio } from './workspace';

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

export type OfflinePortfolio = Omit<
  Portfolio,
  'types' | 'accounts' | 'rows' | 'totals' | 'cancelledTransfers' | 'credits'
> & {
  types: ReadType[];
  operations: ReadOperation[];
  credits: unknown[];
  loanPlans?: Record<
    string,
    Pick<LoanPlanView, 'terms' | 'sourceId' | 'revision'> & {
      rows: (LoanRow & { group: string; prepaymentSource?: string })[];
    }
  >;
};

export type OfflineSnapshot = {
  userId: string;
  version: string;
  today: string;
  onboarded: boolean;
  allSelected: boolean;
  selection: string[];
  trash: { id: string; name: string; purgeAt: string }[];
  portfolios: OfflinePortfolio[];
};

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

export type OutboxAction = 'create' | 'confirm' | 'cancel' | 'refund' | 'transfer-create' | 'transfer-confirm';
export type OutboxStatus = 'pending' | 'sending' | 'conflict' | 'error' | 'blocked';
export type OutboxCommand = {
  id: string;
  userId: string;
  createdAt: number;
  action: OutboxAction;
  portfolioId: string;
  endpoint: string;
  body: Record<string, unknown>;
  summary: string;
  targetIds: string[];
  targetGroup?: string | undefined;
  dependsOn: string[];
  status: OutboxStatus;
  error?: string | undefined;
  conflict?: unknown;
  attempts: number;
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
let lastData: { snapshot: OfflineSnapshot; date: string; today: string; data: Data } | undefined;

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

export function offlineToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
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
  lastData = undefined;
}

export async function wipeOffline() {
  runtime = null;
  lastData = undefined;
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
  lastData = undefined;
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
    lastData = undefined;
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
    lastData = undefined;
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
    lastData = undefined;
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
  lastData = undefined;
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
  lastData = undefined;
  return true;
}

export function markOfflineRuntimeOutbox(outbox: OutboxCommand[]) {
  if (!runtime) return;
  runtime.outbox = outbox;
  runtime.dirty = true;
  runtime.projected = undefined;
  lastData = undefined;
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
  lastData = undefined;
}

function stringValue(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function findPortfolioByAccount(snapshot: OfflineSnapshot, accountId: string) {
  return snapshot.portfolios.find((portfolio) =>
    portfolio.types.some((type) => type.accounts.some((account) => account.id === accountId)),
  );
}

function nextPosition(operations: ReadOperation[]) {
  let max = 0n;
  for (const operation of operations) {
    try {
      const value = BigInt(operation.position);
      if (value > max) max = value;
    } catch {
      /* Пропускаем некорректную позицию. */
    }
  }
  return String(max + 1n);
}

function localPayment(operationId: string, accountId: string, date: string, amount: string, position: number) {
  return {
    id: `${operationId}-pay-${position}`,
    operationId,
    accountId,
    date,
    amount,
    batch: null,
  };
}

function localSplit(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((part): part is Record<string, unknown> => !!part && typeof part === 'object')
    .map((part) => ({ categoryId: stringValue(part.categoryId), amount: stringValue(part.amount) }))
    .filter((part) => part.categoryId && part.amount);
}

function applyOptimisticCommand(snapshot: OfflineSnapshot, command: OutboxCommand) {
  const body = command.body;
  const portfolio = snapshot.portfolios.find((item) => item.id === command.portfolioId) ?? snapshot.portfolios[0];
  if (!portfolio) return;
  const operations = portfolio.operations;
  const date = stringValue(body.date, offlineToday());
  const amount = stringValue(body.amount, '0');
  if (command.action === 'create') {
    const id = stringValue(body.id, command.id);
    if (operations.some((item) => item.id === id)) return;
    const kind = stringValue(body.kind) === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const closed = body.done === true;
    const accountId = stringValue(body.accountId) || null;
    const categoryId = stringValue(body.categoryId) || null;
    const splits = localSplit(body.splits);
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind,
      name: stringValue(body.name) || (kind === 'INCOME' ? 'Доход' : 'Расход'),
      comment: stringValue(body.comment),
      categoryId,
      accountId,
      planned: date,
      due: date,
      amount,
      position: nextPosition(operations),
      revision: 0,
      closed,
      cancelled: false,
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      payments: closed && accountId ? [localPayment(id, accountId, date, amount, 1)] : [],
      splits,
    });
    return;
  }
  if (command.action === 'confirm') {
    const id = command.targetIds[0];
    const operation = operations.find((item) => item.id === id);
    if (!operation) return;
    const accountId = stringValue(body.accountId) || operation.accountId;
    if (!accountId) return;
    const paid = (operation.payments ?? []).reduce((sum, payment) => {
      try {
        return sum + BigInt(String(payment.amount));
      } catch {
        return sum;
      }
    }, 0n);
    const value = (() => {
      try {
        return BigInt(amount);
      } catch {
        return 0n;
      }
    })();
    const outstanding =
      operation.closed || operation.cancelled || paid >= BigInt(operation.amount)
        ? 0n
        : BigInt(operation.amount) - paid;
    const choice = stringValue(body.remainder, 'FINISH');
    const closed = value >= outstanding || choice === 'FINISH';
    const due = !closed && choice === 'MOVE' ? stringValue(body.nextDate, operation.due) : operation.due;
    operation.closed = closed;
    operation.due = due;
    operation.payments = [
      ...(operation.payments ?? []),
      localPayment(operation.id, accountId, date, amount, (operation.payments?.length ?? 0) + 1),
    ];
    return;
  }
  if (command.action === 'cancel') {
    const operation = operations.find((item) => item.id === command.targetIds[0]);
    if (operation) {
      operation.cancelled = true;
      operation.exception = !!operation.seriesId;
    }
    return;
  }
  if (command.action === 'refund') {
    const source = operations.find((item) => item.id === command.targetIds[0]);
    if (!source) return;
    const id = stringValue(body.id, command.id);
    if (operations.some((item) => item.id === id)) return;
    if (body.cancelRemainder === true) {
      source.cancelled = true;
      source.exception = !!source.seriesId;
    }
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind: 'REFUND',
      name: source.name,
      comment: '',
      categoryId: source.categoryId ?? null,
      accountId: stringValue(body.accountId) || null,
      planned: date,
      due: date,
      amount,
      position: nextPosition(operations),
      revision: 0,
      closed: false,
      cancelled: false,
      sourceId: source.id,
      tags: source.tags ?? [],
      payments: [],
      splits: [],
    });
    return;
  }
  if (command.action === 'transfer-create') {
    const group = stringValue(body.group, command.id);
    if (snapshot.portfolios.some((item) => item.operations.some((op) => op.group === group))) return;
    const from = stringValue(body.from);
    const to = stringValue(body.to);
    const feeBase = stringValue(body.fee, '0');
    const rate = stringValue(body.rate, '0');
    const interest = stringValue(body.interest, '0');
    let fee: string;
    try {
      fee = String(feeAmount(kopeks(BigInt(amount)), kopeks(BigInt(feeBase)), kopeks(BigInt(rate))));
    } catch {
      fee = feeBase;
    }
    const closed = body.done === true;
    const legs: { kind: ReadOperation['kind']; accountId: string; amount: string }[] = [
      { kind: 'TRANSFER_OUT', accountId: from, amount },
      { kind: 'TRANSFER_IN', accountId: to, amount },
    ];
    if (fee !== '0') legs.push({ kind: 'FEE', accountId: stringValue(body.feeAccount) || from, amount: fee });
    if (interest !== '0') legs.push({ kind: 'INTEREST', accountId: from, amount: interest });
    for (const [index, leg] of legs.entries()) {
      const target = findPortfolioByAccount(snapshot, leg.accountId);
      if (!target) continue;
      const id = `${command.id}-${index}`;
      target.operations.push({
        id,
        portfolioId: target.id,
        kind: leg.kind,
        name: '',
        comment: '',
        categoryId: null,
        accountId: leg.accountId,
        planned: date,
        due: date,
        amount: leg.amount,
        position: nextPosition(target.operations),
        revision: 0,
        closed,
        cancelled: false,
        group,
        transfer: stringValue(body.transfer),
        creditTransfer: !!body.creditTransfer,
        tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        payments: closed ? [localPayment(id, leg.accountId, date, leg.amount, 1)] : [],
        splits: [],
      });
    }
    return;
  }
  if (command.action === 'transfer-confirm') {
    const group = command.targetGroup ?? command.targetIds[0];
    const rows = snapshot.portfolios.flatMap((item) => item.operations).filter((op) => op.group === group);
    if (!rows.length) return;
    if (rows.some((r) => r.transfer === 'LOAN_PAYMENT')) {
      try {
        const { payments } = loanSettlement(portfolio, rows, body);
        for (const { row, amount, accountId, closed } of payments) {
          row.closed = closed;
          if (amount)
            row.payments = [
              ...(row.payments ?? []),
              { accountId, amount: String(amount), date, batch: command.id },
            ];
        }
      } catch {
        // До сверки оставляем серверное состояние без повторного списания.
      }
      return;
    }
    if (body.cancelRemainder === true) {
      for (const row of rows) if (!row.closed) row.cancelled = true;
      return;
    }
    const replacement = stringValue(body.from);
    for (const row of rows) {
      if (row.closed) continue;
      const accountId = row.kind === 'TRANSFER_OUT' && replacement ? replacement : (row.accountId ?? replacement);
      if (!accountId) continue;
      const paymentAmount = row.kind === 'FEE' || row.kind === 'INTEREST' ? String(row.amount) : amount;
      if (row.kind === 'TRANSFER_OUT' || row.kind === 'TRANSFER_IN') row.amount = amount;
      if (row.kind === 'TRANSFER_OUT' && replacement) row.accountId = replacement;
      row.payments = [
        ...(row.payments ?? []),
        localPayment(row.id, accountId, date, paymentAmount, (row.payments?.length ?? 0) + 1),
      ];
      row.closed = true;
    }
  }
}

export function projectOfflineSnapshot(base: OfflineSnapshot, outbox: OutboxCommand[]) {
  const snapshot = JSON.parse(JSON.stringify(base)) as OfflineSnapshot;
  const commands = [...outbox]
    .filter((command) => command.status === 'pending' || command.status === 'sending')
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const command of commands) applyOptimisticCommand(snapshot, command);
  return snapshot;
}

export function buildOfflineData(snapshot: OfflineSnapshot, date: string, today: string): Data {
  if (lastData && lastData.snapshot === snapshot && lastData.date === date && lastData.today === today)
    return lastData.data;
  const active = snapshot.portfolios.filter(
    (portfolio) => !portfolio.archived && snapshot.selection.includes(portfolio.id),
  );
  const combined = balanceView(
    active.flatMap((portfolio) => portfolio.types),
    date,
    active.flatMap((portfolio) => portfolio.operations),
    today,
  );
  const portfolios = snapshot.portfolios.map((portfolio) => {
    const view = balanceView(portfolio.types, date, portfolio.operations, today);
    const meta: Record<string, unknown> = { ...portfolio };
    delete meta.types;
    delete meta.operations;
    delete meta.loanPlans;
    meta.loanRules = Object.fromEntries(
      Object.entries(portfolio.loanPlans ?? {}).map(([id, { terms }]) => [
        id,
        'annual' in terms
          ? { priority: terms.priority, flatPenalty: terms.flatPenalty, dailyPenalty: terms.dailyPenalty }
          : {},
      ]),
    );
    return { ...meta, ...view } as unknown as Portfolio;
  });
  const data = {
    onboarded: snapshot.onboarded,
    portfolios,
    selection: snapshot.selection,
    allSelected: snapshot.allSelected,
    summary: combined.totals,
    rows: combined.rows,
    trash: snapshot.trash,
  } as unknown as Data;
  lastData = { snapshot, date, today, data };
  return data;
}

function validDate(text: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    text < '0001-01-01' ||
    !Number.isFinite(Date.parse(text)) ||
    new Date(text).toISOString().slice(0, 10) !== text
  )
    throw new Error(ru.badData);
  return text;
}

function optionalReference(text: string | null) {
  if (text == null || text === '') return null;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(text)) throw new Error(ru.badData);
  return text;
}

function parseRequest(path: string) {
  const normalized = path.startsWith('/') || path.startsWith('?') ? path : '/' + path;
  const index = normalized.indexOf('?');
  return {
    pathname: index < 0 ? normalized : normalized.slice(0, index),
    query: new URLSearchParams(index < 0 ? '' : normalized.slice(index + 1)),
  };
}

function parsePath(path: string) {
  const { pathname, query } = parseRequest(path);
  return { pathname: pathname === '/' ? '' : pathname, query };
}

export function offlineFinance(path = '', data?: object): unknown {
  const snapshot = offlineRuntimeSnapshot();
  if (!snapshot) {
    if (data !== undefined) throw new Error(ru.offlineNeedConnection);
    throw new Error(ru.offlineExpired);
  }
  if (data !== undefined) throw new Error(ru.offlineReadOnly);
  const { pathname, query } = parsePath(path);
  if (pathname === '') {
    const date = query.get('date') ? validDate(query.get('date')!) : offlineToday();
    const today = query.get('today') ? validDate(query.get('today')!) : offlineToday();
    return buildOfflineData(snapshot, date, today);
  }
  const loan = /^\/([^/]+)\/loans\/([^/]+)$/.exec(pathname);
  if (loan) {
    const portfolio = snapshot.portfolios.find((p) => p.id === loan[1]);
    const id = loan[2]!;
    if (!portfolio?.types.some((t) => t.base === 'LOAN' && t.accounts.some((a) => a.id === id)))
      throw new Error(ru.denied);
    if (!portfolio.loanPlans) throw new Error(ru.offlineNeedConnection);
    const plan = portfolio.loanPlans[id];
    if (!plan) return { revision: 0, sourceId: null, terms: {}, rows: [], history: [] };
    const locked = new Set(
      portfolio.operations.filter((o) => o.closed || o.cancelled || o.payments?.length).map((o) => o.group),
    );
    return { ...plan, history: [], rows: plan.rows.map((r) => ({ ...r, locked: locked.has(r.group) })) };
  }
  if (pathname === '/forecast') {
    const start = validDate(query.get('start') ?? offlineToday().slice(0, 7) + '-01');
    const today = validDate(query.get('today') ?? offlineToday());
    const months = Number(query.get('months') ?? '12');
    if (!start.endsWith('-01') || start > '9996-12-01' || !Number.isInteger(months) || months < 1 || months > 36)
      throw new Error(ru.badData);
    const portfolio = optionalReference(query.get('portfolio'));
    const scope = portfolio
      ? snapshot.portfolios.filter((item) => item.id === portfolio)
      : snapshot.portfolios.filter((item) => !item.archived && snapshot.selection.includes(item.id));
    if (portfolio && !scope.length) throw new Error(ru.denied);
    const metric = query.get('metric') ?? '';
    const accounts = scope.flatMap((item) =>
      item.types.flatMap((type) => type.accounts.map((account) => ({ ...account, base: type.base }))),
    );
    if (
      metric &&
      !['free', 'available', 'savings', 'net', 'debt'].includes(metric) &&
      !accounts.some((account) => account.id === metric)
    )
      throw new Error(ru.denied);
    return forecastReport(
      scope.flatMap((item) => item.types),
      scope.flatMap((item) => item.operations),
      start,
      months,
      today,
      metric,
    );
  }
  if (pathname === '/analytics') {
    const from = validDate(query.get('from') ?? '');
    const to = validDate(query.get('to') ?? '');
    const today = validDate(query.get('today') ?? '');
    const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    if (to < from || monthIndex(to) - monthIndex(from) + 1 > 36 || to > '9998-12-31' || today > '9996-12-31')
      throw new Error(ru.badData);
    const portfolio = optionalReference(query.get('portfolio'));
    const scope = snapshot.portfolios.filter(
      (item) => !item.archived && (portfolio ? item.id === portfolio : snapshot.selection.includes(item.id)),
    );
    if (portfolio && !scope.length) throw new Error(ru.denied);
    return analyticsReport(scope, from, to, today);
  }
  if (pathname === '/spending') {
    const today = validDate(query.get('today') ?? '');
    const through = validDate(query.get('through') ?? '');
    const end = new Date(today);
    end.setUTCMonth(end.getUTCMonth() + 36, 1);
    if (through < today || Date.parse(through) >= end.getTime()) throw new Error(ru.badData);
    const scope = snapshot.portfolios.filter((item) => !item.archived && snapshot.selection.includes(item.id));
    const minimum = scope.reduce((sum, item) => sum + BigInt(item.minimum), 0n);
    const result = spendingRoomView(
      scope.flatMap((item) => item.types),
      scope.flatMap((item) => item.operations),
      today,
      through,
      minimum,
    );
    return { own: result.own, low: result.low, lowDate: result.lowDate, minimum: result.minimum };
  }
  const singleSpending = /^([a-f0-9-]+)\/spending$/i.exec(pathname.slice(1));
  if (singleSpending) {
    const today = validDate(query.get('today') ?? '');
    const through = validDate(query.get('through') ?? '');
    const end = new Date(today);
    end.setUTCMonth(end.getUTCMonth() + 36, 1);
    if (through < today || Date.parse(through) >= end.getTime()) throw new Error(ru.badData);
    const item = snapshot.portfolios.find((portfolio) => portfolio.id === singleSpending[1] && !portfolio.archived);
    if (!item) throw new Error(ru.denied);
    const before = optionalReference(query.get('before'));
    if (
      before &&
      !item.operations.some(
        (operation) =>
          operation.id === before &&
          operation.kind === 'INCOME' &&
          !operation.closed &&
          !operation.cancelled &&
          operation.due === through,
      )
    )
      throw new Error(ru.duplicate);
    return spendingRoomView(item.types, item.operations, today, through, item.minimum, before ?? undefined);
  }
  throw new Error(ru.offlineUnavailable);
}
