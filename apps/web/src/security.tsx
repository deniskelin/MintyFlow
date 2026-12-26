import { useEffect, useRef, useState, type FormEvent } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { removeOfflineBiometric } from './offline';
import type { ResponseSchema } from './api';
import {
  authenticationOptionsSchema,
  grantSchema,
  recoveryCodesResponseSchema,
  registrationOptionsSchema,
  securityResponseSchema,
  totpStartResponseSchema,
  webAuthnCredentialSchema,
  type SecuritySettings,
} from './contracts';
import { formatDateTime } from './timezone';

type Action = 'totp/start' | 'totp/disable' | 'recovery-codes' | 'passkeys/enroll' | 'passkeys/remove';
type Pairing = { secret: string; qr: string };

export const canUseKey =
  window.isSecureContext && !!window.PublicKeyCredential && !/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname);

export function blockedMessage(reason?: string) {
  return ru.blockedLogin + (reason ? ` ${ru.blockedReason}: ${reason}` : '');
}

function blockedReasonOf(payload: unknown) {
  if (!payload || typeof payload !== 'object' || !('code' in payload) || payload.code !== 'blocked') return null;
  return 'reason' in payload && typeof payload.reason === 'string' ? payload.reason : '';
}

export async function request<T>(path: string, schema: ResponseSchema<T>, data?: object): Promise<T>;
export async function request(path: string, schema: null, data?: object): Promise<undefined>;
export async function request<T>(
  path: string,
  schema: ResponseSchema<T> | null,
  data?: object,
): Promise<T | undefined> {
  const response = await fetch('/api/auth/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(path === 'preferences' ? { 'X-Minty-Palette': '1' } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    if (response.status === 429) throw new Error(ru.tooMany);
    if (response.status === 403) {
      const payload: unknown = await response.json().catch(() => null);
      const reason = blockedReasonOf(payload);
      if (reason !== null) throw new Error(blockedMessage(reason));
    }
    if (response.status === 401) throw new Error(ru.confirmError);
    throw new Error(ru.connectionError);
  }
  if (response.status === 204) return undefined;
  const payload: unknown = await response.json();
  return schema ? schema.parse(payload) : undefined;
}

export async function keyLogin() {
  const optionsJSON = await request('passkeys/options', authenticationOptionsSchema, {});
  const assertion = await startAuthentication({
    optionsJSON: optionsJSON as Parameters<typeof startAuthentication>[0]['optionsJSON'],
  });
  return request('passkeys/login', grantSchema, assertion);
}

