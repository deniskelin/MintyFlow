import { useEffect, useState, type FormEvent } from 'react';
import { canUseKey, keyLogin, request } from './security';
import { ru } from './ru';
import { formatDateTime } from './timezone';
import { parseResponse } from './api';
import { deviceListSchema, trustedSessionSchema, unlockErrorSchema, type DeviceList } from './contracts';

export function Devices({ back, onChange }: { back: () => void; onChange: () => void }) {
  const [list, setList] = useState<DeviceList>();
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      setList(await request('devices', deviceListSchema));
    } catch {
      setError(ru.connectionError);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function revoke(id: string) {
    setBusy(true);
    setError('');
    try {
      await request('devices/revoke', null, { id });
      await load();
    } catch {
      setError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function trust(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { name, pin, repeat, password, code, days, idleMinutes } = Object.fromEntries(
      new FormData(event.currentTarget),
    );
    if (pin !== repeat) return setError(ru.pinMismatch);
    setBusy(true);
    setError('');
    try {
      await request('devices/trust', trustedSessionSchema, {
        name,
        pin,
        password,
        code,
        days: Number(days),
        idleMinutes: Number(idleMinutes),
      });
      onChange();
    } catch (e) {
      setError(e instanceof Error && e.message === ru.tooMany ? ru.tooMany : ru.confirmError);
    } finally {
      setBusy(false);
    }
  }

  const current = list?.devices.find((d) => d.id === list.current);
  if (edit)
    return (
      <form onSubmit={trust}>
        <h1>{ru.trust}</h1>
        <p>{ru.deviceHint}</p>
        <label>
          {ru.deviceName}
          <input required name="name" maxLength={64} defaultValue={current?.deviceName ?? ''} />
        </label>
        <div className="pin-row">
          <label>
            {ru.pin}
            <input
              type="password"
              inputMode="numeric"
              name="pin"
              autoComplete="off"
              required
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
          <label>
            {ru.repeatPin}
            <input
              type="password"
              inputMode="numeric"
              name="repeat"
              autoComplete="off"
              required
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
        </div>
        <label>
          {ru.trustDays}
          <input type="number" min={1} max={365} defaultValue={90} required name="days" />
        </label>
        <label>
          {ru.idle}
          <input type="number" min={1} max={60} defaultValue={15} required name="idleMinutes" />
        </label>
        <label>
          {ru.password}
          <input type="password" autoComplete="current-password" required name="password" />
        </label>
        {list?.totp && (
          <label>
            {ru.factor}
            <input name="code" autoComplete="one-time-code" required />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>{ru.trust}</button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setError('');
            setEdit(false);
          }}
        >
          {ru.back}
        </button>
      </form>
    );

  return (
    <section>
      <h1>{ru.devices}</h1>
      <p>{ru.sessionHint}</p>
      {list?.devices.map((device) => (
        <div key={device.id} className="device">
          <strong>{device.deviceName ?? ru.unnamed}</strong>
          {device.id === list.current && <span className="badge">{ru.thisDevice}</span>}
          <small>
            {device.trustedUntil
              ? ru.trustedUntil + ' ' + formatDateTime(device.trustedUntil)
              : formatDateTime(device.createdAt)}
          </small>
          {device.id === list.current ? (
            <button className="secondary" onClick={() => setEdit(true)}>
              {ru.configure}
            </button>
          ) : (
            <button disabled={busy} className="plain error" onClick={() => revoke(device.id)}>
              {ru.revoke}
            </button>
          )}
        </div>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button onClick={back}>{ru.back}</button>
    </section>
  );
}

export function Locked({ refresh, logout }: { refresh: () => void; logout: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const pin = new FormData(form).get('pin');
    form.reset();
    setBusy(true);
    try {
      const result = await fetch('/api/auth/devices/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
        signal: AbortSignal.timeout(8000),
      });
      if (result.ok) refresh();
      else if (result.status === 401) {
        const { remaining } = await parseResponse(result, unlockErrorSchema);
        if (remaining > 0) setError(ru.failedPin + ' ' + remaining);
        else refresh();
      } else setError(ru.connectionError);
    } catch {
      setError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function passkey() {
    setBusy(true);
    try {
      await keyLogin();
      refresh();
    } catch {
      setError(ru.passkeyError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={unlock}>
      <h1>{ru.locked}</h1>
      <label>
        {ru.pin}
        <input
          type="password"
          name="pin"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{6}"
          autoFocus
          maxLength={6}
          required
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button disabled={busy}>{ru.unlock}</button>
      {canUseKey && (
        <button type="button" className="secondary key-login" disabled={busy} onClick={passkey}>
          {ru.passkeyLogin}
        </button>
      )}
      <button type="button" className="plain" disabled={busy} onClick={logout}>
        {ru.usePassword}
      </button>
    </form>
  );
}
