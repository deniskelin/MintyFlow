import { useState, type FormEvent } from 'react';
import { canUseKey, keyLogin } from './security';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { parseResponse } from './api';
import { unlockErrorSchema } from './contracts';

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
        if (remaining > 0) setError(settingsRu.failedPin + ' ' + remaining);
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
      <h1>{settingsRu.locked}</h1>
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
      <button disabled={busy}>{settingsRu.unlock}</button>
      {canUseKey && (
        <button type="button" className="secondary key-login" disabled={busy} onClick={passkey}>
          {ru.passkeyLogin}
        </button>
      )}
      <button type="button" className="plain" disabled={busy} onClick={logout}>
        {settingsRu.usePassword}
      </button>
    </form>
  );
}