export function ResetPassword({ back }: { back: (done: boolean) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { token, newPassword, repeat } = Object.fromEntries(new FormData(event.currentTarget));
    if (newPassword !== repeat) return setError(ru.mismatch);
    setBusy(true);
    try {
      await request('reset-password', null, { token, newPassword });
      back(true);
    } catch (e) {
      setError(
        e instanceof Error && e.message === ru.confirmError
          ? settingsRu.resetExpired
          : e instanceof Error && e.message.startsWith(ru.blockedLogin)
            ? e.message
            : ru.connectionError,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <h1>{ru.reset}</h1>
      <p>{settingsRu.resetHint}</p>
      <label>
        {settingsRu.resetToken}
        <input name="token" autoComplete="one-time-code" required />
      </label>
      <label>
        {settingsRu.newPassword}
        <input name="newPassword" type="password" autoComplete="new-password" minLength={15} required />
      </label>
      <small>{ru.passwordHint}</small>
      <label>
        {ru.repeatPassword}
        <input name="repeat" type="password" autoComplete="new-password" required />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button disabled={busy}>{ru.reset}</button>
      <button disabled={busy} className="plain" type="button" onClick={() => back(false)}>
        {ru.back}
      </button>
    </form>
  );
}

export function Security({ back }: { back: () => void }) {
  const [settings, setSettings] = useState<SecuritySettings>();
  const [action, setAction] = useState<Action>();
  const [keyId, setKeyId] = useState('');
  const [pairing, setPairing] = useState<Pairing>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef(false);
  const titles = {
    'passkeys/enroll': settingsRu.addKey,
    'passkeys/remove': settingsRu.removeKey,
    'totp/start': settingsRu.enable,
    'totp/disable': settingsRu.disable,
    'recovery-codes': settingsRu.renewCodes,
  };

  async function refresh() {
    try {
      setSettings(await request('security', securityResponseSchema));
    } catch {
      setError(ru.connectionError);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (action || codes) headingRef.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      returnFocus.current = false;
      listHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [action, codes]);

  function select(next?: Action, id = '') {
    if (next) returnFocus.current = true;
    setError('');
    setMessage('');
    setPairing(undefined);
    setKeyId(id);
    setAction(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    setBusy(true);
    try {
      const body = { ...values, id: keyId };
      if (pairing) {
        const result = await request('totp/enable', recoveryCodesResponseSchema, body);
        setCodes(result.codes);
      } else if (action === 'totp/start') {
        const result = await request('totp/start', totpStartResponseSchema, body);
        const { toDataURL } = await import('qrcode');
        const qr = await toDataURL(result.uri, { width: 240 });
        setPairing({ qr, secret: result.secret });
        return;
      } else if (action === 'passkeys/enroll') {
        const result = await request('passkeys/enroll', registrationOptionsSchema, body);
        const credential = await startRegistration({
          optionsJSON: result as unknown as Parameters<typeof startRegistration>[0]['optionsJSON'],
        });
        await request('passkeys/register', null, { ...credential, ...webAuthnCredentialSchema.parse(credential) });
        setMessage(settingsRu.keyAdded);
      } else if (action === 'passkeys/remove') {
        await request('passkeys/remove', null, body);
        await removeOfflineBiometric(keyId);
        setMessage(settingsRu.keyRemoved);
      } else if (action === 'totp/disable') {
        await request('totp/disable', null, body);
        setMessage(settingsRu.disabled);
      } else {
        const result = await request('recovery-codes', recoveryCodesResponseSchema, body);
        setCodes(result.codes);
      }
      setPairing(undefined);
      setAction(undefined);
      await refresh();
    } catch (e) {
      if (e instanceof Error && e.message === ru.tooMany) setError(ru.tooMany);
      else if (e instanceof Error && e.message === ru.confirmError)
        setError(pairing ? ru.factorError : ru.confirmError);
      else setError(action === 'passkeys/enroll' ? ru.passkeyError : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  if (codes)
    return (
      <section>
        <h2 className="settings-section-title" tabIndex={-1} ref={headingRef}>
          {settingsRu.backups}
        </h2>
        <p>{settingsRu.saveHint}</p>
        <ol className="codes">
          {codes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ol>
        <button onClick={() => setCodes(undefined)}>{settingsRu.saved}</button>
      </section>
    );

  if (action)
    return (
      <form key={pairing ? 'pair' : action} onSubmit={submit}>
        <h2 className="settings-section-title" tabIndex={-1} ref={headingRef}>
          {titles[action]}
        </h2>
        {pairing ? (
          <>
            <p>{settingsRu.pair}</p>
            <img className="qr" src={pairing.qr} alt={settingsRu.qrAlt} />
            <code className="secret">{pairing.secret}</code>
            <label>
              {settingsRu.otpCode}
              <input required name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" />
            </label>
          </>
        ) : (
          <>
            {action === 'recovery-codes' && <p>{settingsRu.replaceHint}</p>}
            <p>{settingsRu.confirmIdentity}</p>
            <label>
              {ru.password}
              <input type="password" name="password" required autoComplete="current-password" />
            </label>
            {settings?.totp && (
              <label>
                {ru.factor}
                <input name="code" required autoComplete="one-time-code" />
              </label>
            )}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="settings-form-actions">
          <button disabled={busy}>{busy ? ru.wait : pairing ? settingsRu.confirmOtp : ru.confirm}</button>
          <button disabled={busy} type="button" className="plain" onClick={() => select()}>
            {ru.back}
          </button>
        </div>
      </form>
    );

  return (
    <section className="security">
      <h2 className="settings-section-title" tabIndex={-1} ref={listHeadingRef}>
        {ru.security}
      </h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {settings && (
        <>
          <h3 className="settings-subtitle">{settingsRu.keys}</h3>
          {settings.keys.map((key) => (
            <div key={key.id} className="key">
              <small>
                {key.rpId} · {formatDateTime(key.createdAt)}
              </small>
              <button className="plain" onClick={() => select('passkeys/remove', key.id)}>
                {settingsRu.removeKey}
              </button>
            </div>
          ))}
          {canUseKey ? (
            <button className="secondary" onClick={() => select('passkeys/enroll')}>
              {settingsRu.addKey}
            </button>
          ) : (
            <p>{settingsRu.noPasskey}</p>
          )}
          <h3 className="settings-subtitle">{settingsRu.twoFactor}</h3>
          <p>{settingsRu.twoFactorHint}</p>
          {settings.totp ? (
            <>
              <p>
                {settingsRu.remaining} · {settings.backups}
              </p>
              <div className="settings-action-row">
                <button className="secondary" onClick={() => select('recovery-codes')}>
                  {settingsRu.renewCodes}
                </button>
                <button className="plain error" onClick={() => select('totp/disable')}>
                  {settingsRu.disable}
                </button>
              </div>
            </>
          ) : (
            <button className="secondary" onClick={() => select('totp/start')}>
              {settingsRu.enable}
            </button>
          )}
        </>
      )}
      <button type="button" className="plain security-back" onClick={back}>
        {ru.back}
      </button>
    </section>
  );
}
