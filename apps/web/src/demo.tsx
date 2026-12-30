import { useEffect, useState } from 'react';
import { ru } from './ru';
import { endDemoSession, resetDemoSession, startDemoSession } from './demo-session';
import './demo.css';

export function DemoLauncher({
  disabled,
  label,
  className = 'secondary',
}: {
  disabled: boolean;
  label?: string | undefined;
  className?: string | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try {
      await startDemoSession();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : ru.connectionError);
    }
  }
  return (
    <>
      <button type="button" className={className} disabled={disabled || busy} onClick={() => void run()}>
        {busy ? ru.demoUi.opening : (label ?? ru.demoUi.open)}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}

function remaining(expiresAt: string) {
  const ms = Math.max(0, Date.parse(expiresAt) - Date.now());
  const minutes = Math.ceil(ms / 60000);
  if (minutes <= 0) return ru.demoUi.expired;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return (hours ? `${hours} ч ` : '') + `${rest} мин`;
}

export function DemoBanner({ sessionId, expiresAt }: { sessionId: string; expiresAt: string }) {
  const [left, setLeft] = useState(() => remaining(expiresAt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setLeft(remaining(expiresAt));
    const timer = window.setInterval(() => setLeft(remaining(expiresAt)), 60000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : ru.connectionError);
    }
  }
  return (
    <div className="demo-banner" role="status">
      <strong>{ru.demoUi.title}</strong>
      <span className="demo-banner-left">{ru.demoUi.remaining.replace('{time}', left)}</span>
      <button
        type="button"
        className="plain"
        disabled={busy}
        onClick={() => void run(() => resetDemoSession(sessionId))}
      >
        {ru.demoUi.reset}
      </button>
      <button
        type="button"
        className="plain"
        disabled={busy}
        onClick={() => void run(() => endDemoSession(sessionId))}
      >
        {ru.demoUi.exit}
      </button>
      {error && (
        <span role="alert" className="error">
          {error}
        </span>
      )}
    </div>
  );
}
