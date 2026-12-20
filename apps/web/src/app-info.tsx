import { useEffect, useState } from 'react';
import { APP_BUILD, APP_VERSION } from './build-info';
import { useInstall } from './install';
import { readOfflineStatus, type OfflineStatus } from './offline';
import { ru } from './ru';
import { checkHealth, currentAppMode, formatLatency, type AppMode, type HealthCheck } from './system-info';
import { formatDateTime } from './timezone';

type CopyState = 'idle' | 'done' | 'error';

function modeLabel(mode: AppMode) {
  if (mode === 'telegram') return ru.appModeTelegram;
  return mode === 'pwa' ? ru.appModePwa : ru.appModeBrowser;
}

export function AppInfo({ timezone }: { timezone: string }) {
  const install = useInstall();
  const [mode] = useState<AppMode>(() => currentAppMode());
  const [health, setHealth] = useState<HealthCheck>({ status: 'checking' });
  const [offline, setOffline] = useState<OfflineStatus>();
  const [attempt, setAttempt] = useState(0);
  const [copy, setCopy] = useState<CopyState>('idle');

  useEffect(() => {
    let active = true;
    setHealth((current) => ({ ...current, status: 'checking' }));
    void checkHealth().then((next) => {
      if (!active) return;
      setHealth((current) => {
        const lastKnownVersion = next.serverVersion ?? next.lastKnownVersion ?? current.lastKnownVersion;
        const merged: HealthCheck = { ...next };
        if (lastKnownVersion) merged.lastKnownVersion = lastKnownVersion;
        return merged;
      });
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    let active = true;
    void readOfflineStatus().then((status) => {
      if (active) setOffline(status);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  const busy = health.status === 'checking';
  const online = health.status === 'online';
  const overall = busy ? ru.checking : online ? ru.online : ru.offline;
  const serverVersion = health.serverVersion;
  const knownServerVersion = serverVersion ?? health.lastKnownVersion;
  const staleServer = !busy && health.status === 'api-down' && !serverVersion;
  const serverVersionText = knownServerVersion
    ? `${knownServerVersion}${staleServer ? ` (${ru.appLastKnown})` : ''}`
    : busy
      ? '…'
      : ru.unknown;
  const headlineVersion = knownServerVersion ?? APP_VERSION;
  const updateMismatch = !busy && !!serverVersion && serverVersion !== APP_VERSION;

  const apiState = busy
    ? '…'
    : health.status === 'api-down'
      ? ru.down
      : ru.ready + (health.latencyMs !== undefined ? ` · ${formatLatency(health.latencyMs)}` : '');
  const services = [
    { label: ru.client, state: ru.ready, error: false },
    { label: ru.api, state: apiState, error: health.status === 'api-down' },
    {
      label: ru.database,
      state: busy ? '…' : online ? ru.ready : health.status === 'db-down' ? ru.down : ru.unknown,
      error: health.status === 'db-down',
    },
  ];

  const offlineLabel = !offline ? '…' : offline.enabled ? ru.appOfflineOn : ru.appOfflineOff;
  const detailRows: { label: string; value: string }[] = [
    { label: ru.appMode, value: modeLabel(mode) },
    { label: ru.appOfflineMode, value: offlineLabel },
  ];
  if (offline?.enabled) {
    detailRows.push({
      label: ru.offlineLastSync,
      value: offline.lastSyncAt ? formatDateTime(new Date(offline.lastSyncAt), { timeZone: timezone }) : ru.unknown,
    });
    if (offline.pendingOutbox > 0) {
      detailRows.push({ label: ru.appQueue, value: String(offline.pendingOutbox) });
    }
  }
  detailRows.push(
    { label: ru.timezone, value: timezone },
    { label: ru.appBuild, value: APP_BUILD },
    {
      label: ru.appLastCheck,
      value: health.checkedAt ? formatDateTime(new Date(health.checkedAt), { timeZone: timezone }) : '…',
    },
    { label: ru.appBrowser, value: typeof navigator === 'undefined' ? '' : navigator.userAgent },
  );

  async function copyDetails() {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      setCopy('error');
      return;
    }
    const report = [
      'MintyFlow',
      `${ru.api}: ${serverVersionText}`,
      `${ru.client}: ${APP_VERSION}`,
      `${ru.heading}: ${overall}`,
      ...services.map((service) => `${service.label}: ${service.state}`),
      ...detailRows.map((row) => `${row.label}: ${row.value}`),
    ].join('\n');
    try {
      await clipboard.writeText(report);
      setCopy('done');
    } catch {
      setCopy('error');
    }
  }

  return (
    <>
      <section className="app-overview" aria-labelledby="app-overview-title">
        <div className="app-overview-head">
          <h2 id="app-overview-title">MintyFlow {headlineVersion}</h2>
          <p role="status" className={online || busy ? 'success' : 'error'}>
            {overall}
          </p>
        </div>
        <p className="app-versions">
          {ru.api} {serverVersionText} · {ru.client} {APP_VERSION}
        </p>
        {updateMismatch && serverVersion && (
          <div className="app-update" role="alert">
            <p>{ru.appUpdateMismatch.replace('{client}', APP_VERSION).replace('{server}', serverVersion)}</p>
            <button className="secondary" type="button" onClick={() => window.location.reload()}>
              {ru.appUpdate}
            </button>
          </div>
        )}
      </section>
      {install}
      <section className="services">
        <h2>{ru.heading}</h2>
        <dl>
          {services.map((service) => (
            <div key={service.label}>
              <dt>{service.label}</dt>
              <dd className={service.error ? 'error' : ''}>{service.state}</dd>
            </div>
          ))}
        </dl>
        <button
          className="secondary"
          type="button"
          disabled={busy}
          onClick={() => {
            setCopy('idle');
            setAttempt((value) => value + 1);
          }}
        >
          {ru.retry}
        </button>
        <details className="app-details">
          <summary>{ru.appDetails}</summary>
          <dl>
            {detailRows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          <button className="secondary app-copy" type="button" onClick={() => void copyDetails()}>
            {ru.appCopy}
          </button>
          {copy === 'done' && (
            <p className="success app-copy-status" role="status">
              {ru.appCopied}
            </p>
          )}
          {copy === 'error' && (
            <p className="error app-copy-status" role="alert">
              {ru.appCopyError}
            </p>
          )}
        </details>
      </section>
    </>
  );
}
