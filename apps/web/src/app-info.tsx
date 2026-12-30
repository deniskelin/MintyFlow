import { signalSystem } from './system-notifications-source';
import { useEffect, useRef, useState } from 'react';
import { APP_BUILD, APP_VERSION } from './build-info';
import { useInstall } from './install';
import { readOfflineStatus, type OfflineStatus } from './offline';
import { settingsRu } from './settings-ru';
import { checkHealth, currentAppMode, type AppMode, type HealthCheck } from './system-info';
import {
  formatInfoRows,
  prepareSupportCopy,
  prepareSupportDetails,
  prepareSystemStatus,
  prepareTechnicalDiagnostics,
  type ServiceWorkerRegistrationState,
} from './about-info';
import { usePwaUpdate } from './pwa-update-context';
import { useAppRouter } from './routing/app-router';
import type { PwaUpdateReason, PwaUpdateSnapshot } from './pwa-update';

type CopyState = { status: 'idle' } | { status: 'done' } | { status: 'error'; manual: string };

type DiagnosticsState = {
  registration: ServiceWorkerRegistrationState;
  active: boolean | undefined;
  cachePresent: boolean | undefined;
  cacheVersion: string | undefined;
};

const emptyDiagnostics: DiagnosticsState = {
  registration: 'unknown',
  active: undefined,
  cachePresent: undefined,
  cacheVersion: undefined,
};

function reasonText(reason: PwaUpdateReason | null): string {
  switch (reason) {
    case 'clients-open':
      return settingsRu.appUpdateReasonClientsOpen;
    case 'check-failed':
      return settingsRu.appUpdateReasonCheckFailed;
    case 'unsupported':
      return settingsRu.appUpdateReasonUnsupported;
    case 'activation-timeout':
      return settingsRu.appUpdateReasonActivationTimeout;
    case 'install-failed':
      return settingsRu.appUpdateReasonInstallFailed;
    case 'network':
      return settingsRu.appUpdateReasonNetwork;
    case 'offline':
      return settingsRu.appUpdateReasonOffline;
    case 'active-timeout':
      return settingsRu.appUpdateReasonActiveTimeout;
    case 'unload-cancelled':
      return settingsRu.appUpdateReasonUnloadCancelled;
    case 'reload-failed':
      return settingsRu.appUpdateReasonReloadFailed;
    case 'client-mismatch':
      return settingsRu.appUpdateReasonClientMismatch;
    case 'api-unavailable':
      return settingsRu.appUpdateReasonApiUnavailable;
    case null:
      return settingsRu.appUnknown;
    default:
      return settingsRu.appUnknown;
  }
}

function phaseMessage(snapshot: PwaUpdateSnapshot): string | null {
  switch (snapshot.phase) {
    case 'preparing':
      return settingsRu.appUpdatePreparing;
    case 'installing':
      return settingsRu.appUpdateInstalling;
    case 'waiting':
      return settingsRu.appUpdateWaiting;
    case 'requesting-activation':
      return settingsRu.appUpdateRequesting;
    case 'reloading':
      return settingsRu.appUpdateReloading;
    case 'verifying':
      return settingsRu.appUpdateVerifying;
    case 'updated':
      return settingsRu.appUpdateUpdated;
    case 'updated-unverified':
      return settingsRu.appUpdateUpdatedUnverified.replace(
        '{target}',
        snapshot.targetVersion ?? snapshot.currentVersion,
      );
    case 'server-changed':
      return settingsRu.appUpdateServerChanged
        .replace('{client}', snapshot.currentVersion)
        .replace('{server}', snapshot.serverVersion ?? settingsRu.appUnknown);
    case 'not-updated':
      return settingsRu.appUpdateNotUpdated
        .replace('{target}', snapshot.targetVersion ?? settingsRu.appUnknown)
        .replace('{client}', snapshot.currentVersion);
    case 'failed':
    case 'refused':
    case 'needs-close':
      return settingsRu.appUpdateFailed.replace('{reason}', reasonText(snapshot.reason));
    case 'idle':
      return null;
    default:
      return null;
  }
}

function isUpdatingPhase(phase: PwaUpdateSnapshot['phase']) {
  return (
    phase === 'preparing' ||
    phase === 'installing' ||
    phase === 'waiting' ||
    phase === 'requesting-activation' ||
    phase === 'reloading' ||
    phase === 'verifying'
  );
}

async function readDiagnostics(): Promise<DiagnosticsState> {
  let registration: ServiceWorkerRegistrationState;
  let active: boolean | undefined;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    registration = 'unsupported';
  } else {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) registration = 'unregistered';
      else {
        registration = 'registered';
        active = Boolean(reg.active);
      }
    } catch {
      registration = 'unknown';
    }
  }
  let cachePresent: boolean | undefined;
  let cacheVersion: string | undefined;
  if (typeof caches !== 'undefined') {
    try {
      const keys = (await caches.keys()).filter((key) => key.startsWith('mintyflow-shell-')).sort();
      cachePresent = keys.length > 0;
      cacheVersion = keys.at(-1);
    } catch {
      /* Недоступность Cache Storage выводится как неизвестно. */
    }
  }
  return { registration, active, cachePresent, cacheVersion };
}

