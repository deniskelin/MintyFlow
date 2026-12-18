import { useEffect, useState, type FormEvent } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { ru } from './ru';
import { formatDateTime } from './timezone';

interface Settings {
  keys: { id: string; rpId: string; createdAt: string }[];
  totp: boolean;
  backups: number;
}
type Action = 'totp/start' | 'totp/disable' | 'recovery-codes' | 'passkeys/enroll' | 'passkeys/remove';
type Pairing = { secret: string; qr: string };

export const canUseKey =
  window.isSecureContext && !!window.PublicKeyCredential && !/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname);

export async function request(path: string, data?: object) {
  const response = await fetch('/api/auth/' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    if (response.status === 429) throw new Error(ru.tooMany);
    if (response.status === 401) throw new Error(ru.confirmError);
    throw new Error(ru.connectionError);
  }
  return response.status === 204 ? undefined : response.json();
}

export async function keyLogin() {
  const optionsJSON = await request('passkeys/options', {});
  const assertion = await startAuthentication({ optionsJSON });
  return request('passkeys/login', assertion);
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
      await request('reset-password', { token, newPassword });
      back(true);
    } catch (e) {
      setError(e instanceof Error && e.message === ru.confirmError ? ru.resetExpired : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <h1>{ru.reset}</h1>
      <p>{ru.resetHint}</p>
      <label>
        {ru.resetToken}
        <input name="token" autoComplete="one-time-code" required />
      </label>
      <label>
        {ru.newPassword}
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
  const [settings, setSettings] = useState<Settings>();
  const [action, setAction] = useState<Action>();
  const [keyId, setKeyId] = useState('');
  const [pairing, setPairing] = useState<Pairing>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const titles = {
    'passkeys/enroll': ru.addKey,
    'passkeys/remove': ru.removeKey,
    'totp/start': ru.enable,
    'totp/disable': ru.disable,
    'recovery-codes': ru.renewCodes,
  };

  async function refresh() {
    try {
      setSettings(await request('security'));
    } catch {
      setError(ru.connectionError);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);

  function select(next?: Action, id = '') {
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
      const result = await request(pairing ? 'totp/enable' : action, { ...values, id: keyId });
      if (action === 'totp/start' && !pairing) {
        const { toDataURL } = await import('qrcode');
        const qr = await toDataURL(result.uri, { width: 240 });
        setPairing({ qr, secret: result.secret });
        return;
      }
      if (action === 'passkeys/enroll') {
        const credential = await startRegistration({ optionsJSON: result });
        await request('passkeys/register', credential);
        setMessage(ru.keyAdded);
      } else if (action === 'passkeys/remove') setMessage(ru.keyRemoved);
      else if (action === 'totp/disable') setMessage(ru.disabled);
      else setCodes(result.codes);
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
        <h1>{ru.backups}</h1>
        <p>{ru.saveHint}</p>
        <ol className="codes">
          {codes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ol>
        <button onClick={() => setCodes(undefined)}>{ru.saved}</button>
      </section>
    );

  if (action)
    return (
      <form key={pairing ? 'pair' : action} onSubmit={submit}>
        <h1>{titles[action]}</h1>
        {pairing ? (
          <>
            <p>{ru.pair}</p>
            <img className="qr" src={pairing.qr} alt={ru.qrAlt} />
            <code className="secret">{pairing.secret}</code>
            <label>
              {ru.otpCode}
              <input required name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" />
            </label>
          </>
        ) : (
          <>
            {action === 'recovery-codes' && <p>{ru.replaceHint}</p>}
            <p>{ru.confirmIdentity}</p>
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
        <button disabled={busy}>{busy ? ru.wait : pairing ? ru.confirmOtp : ru.confirm}</button>
        <button disabled={busy} type="button" className="plain" onClick={() => select()}>
          {ru.back}
        </button>
      </form>
    );

  return (
    <section className="security">
      <h1>{ru.security}</h1>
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
          <h2>{ru.keys}</h2>
          {settings.keys.map((key) => (
            <div key={key.id} className="key">
              <small>
                {key.rpId} · {formatDateTime(key.createdAt)}
              </small>
              <button className="plain" onClick={() => select('passkeys/remove', key.id)}>
                {ru.removeKey}
              </button>
            </div>
          ))}
          {canUseKey ? (
            <button className="secondary" onClick={() => select('passkeys/enroll')}>
              {ru.addKey}
            </button>
          ) : (
            <p>{ru.noPasskey}</p>
          )}
          <h2>{ru.twoFactor}</h2>
          <p>{ru.twoFactorHint}</p>
          {settings.totp ? (
            <>
              <p>
                {ru.remaining} · {settings.backups}
              </p>
              <button className="secondary" onClick={() => select('recovery-codes')}>
                {ru.renewCodes}
              </button>
              <button className="plain error" onClick={() => select('totp/disable')}>
                {ru.disable}
              </button>
            </>
          ) : (
            <button className="secondary" onClick={() => select('totp/start')}>
              {ru.enable}
            </button>
          )}
        </>
      )}
      <button onClick={back}>{ru.back}</button>
    </section>
  );
}
