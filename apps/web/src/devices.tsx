import { useEffect, useState, type FormEvent } from 'react';
import { canUseKey, keyLogin, request } from './security';
import { ru } from './ru';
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

  async function enable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formValues(new FormData(form));
    if (values.pin !== values.repeat) return setOfflineError(ru.pinMismatch);
    if (!/^\d{6}$/.test(values.pin ?? '')) return setOfflineError(ru.pinHint);
    setOfflineBusy(true);
    setOfflineError('');
    setOfflineMessage('');
    try {
      const result = await request('devices/offline', offlineSchema, values);
      await enableOffline(userId, values.pin ?? '', result.trustedUntil, result.idleMinutes);
      const synced = await syncOfflineCache(true);
      setOffline(await readOfflineStatus());
      setOfflineForm(false);
      form.reset();
      setOfflineMessage(synced ? ru.offlineEnabled : ru.offlineSyncError);
      if (!synced) setOfflineError(ru.offlineSyncError);
    } catch {
      setOfflineError(ru.offlineEnableError);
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
      if (synced) setOfflineMessage(ru.offlineSynced);
      else setOfflineError(ru.offlineSyncError);
    } catch {
      setOfflineError(ru.offlineSyncError);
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
      setOfflineMessage(ru.offlineDisabled);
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
        setBioForm(false);
        setBioMessage(ru.offlineBiometricEnabledOk);
      } else if (result.error === 'prf') {
        setBioError(ru.offlineBiometricPrfUnsupported);
      } else if (result.error === 'enroll' || result.error === 'device' || result.error === 'register')
        setBioError(ru.offlineBiometricWebauthnError);
      else if (result.error === 'blocked') setBioError(ru.offlineBlocked);
      else if (result.error === 'expired') setBioError(ru.offlineExpired);
      else setBioError(ru.offlineBiometricEnableError);
    } catch {
      setBioError(ru.offlineBiometricEnableError);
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
      setBioMessage(ru.offlineBiometricDisabled);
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
    if (pin !== repeat) return setError(ru.pinMismatch);
    setBusy(true);
    setError('');
    try {
      const trusted = await request('devices/trust', trustedSessionSchema, {
        name: current?.name ?? ru.defaultDeviceName,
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
        <h2>{ru.offlineBiometricEnable}</h2>
        <p>{ru.offlineBiometricHint}</p>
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
        <button disabled={bioBusy}>{bioBusy ? ru.wait : ru.offlineBiometricEnable}</button>
        <button
          type="button"
          className="plain"
          disabled={bioBusy}
          onClick={() => {
            setBioError('');
            setBioForm(false);
          }}
        >
          {ru.cancel}
        </button>
      </form>
    );
  if (offlineForm)
    return (
      <form className="device-form" onSubmit={enable}>
        <h2>{ru.offlineEnable}</h2>
        <p>{ru.offlineEnableHint}</p>
        <p>{ru.offlinePinHint}</p>
        <p className="error">{ru.offlineDataWarning}</p>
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
            {ru.repeatPin}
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
          }}
        >
          {ru.cancel}
        </button>
      </form>
    );
  if (edit === 'info')
    return (
      <form className="device-form" key="info" onSubmit={updateInfo}>
        <h2>{ru.editDevice}</h2>
        <p>{ru.deviceInfoHint}</p>
        <label>
          {ru.deviceName}
          <input required name="name" maxLength={64} defaultValue={current?.name ?? ''} />
        </label>
        {current?.trusted ? (
          <>
            <label>
              {ru.trustDays}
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
              {ru.idle}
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
          <p className="tg-hint">{ru.trustTermsAfterPin}</p>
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
            setError('');
            setEdit(null);
          }}
        >
          {ru.back}
        </button>
      </form>
    );
  if (edit)
    return (
      <form className="device-form" key={edit} onSubmit={trust}>
        <h2>{edit === 'change' ? ru.changePin : ru.setPin}</h2>
        <p>{ru.deviceHint}</p>
        {offline?.enabled && <p className="error">{ru.offlineRewrapWarning}</p>}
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
            {ru.repeatPin}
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
        <button disabled={busy}>{busy ? ru.wait : edit === 'change' ? ru.savePin : ru.trust}</button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setError('');
            setEdit(null);
          }}
        >
          {ru.back}
        </button>
      </form>
    );

  return (
    <div className="devices-panel">
      <h2>{ru.devicesList}</h2>
      <p>{ru.sessionHint}</p>
      {list?.devices.map((device) => {
        const status =
          device.status === 'online'
            ? ru.deviceOnline
            : device.status === 'locked'
              ? ru.deviceLocked
              : ru.deviceOffline;
        return (
          <div key={device.id} className="device">
            <div className="device-head">
              <strong>{device.name ?? ru.unnamed}</strong>
              {device.id === list.current && <span className="badge">{ru.thisDevice}</span>}
              <span className="badge">{status}</span>
            </div>
            <small>
              {(device.platform === 'Other' ? ru.deviceOther : device.platform) +
                ' · ' +
                (device.browser === 'Other' ? ru.deviceOther : device.browser)}
            </small>
            <small>
              {ru.deviceIp}: {device.ip ?? ru.deviceUnknownIp}
            </small>
            <small>
              {ru.deviceLastSeen}: {formatDateTime(device.lastSeenAt)}
            </small>
            <small>
              {device.hasPin ? ru.devicePinSet : ru.devicePinNotSet} ·{' '}
              {device.trusted && device.trustedUntil
                ? ru.trustedUntil + ' ' + formatDateTime(device.trustedUntil)
                : ru.deviceNotTrusted}
            </small>
            <div className="device-actions">
              {device.id === list.current && (
                <>
                  <button
                    className="secondary device-action"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setEdit('info');
                    }}
                  >
                    {ru.editDevice}
                  </button>
                  <button
                    className="secondary device-action"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setEdit(device.trusted && device.hasPin ? 'change' : 'set');
                    }}
                  >
                    {device.trusted && device.hasPin ? ru.changePin : ru.setPin}
                  </button>
                </>
              )}
              <button
                disabled={busy}
                className="device-action device-action-danger"
                onClick={() => askForget(device.id)}
              >
                {ru.forgetDevice}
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
          <h2>{ru.forgetTitle}</h2>
          <p>{forgetIsCurrent ? ru.forgetCurrentWarning : ru.forgetOtherWarning}</p>
          {forgetError && (
            <p className="error" role="alert">
              {forgetError}
            </p>
          )}
          <button className="danger-button" disabled={busy} onClick={() => void revoke(forgetTarget.id)}>
            {busy ? ru.wait : ru.forgetDevice}
          </button>
          <button type="button" className="plain" disabled={busy} onClick={closeForget}>
            {ru.cancel}
          </button>
        </Dialog>
      )}
      <h2>{ru.offlineMode}</h2>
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
            <p>{ru.offlineEnabled}</p>
            {offline.lastSyncAt ? (
              <small>
                {ru.offlineLastSync} · {new Date(offline.lastSyncAt).toLocaleString('ru-RU')}
              </small>
            ) : (
              <small>{ru.offlineSyncError}</small>
            )}
            {offline.blocked && (
              <p className="error" role="alert">
                {ru.offlineBlocked}
              </p>
            )}
            <button className="secondary" disabled={offlineBusy} onClick={() => void refreshOffline()}>
              {offlineBusy ? ru.wait : ru.offlineSync}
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
                <p>{ru.offlineBiometricEnabled}</p>
                <button className="plain error" disabled={bioBusy} onClick={() => void disableBiometric()}>
                  {ru.offlineBiometricDisable}
                </button>
              </>
            ) : biometricSupported() ? (
              <>
                <p>{ru.offlineBiometricHint}</p>
                <button className="secondary" onClick={() => setBioForm(true)}>
                  {ru.offlineBiometricEnable}
                </button>
              </>
            ) : (
              <p>{ru.offlineBiometricUnsupported}</p>
            )}
            {offlineConfirm ? (
              <>
                <p className="error" role="alert">
                  {ru.offlineExitWarning}
                </p>
                <button className="error" disabled={offlineBusy} onClick={() => void removeOffline()}>
                  {ru.offlineDisable}
                </button>
                <button className="plain" disabled={offlineBusy} onClick={() => setOfflineConfirm(false)}>
                  {ru.cancel}
                </button>
              </>
            ) : (
              <button className="plain error" onClick={() => setOfflineConfirm(true)}>
                {ru.offlineDisable}
              </button>
            )}
          </>
        ) : current?.trustedUntil ? (
          offlineCryptoSupported() ? (
            <>
              <p>{ru.offlineEnableHint}</p>
              <button className="secondary" onClick={() => setOfflineForm(true)}>
                {ru.offlineEnable}
              </button>
            </>
          ) : (
            <p className="error">{ru.offlineCryptoUnavailable}</p>
          )
        ) : (
          <p>{ru.offlineNeedTrust}</p>
        )
      ) : (
        <p>{ru.offlineTelegramUnavailable}</p>
      )}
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
        if (remaining > 0) setError(ru.failedPin + ' ' + remaining);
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
      <h1>{ru.locked}</h1>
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
      <button disabled={busy}>{ru.unlock}</button>
      {canUseKey && (
        <button type="button" className="secondary key-login" disabled={busy} onClick={passkey}>
          {ru.passkeyLogin}
        </button>
      )}
      <button type="button" className="plain" disabled={busy} onClick={logout}>
        {ru.usePassword}
      </button>
    </form>
  );
}