function InfoList({ rows }: { rows: readonly { key: string; label: string; value: string }[] }) {
  return (
    <dl className="app-rows">
      {rows.map((row) => (
        <div key={row.key}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ManualCopyField({ text }: { text: string }) {
  return (
    <textarea
      className="app-copy-manual"
      readOnly
      rows={Math.min(8, Math.max(3, text.split('\n').length))}
      aria-label={settingsRu.appManualCopyLabel}
      value={text}
      onFocus={(event) => event.currentTarget.select()}
    />
  );
}

function CopyStatus({ state, doneText, errorText }: { state: CopyState; doneText: string; errorText: string }) {
  if (state.status === 'done') {
    return (
      <p className="success app-copy-status" role="status">
        {doneText}
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <>
        <p className="error app-copy-status" role="alert">
          {errorText}
        </p>
        <ManualCopyField text={state.manual} />
      </>
    );
  }
  return null;
}

export function AppInfo({ timezone }: { timezone: string }) {
  const install = useInstall();
  const router = useAppRouter();
  const { updater, snapshot } = usePwaUpdate();
  const [mode] = useState<AppMode>(() => currentAppMode());
  const [health, setHealth] = useState<HealthCheck>({ status: 'checking' });
  const [offline, setOffline] = useState<OfflineStatus>();
  const [diagnostics, setDiagnostics] = useState<DiagnosticsState>(emptyDiagnostics);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [attempt, setAttempt] = useState(0);
  const [supportCopy, setSupportCopy] = useState<CopyState>({ status: 'idle' });
  const [diagnosticsCopy, setDiagnosticsCopy] = useState<CopyState>({ status: 'idle' });
  const requestSequence = useRef(0);
  const diagnosticsDetails = useRef<HTMLDetailsElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const updateOnline = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    updateOnline();
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    const sequence = ++requestSequence.current;
    setHealth((current) => ({ ...current, status: 'checking' }));
    setSupportCopy({ status: 'idle' });
    setDiagnosticsCopy({ status: 'idle' });
    void Promise.all([checkHealth(), readOfflineStatus().catch(() => undefined), readDiagnostics()]).then(
      ([nextHealth, nextOffline, nextDiagnostics]) => {
        if (sequence !== requestSequence.current) return;
        setHealth((current) => {
          const lastKnownVersion =
            nextHealth.serverVersion ?? nextHealth.lastKnownVersion ?? current.lastKnownVersion;
          const merged: HealthCheck = { ...nextHealth };
          if (lastKnownVersion) merged.lastKnownVersion = lastKnownVersion;
          return merged;
        });
        if (nextHealth.serverVersion && nextHealth.serverVersion !== APP_VERSION)
          signalSystem({ type: 'update', version: nextHealth.serverVersion });
        setOffline(nextOffline);
        setDiagnostics(nextDiagnostics);
      },
    );
  }, [attempt]);

  const busy = health.status === 'checking';
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const deviceHints =
    typeof navigator === 'undefined' ? undefined : { maxTouchPoints: Number(navigator.maxTouchPoints) || 0 };
  const systemRows = prepareSystemStatus({ clientVersion: APP_VERSION, health, timeZone: timezone });
  const supportRows = prepareSupportDetails({
    userAgent,
    deviceHints,
    appMode: mode,
    online,
    offline: offline
      ? {
          enabled: offline.enabled,
          lastSyncAt: offline.lastSyncAt,
          pendingOutbox: offline.pendingOutbox,
        }
      : undefined,
    timeZone: timezone,
  });
  const diagnosticRows = prepareTechnicalDiagnostics({
    buildId: APP_BUILD,
    serviceWorkerRegistration: diagnostics.registration,
    serviceWorkerActive: diagnostics.active,
    shellCachePresent: diagnostics.cachePresent,
    shellCacheVersion: diagnostics.cacheVersion,
    apiCheck: {
      status: health.status,
      checkedAt: health.checkedAt,
      latencyMs: health.latencyMs,
    },
    screenKey: router.route.key,
    timeZone: timezone,
  });
  const supportText = formatInfoRows(prepareSupportCopy(systemRows, supportRows));
  const diagnosticsText = formatInfoRows(diagnosticRows);

  async function copy(block: 'support' | 'diagnostics', text: string) {
    const setState = block === 'support' ? setSupportCopy : setDiagnosticsCopy;
    try {
      const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
      if (!clipboard) {
        setState({ status: 'error', manual: text });
        return;
      }
      await clipboard.writeText(text);
      setState({ status: 'done' });
    } catch {
      setState({ status: 'error', manual: text });
    }
  }

  function retryCheck() {
    if (busy) return;
    setAttempt((value) => value + 1);
  }

  function openDiagnostics() {
    if (diagnosticsDetails.current) diagnosticsDetails.current.open = true;
    const target = retryButton.current;
    if (target) {
      target.scrollIntoView({ block: 'center' });
      target.focus({ preventScroll: true });
    }
  }

  const freshServerVersion = busy ? undefined : health.serverVersion;
  const updateAvailable = Boolean(freshServerVersion && freshServerVersion !== APP_VERSION);
  const updating = snapshot ? isUpdatingPhase(snapshot.phase) : false;
  const message = snapshot ? phaseMessage(snapshot) : null;
  const retryTarget = freshServerVersion ?? snapshot?.targetVersion ?? undefined;

  return (
    <>
      <section className="app-overview app-section" aria-labelledby="app-overview-title">
        <h3 id="app-overview-title" className="app-section-title">
          {settingsRu.heading}
        </h3>
        <InfoList rows={systemRows} />
        {!busy && health.status !== 'online' && (
          <button className="plain app-open-diagnostics" type="button" onClick={openDiagnostics}>
            {settingsRu.appOpenDiagnostics}
          </button>
        )}
      </section>
      <section className="app-install app-section" aria-label={settingsRu.appInstallTitle}>
        {install}
      </section>
      <div className="settings-pair app-pair">
        <section className="app-section app-support" aria-labelledby="app-support-title">
          <details className="app-details">
            <summary id="app-support-title">{settingsRu.appDetails}</summary>
            <InfoList rows={supportRows} />
            <button
              className="secondary app-copy"
              type="button"
              disabled={busy}
              onClick={() => void copy('support', supportText)}
            >
              {settingsRu.appCopySupport}
            </button>
            <CopyStatus
              state={supportCopy}
              doneText={settingsRu.appCopied}
              errorText={settingsRu.appCopySupportError}
            />
          </details>
        </section>
        <section className="app-section app-diagnostics" aria-labelledby="app-diagnostics-title">
          <details className="app-details" ref={diagnosticsDetails}>
            <summary id="app-diagnostics-title">{settingsRu.appDiagnosticsTitle}</summary>
            <InfoList rows={diagnosticRows} />
            <div className="app-actions">
              <button className="secondary" type="button" ref={retryButton} disabled={busy} onClick={retryCheck}>
                {settingsRu.appRetryCheck}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => void copy('diagnostics', diagnosticsText)}
              >
                {settingsRu.appDiagnosticsCopy}
              </button>
            </div>
            <CopyStatus
              state={diagnosticsCopy}
              doneText={settingsRu.appDiagnosticsCopied}
              errorText={settingsRu.appDiagnosticsCopyError}
            />
          </details>
        </section>
      </div>
      {(updateAvailable || (snapshot && snapshot.phase !== 'idle')) && (
        <section className="app-section app-update" aria-labelledby="app-update-title">
          <h3 id="app-update-title" className="app-section-title">
            {settingsRu.appUpdateSectionTitle}
          </h3>
          {updateAvailable && freshServerVersion && (
            <div className="app-update" role="alert">
              <p>
                {settingsRu.appUpdateMismatch
                  .replace('{client}', APP_VERSION)
                  .replace('{server}', freshServerVersion)}
              </p>
              <button
                className="secondary"
                type="button"
                disabled={!updater || updating}
                onClick={() => updater && void updater.startUpdate(freshServerVersion)}
              >
                {updating ? settingsRu.appUpdateWaiting : settingsRu.appUpdate}
              </button>
            </div>
          )}
          {snapshot && message && (
            <p
              className={
                snapshot.phase === 'failed' || snapshot.phase === 'refused' || snapshot.phase === 'needs-close'
                  ? 'error'
                  : 'tg-hint'
              }
              role={
                snapshot.phase === 'failed' || snapshot.phase === 'refused' || snapshot.phase === 'needs-close'
                  ? 'alert'
                  : 'status'
              }
            >
              {message}
            </p>
          )}
          {snapshot && snapshot.phase === 'updated-unverified' && updater && (
            <button className="secondary" type="button" onClick={() => void updater.recheckVersion()}>
              {settingsRu.appUpdateRecheck}
            </button>
          )}
          {snapshot &&
            updater &&
            snapshot.canRetry &&
            retryTarget &&
            snapshot.phase !== 'updated' &&
            snapshot.phase !== 'updated-unverified' && (
              <button
                className="secondary"
                type="button"
                disabled={updating}
                onClick={() => void updater.retry(retryTarget)}
              >
                {settingsRu.appUpdateRetry}
              </button>
            )}
          {snapshot && (snapshot.phase === 'not-updated' || snapshot.phase === 'failed') && (
            <button className="plain" type="button" onClick={() => window.location.reload()}>
              {settingsRu.appUpdateManualReload}
            </button>
          )}
        </section>
      )}
      <section className="app-section app-links" aria-labelledby="app-links-title">
        <h3 id="app-links-title" className="app-section-title">
          {settingsRu.appLinksTitle}
        </h3>
        <ul className="app-links-list">
          <li>
            <a href="https://github.com/deniskelin/MintyFlow" target="_blank" rel="noopener noreferrer">
              {settingsRu.appGitHubLink}
            </a>
          </li>
          <li>
            <a href="https://t.me/deniskelin" target="_blank" rel="noopener noreferrer">
              {settingsRu.appTelegramLink}
            </a>
          </li>
        </ul>
      </section>
    </>
  );
}
