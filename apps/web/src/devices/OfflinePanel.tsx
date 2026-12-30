import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { DeviceList } from '../contracts';
import { formValues } from '../api';
import { request } from '../security';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { formatDateTime } from '../timezone';
import { devicesRu } from './devices-ru';
import {
  enableOffline,
  offlineClientSupported,
  offlineCryptoSupported,
  readOfflineStatus,
  removeOfflineBiometric,
  syncOfflineCache,
  wipeOffline,
  type OfflineStatus,
} from '../offline';
import { biometricSupported, enrollOfflineBiometric } from '../offline-biometric';

const offlineSchema = {
  parse(value: unknown) {
    return value as { trustedUntil: string; idleMinutes: number };
  },
};

export function OfflinePanel({
  userId,
  list,
  loadError,
  reloadDevices,
}: {
  userId: string;
  list: DeviceList | undefined;
  loadError?: string | undefined;
  reloadDevices: () => Promise<void>;
}) {
  const [offline, setOffline] = useState<OfflineStatus>();
  const [form, setForm] = useState<'offline' | 'bio' | null>(null);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineError, setOfflineError] = useState('');
  const [offlineMessage, setOfflineMessage] = useState('');
  const [offlineConfirm, setOfflineConfirm] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState('');
  const [bioMessage, setBioMessage] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const offlineDisableRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    void readOfflineStatus().then(setOffline);
  }, []);

  useEffect(() => {
    if (form) headingRef.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      returnFocus.current = false;
      sectionHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [form]);

  function closeOfflineConfirm() {
    setOfflineConfirm(false);
    requestAnimationFrame(() => offlineDisableRef.current?.focus({ preventScroll: true }));
  }

  const current = list?.devices.find((device) => device.isCurrent);

  async function enable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const values = formValues(new FormData(target));
    if (values.pin !== values.repeat) return setOfflineError(settingsRu.pinMismatch);
    if (!/^\d{6}$/.test(values.pin ?? '')) return setOfflineError(ru.pinHint);
    setOfflineBusy(true);
    setOfflineError('');
    setOfflineMessage('');
    try {
      const result = await request('devices/offline', offlineSchema, values);
      await enableOffline(userId, values.pin ?? '', result.trustedUntil, result.idleMinutes);
      const synced = await syncOfflineCache(true);
      setOffline(await readOfflineStatus());
      returnFocus.current = true;
      setForm(null);
      target.reset();
      setOfflineMessage(synced ? settingsRu.offlineEnabled : settingsRu.offlineSyncError);
      if (!synced) setOfflineError(settingsRu.offlineSyncError);
      await reloadDevices();
    } catch {
      setOfflineError(settingsRu.offlineEnableError);
    } finally {
      setOfflineBusy(false);
    }
  }

  async function refreshOffline() {
    setOfflineBusy(true);
    setOfflineError('');
    setOfflineMessage('');
    try {
      const synced = await syncOfflineCache(true);
      await reloadDevices();
      setOffline(await readOfflineStatus());
      if (synced) setOfflineMessage(settingsRu.offlineSynced);
      else setOfflineError(settingsRu.offlineSyncError);
    } catch {
      setOfflineError(settingsRu.offlineSyncError);
    } finally {
      setOfflineBusy(false);
    }
  }

  async function removeOffline() {
    setOfflineBusy(true);
    setOfflineError('');
    setOfflineMessage('');
    try {
      await wipeOffline();
      setOfflineConfirm(false);
      setOffline(await readOfflineStatus());
      setOfflineMessage(settingsRu.offlineDisabled);
    } finally {
      setOfflineBusy(false);
    }
  }

  async function enableBiometric(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    setBioBusy(true);
    setBioError('');
    setBioMessage('');
    try {
      const result = await enrollOfflineBiometric(values.password ?? '', values.code ?? '', values.pin ?? '');
      if (result.ok) {
        setOffline(await readOfflineStatus());
        returnFocus.current = true;
        setForm(null);
        setBioMessage(settingsRu.offlineBiometricEnabledOk);
      } else if (result.error === 'prf') {
        setBioError(settingsRu.offlineBiometricPrfUnsupported);
      } else if (result.error === 'enroll' || result.error === 'device' || result.error === 'register') {
        setBioError(settingsRu.offlineBiometricWebauthnError);
      } else if (result.error === 'blocked') setBioError(ru.offlineBlocked);
      else if (result.error === 'expired') setBioError(ru.offlineExpired);
      else setBioError(settingsRu.offlineBiometricEnableError);
    } catch {
      setBioError(settingsRu.offlineBiometricEnableError);
    } finally {
      setBioBusy(false);
    }
  }

  async function disableBiometric() {
    setBioBusy(true);
    setBioError('');
    setBioMessage('');
    try {
      await removeOfflineBiometric();
      setOffline(await readOfflineStatus());
      setBioMessage(settingsRu.offlineBiometricDisabled);
    } finally {
      setBioBusy(false);
    }
  }

  if (form === 'bio')
    return (
      <form className="device-form" onSubmit={enableBiometric}>
        <h3 className="settings-subtitle" tabIndex={-1} ref={headingRef}>
          {settingsRu.offlineBiometricEnable}
        </h3>
        <p>{settingsRu.offlineBiometricHint}</p>
        <label>
          {ru.pin}
          <input
            type="password"
            inputMode="numeric"
            name="pin"
            autoComplete="off"
            required
            pattern="[0-9]{6}"
            maxLength={6}
          />
        </label>
        <label>
          {ru.password}
          <input type="password" autoComplete="current-password" required name="password" />
        </label>
        {list?.totp && (
          <label>
            {ru.factor}
            <input name="code" autoComplete="one-time-code" required />
          </label>
        )}
        {bioError && (
          <p role="alert" className="error">
            {bioError}
          </p>
        )}
        <button disabled={bioBusy}>{bioBusy ? ru.wait : settingsRu.offlineBiometricEnable}</button>
        <button
          type="button"
          className="plain"
          disabled={bioBusy}
          onClick={() => {
            setBioError('');
            setForm(null);
            returnFocus.current = true;
          }}
        >
          {ru.cancel}
        </button>
      </form>
    );

  if (form === 'offline')
    return (
      <form className="device-form" onSubmit={enable}>
        <h3 className="settings-subtitle" tabIndex={-1} ref={headingRef}>
          {settingsRu.offlineEnable}
        </h3>
        <p>{settingsRu.offlineEnableHint}</p>
        <p>{settingsRu.offlinePinHint}</p>
        <p className="error">{settingsRu.offlineDataWarning}</p>
        <div className="pin-row">
          <label>
            {ru.pin}
            <input
              type="password"
              inputMode="numeric"
              name="pin"
              autoComplete="off"
              required
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
          <label>
            {settingsRu.repeatPin}
            <input
              type="password"
              inputMode="numeric"
              name="repeat"
              autoComplete="off"
              required
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
        </div>
        <label>
          {ru.password}
          <input type="password" autoComplete="current-password" required name="password" />
        </label>
        {list?.totp && (
          <label>
            {ru.factor}
            <input name="code" autoComplete="one-time-code" required />
          </label>
        )}
        {offlineError && (
          <p role="alert" className="error">
            {offlineError}
          </p>
        )}
        <button disabled={offlineBusy}>{offlineBusy ? ru.wait : ru.save}</button>
        <button
          type="button"
          className="plain"
          disabled={offlineBusy}
          onClick={() => {
            setOfflineError('');
            setForm(null);
            returnFocus.current = true;
          }}
        >
          {ru.cancel}
        </button>
      </form>
    );

  return (
    <section id="settings-offline" className="offline-panel">
      <h3 className="settings-subtitle" tabIndex={-1} ref={sectionHeadingRef}>
        {ru.offlineMode}
      </h3>
      {offlineMessage && (
        <p className="success" role="status">
          {offlineMessage}
        </p>
      )}
      {offlineError && (
        <p className="error" role="alert">
          {offlineError}
        </p>
      )}
      {offlineClientSupported() ? (
        offline?.enabled ? (
          <>
            <p>{settingsRu.offlineEnabled}</p>
            {offline.lastSyncAt ? (
              <small>
                {ru.offlineLastSync} · {formatDateTime(new Date(offline.lastSyncAt))}
              </small>
            ) : (
              <small>{settingsRu.offlineSyncError}</small>
            )}
            {offline.blocked && (
              <p className="error" role="alert">
                {ru.offlineBlocked}
              </p>
            )}
            <button
              type="button"
              className="secondary"
              disabled={offlineBusy}
              onClick={() => void refreshOffline()}
            >
              {offlineBusy ? ru.wait : settingsRu.offlineSync}
            </button>
            {bioMessage && (
              <p className="success" role="status">
                {bioMessage}
              </p>
            )}
            {bioError && (
              <p className="error" role="alert">
                {bioError}
              </p>
            )}
            {offline.biometric ? (
              <>
                <p>{settingsRu.offlineBiometricEnabled}</p>
                <button
                  type="button"
                  className="plain error"
                  disabled={bioBusy}
                  onClick={() => void disableBiometric()}
                >
                  {settingsRu.offlineBiometricDisable}
                </button>
              </>
            ) : biometricSupported() ? (
              <>
                <p>{settingsRu.offlineBiometricHint}</p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    returnFocus.current = true;
                    setForm('bio');
                  }}
                >
                  {settingsRu.offlineBiometricEnable}
                </button>
              </>
            ) : (
              <p>{settingsRu.offlineBiometricUnsupported}</p>
            )}
            {offlineConfirm ? (
              <div
                className="offline-confirm"
                role="group"
                aria-label={settingsRu.offlineDisable}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || offlineBusy) return;
                  event.preventDefault();
                  closeOfflineConfirm();
                }}
              >
                <p className="error" role="alert">
                  {ru.offlineExitWarning}
                </p>
                <div className="settings-dialog-actions">
                  <button
                    type="button"
                    className="danger-button"
                    disabled={offlineBusy}
                    onClick={() => void removeOffline()}
                  >
                    {settingsRu.offlineDisable}
                  </button>
                  <button
                    type="button"
                    className="plain"
                    disabled={offlineBusy}
                    autoFocus
                    onClick={closeOfflineConfirm}
                  >
                    {ru.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="plain error"
                ref={offlineDisableRef}
                onClick={() => setOfflineConfirm(true)}
              >
                {settingsRu.offlineDisable}
              </button>
            )}
          </>
        ) : current?.trustedUntil ? (
          offlineCryptoSupported() ? (
            <>
              <p>{settingsRu.offlineEnableHint}</p>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  returnFocus.current = true;
                  setForm('offline');
                }}
              >
                {settingsRu.offlineEnable}
              </button>
            </>
          ) : (
            <p className="error">{ru.offlineCryptoUnavailable}</p>
          )
        ) : loadError ? (
          <p className="error" role="alert">
            {loadError}
          </p>
        ) : list && !current?.trustedUntil ? (
          <p>{settingsRu.offlineNeedTrust}</p>
        ) : (
          <p role="status">{devicesRu.loading}</p>
        )
      ) : (
        <p>{settingsRu.offlineTelegramUnavailable}</p>
      )}
    </section>
  );
}
