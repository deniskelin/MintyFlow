import { useEffect, useRef, useState, type FormEvent } from 'react';
import { canUseKey, keyLogin, request } from './security';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { formatDateTime } from './timezone';
import { formValues, parseResponse } from './api';
import { Dialog } from './finance';
import {
  DEFAULT_DEVICE_IDLE_MINUTES,
  DEFAULT_TRUST_DAYS,
  deviceListSchema,
  MAX_DEVICE_IDLE_MINUTES,
  MAX_TRUST_DAYS,
  trustedSessionSchema,
  unlockErrorSchema,
  updateDeviceResponseSchema,
  type DeviceList,
} from './contracts';
import {
  enableOffline,
  offlineClientSupported,
  offlineCryptoSupported,
  offlinePrivateKeyAvailable,
  readOfflineStatus,
  removeOfflineBiometric,
  syncOfflineCache,
  unlockOfflineBiometric,
  updateOfflinePin,
  updateOfflineTrust,
  wipeOffline,
  type OfflineStatus,
} from './offline';
import { biometricSupported, enrollOfflineBiometric } from './offline-biometric';

const offlineSchema = {
  parse(value: unknown) {
    return value as { trustedUntil: string; idleMinutes: number };
  },
};

// Срок доверия хранится абсолютной датой; в форме изменения PIN показываем оставшиеся дни.
function trustDaysLeft(trustedUntil?: string | null) {
  if (!trustedUntil) return DEFAULT_TRUST_DAYS;
  const remaining = Date.parse(trustedUntil) - Date.now();
  if (!Number.isFinite(remaining)) return DEFAULT_TRUST_DAYS;
  return Math.min(MAX_TRUST_DAYS, Math.max(1, Math.round(remaining / 86400000)));
}

