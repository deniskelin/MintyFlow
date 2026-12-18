import { useState, type FormEvent } from 'react';
import { ru } from './ru';
import { parseResponse } from './api';
import { credentialsResponseSchema } from './contracts';

export function CredentialsForm({
  title,
  hint,
  onSaved,
  onCancel,
  cancelLabel = ru.cancel,
}: {
  title?: string;
  hint?: string;
  onSaved: () => Promise<void> | void;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (values.password !== values.repeat) return setError(ru.mismatch);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: values.email, password: values.password }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new Error(
          body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
            ? body.message
            : ru.connectionError,
        );
      }
      await parseResponse(response, credentialsResponseSchema);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {title && <h1>{title}</h1>}
      {hint && <p>{hint}</p>}
      <label>
        {ru.email}
        <input name="email" type="email" autoComplete="username" required maxLength={254} />
      </label>
      <label>
        {ru.password}
        <input name="password" type="password" autoComplete="new-password" minLength={15} required />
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
      <button disabled={busy}>{busy ? ru.wait : ru.save}</button>
      {onCancel && (
        <button type="button" className="plain" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
      )}
    </form>
  );
}
