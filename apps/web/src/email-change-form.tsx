import { useState, type FormEvent } from 'react';
import { emailChangeConfirmResponseSchema, emailChangeRequestResponseSchema } from './contracts';
import { ru } from './ru';
import { RequestError, request } from './security';
import { settingsRu } from './settings-ru';

type Stage = 'idle' | 'edit' | 'confirm';

function errorMessage(error: unknown, stage: 'request' | 'confirm') {
  if (error instanceof RequestError) {
    if (error.status === 409) return settingsRu.emailChangeTaken;
    if (error.status === 503) return settingsRu.emailChangeUnavailable;
    if (error.status === 400)
      return stage === 'request' ? settingsRu.emailChangeInvalidEmail : settingsRu.emailChangeInvalidCode;
    return error.message;
  }
  return ru.connectionError;
}

export function EmailChangeForm({ onChanged }: { onChanged: () => Promise<void> }) {
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function reset() {
    setStage('idle');
    setError('');
    setMessage('');
    setBusy(false);
  }

  async function requestEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const email = values.get('email');
    const password = values.get('password');
    const code = values.get('code');
    const body: Record<string, string> = { email: typeof email === 'string' ? email : '' };
    if (typeof password === 'string' && password) body.password = password;
    if (typeof code === 'string' && code) body.code = code;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await request('email/request', emailChangeRequestResponseSchema, body);
      if (result.status === 'failed') {
        setError(settingsRu.emailChangeFailed);
        return;
      }
      setMessage(settingsRu.emailChangeSent.replace('{email}', result.email));
      setStage('confirm');
      form.reset();
    } catch (e) {
      setError(errorMessage(e, 'request'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get('code');
    setBusy(true);
    setError('');
    try {
      await request('email/confirm', emailChangeConfirmResponseSchema, {
        code: typeof code === 'string' ? code : '',
      });
      setStage('idle');
      setMessage(settingsRu.emailChangeDone);
      await onChanged();
    } catch (e) {
      setError(errorMessage(e, 'confirm'));
    } finally {
      setBusy(false);
    }
  }

  if (stage === 'idle')
    return (
      <div className="settings-account-email-change">
        {message && (
          <p className="success" role="status">
            {message}
          </p>
        )}
        <button type="button" className="secondary" onClick={() => setStage('edit')}>
          {settingsRu.emailChange}
        </button>
      </div>
    );

  if (stage === 'confirm')
    return (
      <form className="email-change-form" key="confirm" onSubmit={confirmEmail}>
        <h3 className="settings-subtitle">{settingsRu.emailChange}</h3>
        <p role="status">{message}</p>
        <label>
          {settingsRu.emailChangeCode}
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{8}"
            maxLength={8}
            required
            autoFocus
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="settings-form-actions">
          <button disabled={busy}>{busy ? ru.wait : ru.confirm}</button>
          <button type="button" className="plain" disabled={busy} onClick={reset}>
            {ru.cancel}
          </button>
        </div>
      </form>
    );

  return (
    <form className="email-change-form" key="edit" onSubmit={requestEmail}>
      <h3 className="settings-subtitle">{settingsRu.emailChange}</h3>
      <p className="tg-hint">{settingsRu.emailChangeHint}</p>
      <label>
        {settingsRu.emailChangeNew}
        <input name="email" type="email" autoComplete="email" required maxLength={254} autoFocus />
      </label>
      <label>
        {ru.password}
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <label>
        {ru.factor}
        <input name="code" autoComplete="one-time-code" />
      </label>
      <small className="tg-hint">{ru.optionalFactor}</small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="settings-form-actions">
        <button disabled={busy}>{busy ? ru.wait : settingsRu.emailChangeSend}</button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setStage('idle');
            setError('');
          }}
        >
          {ru.cancel}
        </button>
      </div>
    </form>
  );
}