export function Devices({
  userId,
  onChange,
  onDeviceChange,
  onForgetCurrent,
}: {
  userId: string;
  onChange: () => void;
  onDeviceChange?: (() => void) | undefined;
  onForgetCurrent: () => Promise<void>;
}) {
  const [list, setList] = useState<DeviceList>();
  const [edit, setEdit] = useState<'info' | 'set' | 'change' | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgetId, setForgetId] = useState<string>();
  const [forgetError, setForgetError] = useState('');
  const [offline, setOffline] = useState<OfflineStatus>();
  const [offlineForm, setOfflineForm] = useState(false);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineError, setOfflineError] = useState('');
  const [offlineMessage, setOfflineMessage] = useState('');
  const [offlineConfirm, setOfflineConfirm] = useState(false);
  const [bioForm, setBioForm] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState('');
  const [bioMessage, setBioMessage] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const offlineDisableRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const formMode = bioForm ? 'bio' : offlineForm ? 'offline' : edit;

  function closeOfflineConfirm() {
    setOfflineConfirm(false);
    requestAnimationFrame(() => offlineDisableRef.current?.focus({ preventScroll: true }));
  }

  function jumpTo(id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ block: 'start' });
    target.querySelector<HTMLElement>('h2, h3')?.focus({ preventScroll: true });
  }
  async function load() {
    try {
      setList(await request('devices', deviceListSchema));
    } catch {
      setError(ru.connectionError);
    }
    setOffline(await readOfflineStatus());
  }
  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (formMode) headingRef.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      returnFocus.current = false;
      listHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [formMode]);

  function openForm(mode: 'info' | 'set' | 'change') {
    returnFocus.current = true;
    setError('');
    setEdit(mode);
  }

  function closeForm() {
    setError('');
    setEdit(null);
  }

  async function enable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formValues(new FormData(form));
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
      setOfflineForm(false);
      form.reset();
      setOfflineMessage(synced ? settingsRu.offlineEnabled : settingsRu.offlineSyncError);
      if (!synced) setOfflineError(settingsRu.offlineSyncError);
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
      await load();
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
        setBioForm(false);
        setBioMessage(settingsRu.offlineBiometricEnabledOk);
      } else if (result.error === 'prf') {
        setBioError(settingsRu.offlineBiometricPrfUnsupported);
      } else if (result.error === 'enroll' || result.error === 'device' || result.error === 'register')
        setBioError(settingsRu.offlineBiometricWebauthnError);
      else if (result.error === 'blocked') setBioError(ru.offlineBlocked);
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

  function askForget(id: string) {
    setError('');
    setForgetError('');
    setForgetId(id);
  }

  function closeForget() {
    setForgetId(undefined);
    setForgetError('');
  }

  async function revoke(id: string) {
    setBusy(true);
    setForgetError('');
    setError('');
    try {
      await request('devices/revoke', null, { id });
      if (id === list?.current) {
        await onForgetCurrent();
        return;
      }
      closeForget();
      await load();
      onDeviceChange?.();
    } catch {
      setForgetError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function trust(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { pin, repeat, password, code } = formValues(new FormData(event.currentTarget));
    if (pin !== repeat) return setError(settingsRu.pinMismatch);
    setBusy(true);
    setError('');
    try {
      const trusted = await request('devices/trust', trustedSessionSchema, {
        name: current?.name ?? settingsRu.defaultDeviceName,
        pin,
        password,
        code,
      });
      const currentOffline = await readOfflineStatus();
      let preserved = false;
      if (currentOffline.enabled && currentOffline.userId === userId) {
        if (!offlinePrivateKeyAvailable() && currentOffline.biometric) await unlockOfflineBiometric(false, true);
        preserved = await updateOfflinePin(pin ?? '', trusted?.trustedUntil, trusted?.idleMinutes);
      }
      if (!preserved) await wipeOffline();
      onChange();
    } catch (e) {
      setError(e instanceof Error && e.message === ru.tooMany ? ru.tooMany : ru.confirmError);
    } finally {
      setBusy(false);
    }
  }

  async function updateInfo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const body: Record<string, string | number> = {
        name: values.name ?? '',
        password: values.password ?? '',
      };
      if (values.code) body.code = values.code;
      if (current?.trusted) {
        body.days = Number(values.days);
        body.idleMinutes = Number(values.idleMinutes);
      }
      const updated = await request('devices/update', updateDeviceResponseSchema, body);
      if (updated && (await readOfflineStatus()).enabled) {
        await updateOfflineTrust(updated.trustedUntil ?? undefined, updated.idleMinutes);
      }
      returnFocus.current = true;
      setEdit(null);
      await load();
      onDeviceChange?.();
    } catch (e) {
      setError(e instanceof Error && e.message === ru.tooMany ? ru.tooMany : ru.confirmError);
    } finally {
      setBusy(false);
    }
  }

  const current = list?.devices.find((d) => d.id === list.current);
  const forgetTarget = list?.devices.find((d) => d.id === forgetId);
  const forgetIsCurrent = !!forgetTarget && forgetTarget.id === list?.current;
  if (bioForm)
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
            setBioForm(false);
            returnFocus.current = true;
          }}
        >
          {ru.cancel}
        </button>
      </form>
    );
  if (offlineForm)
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
            setOfflineForm(false);
            returnFocus.current = true;
          }}
        >
          {ru.cancel}
        </button>
      </form>
    );
  if (edit === 'info')
    return (
      <form className="device-form" key="info" onSubmit={updateInfo}>
        <h3 className="settings-subtitle" tabIndex={-1} ref={headingRef}>
          {settingsRu.editDevice}
        </h3>
        <p>{settingsRu.deviceInfoHint}</p>
        <label>
          {settingsRu.deviceName}
          <input required name="name" maxLength={64} defaultValue={current?.name ?? ''} />
        </label>
        {current?.trusted ? (
          <>
            <label>
              {settingsRu.trustDays}
              <input
                type="number"
                min={1}
                max={MAX_TRUST_DAYS}
                defaultValue={trustDaysLeft(current.trustedUntil)}
                required
                name="days"
              />
            </label>
            <label>
              {settingsRu.idle}
              <input
                type="number"
                min={1}
                max={MAX_DEVICE_IDLE_MINUTES}
                defaultValue={current.idleMinutes ?? DEFAULT_DEVICE_IDLE_MINUTES}
                required
                name="idleMinutes"
              />
            </label>
          </>
        ) : (
          <p className="tg-hint">{settingsRu.trustTermsAfterPin}</p>
        )}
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
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>{busy ? ru.wait : ru.save}</button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            closeForm();
            returnFocus.current = true;
          }}
        >
          {ru.back}
        </button>
      </form>
    );
  if (edit)
    return (
      <form className="device-form" key={edit} onSubmit={trust}>
        <h3 className="settings-subtitle" tabIndex={-1} ref={headingRef}>
          {edit === 'change' ? settingsRu.changePin : settingsRu.setPin}
        </h3>
        <p>{settingsRu.deviceHint}</p>
        {offline?.enabled && <p className="error">{settingsRu.offlineRewrapWarning}</p>}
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
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>
          {busy ? ru.wait : edit === 'change' ? settingsRu.savePin : settingsRu.trust}
        </button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            closeForm();
            returnFocus.current = true;
          }}
        >
          {ru.back}
        </button>
      </form>
    );

  return (
    <div className="devices-panel">
      <nav className="settings-subnav" aria-label={settingsRu.devicesJumpLabel}>
        <button type="button" onClick={() => jumpTo('settings-devices')}>
          {settingsRu.devicesList}
        </button>
        <button type="button" onClick={() => jumpTo('settings-offline')}>
          {ru.offlineMode}
        </button>
        <button type="button" onClick={() => jumpTo('settings-journal')}>
          {ru.adminPanel.journalTitle}
        </button>
      </nav>
      <section id="settings-devices" className="devices-section settings-subsection">
        <h3 className="settings-subtitle" tabIndex={-1} ref={listHeadingRef}>
          {settingsRu.devicesList}
        </h3>
        <p>{settingsRu.sessionHint}</p>
        {list?.devices.map((device) => {
          const status =
            device.status === 'online'
              ? settingsRu.deviceOnline
              : device.status === 'locked'
                ? settingsRu.deviceLocked
                : settingsRu.deviceOffline;
          return (
            <div key={device.id} className="device">
              <div className="device-head">
                <strong>{device.name ?? settingsRu.unnamed}</strong>
                {device.id === list.current && <span className="badge">{settingsRu.thisDevice}</span>}
                <span className="badge">{status}</span>
              </div>
              <small>
                {(device.platform === 'Other' ? settingsRu.deviceOther : device.platform) +
                  ' · ' +
                  (device.browser === 'Other' ? settingsRu.deviceOther : device.browser)}
              </small>
              <small>
                {settingsRu.deviceIp}: {device.ip ?? settingsRu.deviceUnknownIp}
              </small>
              <small>
                {settingsRu.deviceLastSeen}: {formatDateTime(device.lastSeenAt)}
              </small>
              <small>
                {device.hasPin ? settingsRu.devicePinSet : settingsRu.devicePinNotSet} ·{' '}
                {device.trusted && device.trustedUntil
                  ? settingsRu.trustedUntil + ' ' + formatDateTime(device.trustedUntil)
                  : settingsRu.deviceNotTrusted}
              </small>
              <div className="device-actions">
                {device.id === list.current && (
                  <>
                    <button className="secondary device-action" disabled={busy} onClick={() => openForm('info')}>
                      {settingsRu.editDevice}
                    </button>
                    <button
                      className="secondary device-action"
                      disabled={busy}
                      onClick={() => openForm(device.trusted && device.hasPin ? 'change' : 'set')}
                    >
                      {device.trusted && device.hasPin ? settingsRu.changePin : settingsRu.setPin}
                    </button>
                  </>
                )}
                <button
                  disabled={busy}
                  className="device-action device-action-danger"
                  onClick={() => askForget(device.id)}
                >
                  {settingsRu.forgetDevice}
                </button>
              </div>
            </div>
          );
        })}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {forgetTarget && (
          <Dialog
            close={() => {
              if (!busy) closeForget();
            }}
          >
            <h2>{settingsRu.forgetTitle}</h2>
            <p>{forgetIsCurrent ? settingsRu.forgetCurrentWarning : settingsRu.forgetOtherWarning}</p>
            {forgetError && (
              <p className="error" role="alert">
                {forgetError}
              </p>
            )}
            <div className="settings-dialog-actions">
              <button className="danger-button" disabled={busy} onClick={() => void revoke(forgetTarget.id)}>
                {busy ? ru.wait : settingsRu.forgetDevice}
              </button>
              <button type="button" className="plain" disabled={busy} onClick={closeForget}>
                {ru.cancel}
              </button>
            </div>
          </Dialog>
        )}
      </section>
      <section id="settings-offline" className="offline-panel settings-subsection">
        <h3 className="settings-subtitle" tabIndex={-1}>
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
                  {ru.offlineLastSync} · {new Date(offline.lastSyncAt).toLocaleString('ru-RU')}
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
                      setBioForm(true);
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
                    setOfflineForm(true);
                  }}
                >
                  {settingsRu.offlineEnable}
                </button>
              </>
            ) : (
              <p className="error">{ru.offlineCryptoUnavailable}</p>
            )
          ) : (
            <p>{settingsRu.offlineNeedTrust}</p>
          )
        ) : (
          <p>{settingsRu.offlineTelegramUnavailable}</p>
        )}
      </section>
    </div>
  );
}

export function Locked({ refresh, logout }: { refresh: () => void; logout: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const pin = new FormData(form).get('pin');
    form.reset();
    setBusy(true);
    try {
      const result = await fetch('/api/auth/devices/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
        signal: AbortSignal.timeout(8000),
      });
      if (result.ok) refresh();
      else if (result.status === 401) {
        const { remaining } = await parseResponse(result, unlockErrorSchema);
        if (remaining > 0) setError(settingsRu.failedPin + ' ' + remaining);
        else refresh();
      } else setError(ru.connectionError);
    } catch {
      setError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function passkey() {
    setBusy(true);
    try {
      await keyLogin();
      refresh();
    } catch {
      setError(ru.passkeyError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={unlock}>
      <h1>{settingsRu.locked}</h1>
      <label>
        {ru.pin}
        <input
          type="password"
          name="pin"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{6}"
          autoFocus
          maxLength={6}
          required
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button disabled={busy}>{settingsRu.unlock}</button>
      {canUseKey && (
        <button type="button" className="secondary key-login" disabled={busy} onClick={passkey}>
          {ru.passkeyLogin}
        </button>
      )}
      <button type="button" className="plain" disabled={busy} onClick={logout}>
        {settingsRu.usePassword}
      </button>
    </form>
  );
}
