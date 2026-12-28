import { SkipLink } from './skip-link';
import { useEffect, useState, type FormEvent } from 'react';
import { Dialog } from './finance';
import { formValues } from './api';
import { ru } from './ru';
import {
  clearOfflineRuntime,
  OFFLINE_READ_TTL,
  offlineRuntimeMeta,
  readOfflineStatus,
  unlockOffline,
  unlockOfflineBiometric,
  wipeOffline,
  type OfflineSnapshot,
  type OfflineStatus,
} from './offline';
import { biometricSupported } from './offline-biometric';
import { ScreenPath } from './screen-path';
import { useAppRouter } from './routing/app-router';
import { Workspace } from './workspace';
import { SyncIndicator, useOfflineQueue } from './outbox-ui';

export function OfflineLock({
  onUnlocked,
  onRetry,
  onWiped,
}: {
  onUnlocked: (snapshot: OfflineSnapshot) => void;
  onRetry: () => void;
  onWiped: () => void;
}) {
  const [status, setStatus] = useState<OfflineStatus>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);

  useEffect(() => {
    void readOfflineStatus().then(setStatus);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const pin = formValues(new FormData(form)).pin ?? '';
    form.reset();
    setBusy(true);
    setError('');
    const result = await unlockOffline(pin);
    setBusy(false);
    if (result.ok) {
      onUnlocked(result.snapshot);
      return;
    }
    if (result.reason === 'pin') setError(ru.offlineWrongPin + ' · ' + (result.remaining ?? 0));
    else if (result.reason === 'blocked') {
      setStatus((current) => (current ? { ...current, blocked: true, pinFailures: 5 } : current));
      setError('');
    } else if (result.reason === 'expired') setError(ru.offlineExpired);
    else if (result.reason === 'missing') setError(ru.offlineNoData);
    else setError(ru.connectionError);
  }

  async function biometricUnlock() {
    setBusy(true);
    setError('');
    const result = await unlockOfflineBiometric();
    setBusy(false);
    if (result.ok) {
      onUnlocked(result.snapshot);
      return;
    }
    if (result.reason === 'blocked') setError(ru.offlineBlocked);
    else if (result.reason === 'expired') setError(ru.offlineExpired);
    else setError(ru.offlineBiometricFailed);
  }

  async function wipe() {
    setBusy(true);
    await wipeOffline();
    clearOfflineRuntime();
    setBusy(false);
    onWiped();
  }

  if (!status)
    return (
      <p role="status" className="offline-screen">
        {ru.wait}
      </p>
    );

  return (
    <form className="offline-screen" onSubmit={submit}>
      <h1>{ru.offlineTitle}</h1>
      {status.enabled ? (
        <>
          <p>{ru.offlineHint}</p>
          {status.blocked && (
            <p role="alert" className="error">
              {ru.offlineBlocked}
            </p>
          )}
          {status.lastSyncAt && Date.now() - status.lastSyncAt > OFFLINE_READ_TTL && (
            <p role="alert" className="error">
              {ru.offlineExpired}
            </p>
          )}
          <label>
            {ru.pin}
            <input
              type="password"
              name="pin"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button disabled={busy || status.blocked} className="secondary">
            {busy ? ru.wait : ru.offlineUnlock}
          </button>
          {status.biometric && biometricSupported() && (
            <button
              type="button"
              className="secondary"
              disabled={busy || status.blocked}
              onClick={() => void biometricUnlock()}
            >
              {ru.offlineBiometricUnlock}
            </button>
          )}
        </>
      ) : (
        <p>{ru.offlineNoData}</p>
      )}
      <button type="button" className="plain" disabled={busy} onClick={onRetry}>
        {ru.retry}
      </button>
      {confirmExit ? (
        <>
          <p role="alert" className="error">
            {ru.offlineExitWarning}
          </p>
          <button type="button" className="error" disabled={busy} onClick={() => void wipe()}>
            {ru.offlineExit}
          </button>
          <button type="button" className="plain" disabled={busy} onClick={() => setConfirmExit(false)}>
            {ru.cancel}
          </button>
        </>
      ) : (
        <button type="button" className="plain" disabled={busy} onClick={() => setConfirmExit(true)}>
          {ru.offlineExit}
        </button>
      )}
    </form>
  );
}

export function OfflineWorkspace({
  snapshot,
  onLock,
  onExit,
}: {
  snapshot: OfflineSnapshot;
  onLock: () => void;
  onExit: () => void;
}) {
  const router = useAppRouter();
  const [confirmExit, setConfirmExit] = useState(false);
  const queue = useOfflineQueue();
  const meta = offlineRuntimeMeta();
  const lastSync = meta?.lastSyncAt ? new Date(meta.lastSyncAt).toLocaleString('ru-RU') : '';
  const pending = queue.commands.length;
  const path = router.pathModel;
  return (
    <div className="workspace offline-workspace">
      <SkipLink />
      <ScreenPath
        brand={path.brand}
        nodes={path.nodes}
        navLabel={ru.screenPath.nav}
        homeLabel={ru.screenPath.homeShort.toLowerCase()}
        onNavigate={(href) => router.navigate(href)}
        actions={
          <>
            <span className="badge offline-badge">{ru.offlineMode}</span>
            <SyncIndicator />
            {lastSync && (
              <small>
                {ru.offlineLastSync} · {lastSync}
              </small>
            )}
            <button className="secondary" onClick={onLock}>
              {ru.offlineLock}
            </button>
            <button className="plain" onClick={() => setConfirmExit(true)}>
              {ru.logout}
            </button>
          </>
        }
      />
      <p className="offline-banner" role="status">
        {ru.offlineBanner} · {ru.offlineBannerHint}
        {pending > 0 && ' · ' + ru.offlineSyncPreliminary}
      </p>
      <Workspace offline viewerId={snapshot.userId} invite="" />
      {confirmExit && (
        <Dialog close={() => setConfirmExit(false)}>
          <h2>{ru.offlineExit}</h2>
          <p className="error">{ru.offlineExitWarning}</p>
          <button className="error" onClick={onExit}>
            {ru.offlineExit}
          </button>
          <button className="plain" onClick={() => setConfirmExit(false)}>
            {ru.cancel}
          </button>
        </Dialog>
      )}
    </div>
  );
}
