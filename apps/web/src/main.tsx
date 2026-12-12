import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ru } from './ru';
import '../../../docs/design/theme.css';
import './style.css';

type Status = 'checking' | 'online' | 'api-down' | 'db-down';

async function getStatus(): Promise<Status> {
  try {
    const response = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
    const result = await response.json();
    if (response.status === 503 && result.database === 'error') return 'db-down';
    return response.ok && result.status === 'ok' && result.database === 'ok'
      ? 'online' : 'api-down';
  } catch {
    return 'api-down';
  }
}

function StatusPage() {
  const [status, setStatus] = useState<Status>('checking');
  const busy = status === 'checking';
  const online = status === 'online';
  useEffect(() => {
    if (busy) void getStatus().then(setStatus);
  }, [busy]);
  const services = [
    [ru.client, ru.ready],
    [ru.api, busy ? '…' : status === 'api-down' ? ru.down : ru.ready],
    [ru.database, busy ? '…' : online ? ru.ready : status === 'db-down' ? ru.down : ru.unknown],
  ];
  return (
    <main>
      <header>
        <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
          <rect width="36" height="36" rx="11" fill="var(--brand)" />
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4">
            <path d="M7 25V12L17 23 28 10V25" stroke="#90fadb" />
            <path d="M7 25 17 12 27 24" stroke="white" />
          </g>
        </svg>
        MintyFlow
      </header>
      <section>
        <h1>{ru.heading}</h1>
        <p role="status" className={online || busy ? '' : 'error'}>
          {busy ? ru.checking : online ? ru.online : ru.offline}
        </p>
        <dl>{services.map(([label, state]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={state === ru.down ? 'error' : ''}>{state}</dd>
          </div>
        ))}</dl>
        <button disabled={busy} onClick={() => setStatus('checking')}>{ru.retry}</button>
      </section>
      <footer>{ru.deferred}</footer>
    </main>
  );
}

const theme = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  document.documentElement.dataset.theme = theme.matches ? 'dark' : 'light';
}
theme.addEventListener('change', applyTheme);
applyTheme();
createRoot(document.getElementById('root')!).render(<StatusPage />);
