import './csp';
import { onCLS, onINP, onLCP, type Metric } from 'web-vitals';
import { startTheme } from './theme';
import { isTelegramWebApp } from './system-info';
import { createRoot } from 'react-dom/client';
import { ru } from './ru';
import { Access } from './access';
import { AppRouterProvider } from './routing/app-router';
import { captureTelegramWebApp, TelegramWebAppBoot } from './telegram';
import '../../../docs/design/theme.css';
import './style.css';
import './auth.css';
import './workspace.css';
import './app-shell.css';

function App() {
  return (
    <main>
      <TelegramWebAppBoot />
      <header className="auth-header">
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
        <Access />
      </div>
    </main>
  );
}

function recordVital({ name, value }: Metric) {
  performance.clearMarks(name);
  performance.mark(name, { detail: value });
}
onCLS(recordVital, { reportAllChanges: true });
onINP(recordVital, { reportAllChanges: true });
onLCP(recordVital, { reportAllChanges: true });

startTheme();
captureTelegramWebApp();
if (isTelegramWebApp() && !window.Telegram?.WebApp?.initData) {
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
createRoot(document.getElementById('root')!).render(
  <AppRouterProvider>
    <App />
  </AppRouterProvider>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .catch((error) => console.warn('Service worker registration failed', error));
}
