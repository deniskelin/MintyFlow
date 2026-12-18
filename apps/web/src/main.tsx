import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ru } from './ru';
import { Access } from './access';
import { captureTelegramWebApp, TelegramWebAppBoot } from './telegram';
import { parseResponse } from './api';
import { healthStatusSchema } from './contracts';
import '../../../docs/design/theme.css';
import './style.css';
import './workspace.css';

type Status = 'checking' | 'online' | 'api-down' | 'db-down';

async function getStatus(): Promise<Status> {
  try {
    const response = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
    const result = await parseResponse(response, healthStatusSchema);
    if (response.status === 503 && result.database === 'error') return 'db-down';
    return response.ok && result.status === 'ok' && result.database === 'ok' ? 'online' : 'api-down';
  } catch {
    return 'api-down';
  }
}

function SystemStatus() {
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
    <section className="services">
      <h2>{ru.heading}</h2>
      <p role="status" className={online || busy ? 'success' : 'error'}>
        {busy ? ru.checking : online ? ru.online : ru.offline}
      </p>
      <dl>
        {services.map(([label, state]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={state === ru.down ? 'error' : ''}>{state}</dd>
          </div>
        ))}
      </dl>
      <button className="secondary" disabled={busy} onClick={() => setStatus('checking')}>
        {ru.retry}
      </button>
    </section>
  );
}

function App() {
  return (
    <main>
      <TelegramWebAppBoot />
      <header>
        <div className="brand">
          <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
            <rect width="36" height="36" rx="11" fill="var(--brand)" />
            <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4">
              <path d="M7 25V12L17 23 28 10V25" stroke="#90fadb" />
              <path d="M7 25 17 12 27 24" stroke="white" />
            </g>
          </svg>
          MintyFlow
        </div>
        <div className="product">{ru.product}</div>
        <svg className="forecast" viewBox="0 0 400 210" aria-hidden="true">
          <defs>
            <linearGradient id="area" x2="0" y2="1">
              <stop stopColor="#73f9c9" stopOpacity=".4" />
              <stop offset="1" stopColor="#73f9c9" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 50H400M0 100H400M0 150H400M57 0V210M114 0V210M171 0V210M228 0V210M285 0V210M342 0V210"
            stroke="white"
            opacity=".12"
          />
          <path d="M0 156L57 125 114 144 171 78 228 100 285 50 342 67 400 13V210H0Z" fill="url(#area)" />
          <g stroke="#9cfadb" strokeWidth="3" fill="none" strokeLinejoin="round">
            <path d="M0 156L57 125 114 144 171 78 228 100" />
            <path d="M228 100L285 50 342 67 400 13" strokeDasharray="7 6" />
            <circle cx="228" cy="100" r="13" fill="#9cfadb" opacity=".25" stroke="none" />
            <circle cx="228" cy="100" r="6" fill="white" />
          </g>
        </svg>
      </header>
      <div className="panel">
        <Access>
          <SystemStatus />
        </Access>
      </div>
    </main>
  );
}

const theme = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  if (document.documentElement.dataset.mode && document.documentElement.dataset.mode !== 'system') return;
  document.documentElement.dataset.theme = theme.matches ? 'dark' : 'light';
}
theme.addEventListener('change', applyTheme);
applyTheme();
captureTelegramWebApp();
if (
  location.hash.includes('tgWebApp') ||
  'TelegramWebviewProxy' in window ||
  navigator.userAgent.includes('Telegram')
) {
  const script = document.createElement('script');
  script.src = 'https://telegram.org/js/telegram-web-app.js';
  script.onload = () => {
    const app = window.Telegram?.WebApp;
    try {
      app?.ready?.();
      app?.expand?.();
    } catch {
      /* Внешний сценарий Telegram недоступен. */
    }
  };
  document.head.appendChild(script);
}
createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .catch((error) => console.warn('Service worker registration failed', error));
}
