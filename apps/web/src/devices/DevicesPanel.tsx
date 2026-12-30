import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_DEVICE_IDLE_MINUTES,
  DEFAULT_TRUST_DAYS,
  MAX_DEVICE_IDLE_MINUTES,
  MAX_TRUST_DAYS,
  updateDeviceResponseSchema,
  trustedSessionSchema,
  type Device,
  type DeviceList,
} from '../contracts';
import { Dialog } from '../finance';
import { formValues } from '../api';
import { request } from '../security';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { formatDateTime } from '../timezone';
import { devicesRu } from './devices-ru';
import {
  offlinePrivateKeyAvailable,
  readOfflineStatus,
  unlockOfflineBiometric,
  updateOfflinePin,
  updateOfflineTrust,
  wipeOffline,
} from '../offline';

function deviceName(device: Device) {
  return device.name ?? settingsRu.unnamed;
}

function deviceStatusLabel(status: Device['status']) {
  switch (status) {
    case 'online':
      return settingsRu.deviceOnline;
    case 'authorized':
      return settingsRu.deviceAuthorized;
    case 'locked':
      return settingsRu.deviceLocked;
    case 'offline':
      return settingsRu.deviceOffline;
  }
}

function deviceTrustDaysLeft(trustedUntil?: string | null) {
  if (!trustedUntil) return DEFAULT_TRUST_DAYS;
  const remaining = Date.parse(trustedUntil) - Date.now();
  if (!Number.isFinite(remaining)) return DEFAULT_TRUST_DAYS;
  return Math.min(MAX_TRUST_DAYS, Math.max(1, Math.round(remaining / 86400000)));
}

function relativeTime(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return formatDateTime(value);
  const diffSeconds = Math.round((timestamp - Date.now()) / 1000);
  if (Math.abs(diffSeconds) < 60) return devicesRu.justNow;
  const formatter = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
  const minutes = Math.round(diffSeconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, 'hour');
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return formatter.format(days, 'day');
  return formatDateTime(value);
}

function DeviceIcon({ platform }: { platform: Device['platform'] }) {
  const mobile = platform === 'iPhone' || platform === 'Android';
  const tablet = platform === 'iPad';
  const telegram = platform === 'Telegram';
  return (
    <span className="device-icon" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        {telegram ? (
          <path d="m21 4-4 16-6-4-3 3v-5L3 11z" strokeLinejoin="round" />
        ) : mobile ? (
          <>
            <rect x="7" y="2.5" width="10" height="19" rx="2" />
            <path d="M11 18.5h2" strokeLinecap="round" />
          </>
        ) : tablet ? (
          <>
            <rect x="4.5" y="2.5" width="15" height="19" rx="2" />
            <path d="M11 18.5h2" strokeLinecap="round" />
          </>
        ) : (
          <>
            <rect x="3" y="4" width="18" height="12" rx="2" />
            <path d="M8 20h8M12 16v4" strokeLinecap="round" />
          </>
        )}
      </svg>
    </span>
  );
}

type SessionConfirm = { kind: 'one'; id: string; name: string } | { kind: 'others'; count: number };

export function DevicesPanel({
  userId,
  list,
  loading,
  loadError,
  reload,
  onForgetCurrent,
  onDeviceChange,
  onChange,
  onOpenJournal,
}: {
  userId: string;
  list: DeviceList | undefined;
  loading: boolean;
  loadError: string;
  reload: () => Promise<void>;
  onForgetCurrent: () => Promise<void>;
  onDeviceChange?: (() => void) | undefined;
  onChange: () => void;
  onOpenJournal: (deviceId: string) => void;
}) {
  const [edit, setEdit] = useState<'info' | 'set' | 'change' | null>(null);
  const [changeTrust, setChangeTrust] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgetId, setForgetId] = useState<string>();
  const [forgetError, setForgetError] = useState('');
  const [sessionConfirm, setSessionConfirm] = useState<SessionConfirm>();
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionError, setSessionError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (edit) headingRef.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      returnFocus.current = false;
      listHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [edit]);

  function openForm(mode: 'info' | 'set' | 'change') {
    returnFocus.current = true;
    setError('');
    setMessage('');
    setChangeTrust(false);
    setEdit(mode);
  }

  function closeForm() {
    setError('');
    setEdit(null);
  }

  async function trust(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { pin, repeat, password, code } = formValues(new FormData(event.currentTarget));
    if (pin !== repeat) return setError(settingsRu.pinMismatch);
    setBusy(true);
    setError('');
    setMessage('');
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
      returnFocus.current = true;
      setEdit(null);
      setMessage(devicesRu.pinSaved);
      await reload();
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
    setMessage('');
    try {
      const body: Record<string, string | number> = {
        name: values.name ?? '',
        password: values.password ?? '',
      };
      if (values.code) body.code = values.code;
      if (current?.trusted) {
        body.idleMinutes = Number(values.idleMinutes);
        if (values.changeTrust === 'on' && values.days) body.days = Number(values.days);
      }
      const updated = await request('devices/update', updateDeviceResponseSchema, body);
      if (updated && (await readOfflineStatus()).enabled) {
        await updateOfflineTrust(updated.trustedUntil ?? undefined, updated.idleMinutes);
      }
      returnFocus.current = true;
      setEdit(null);
      setMessage(devicesRu.infoSaved);
      await reload();
      onDeviceChange?.();
    } catch (e) {
      setError(e instanceof Error && e.message === ru.tooMany ? ru.tooMany : ru.confirmError);
    } finally {
      setBusy(false);
    }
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
      setForgetId(undefined);
      await reload();
      onDeviceChange?.();
    } catch {
      setForgetError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function revokeSessions() {
    if (!sessionConfirm) return;
    setSessionBusy(true);
    setSessionError('');
    try {
      await request(
        'devices/sessions/revoke',
        null,
        sessionConfirm.kind === 'one' ? { id: sessionConfirm.id } : { others: true },
      );
      setSessionConfirm(undefined);
      setMessage(sessionConfirm.kind === 'one' ? devicesRu.endSessionDone : devicesRu.endSessionsDone);
      await reload();
      onDeviceChange?.();
    } catch {
      setSessionError(devicesRu.endSessionError);
    } finally {
      setSessionBusy(false);
    }
  }

  const current = list?.devices.find((device) => device.isCurrent);
  const forgetTarget = list?.devices.find((device) => device.id === forgetId);
  const forgetIsCurrent = !!forgetTarget && forgetTarget.isCurrent;
  const activeOthers = list?.devices.filter((device) => !device.isCurrent && device.authorized) ?? [];
  const orderedDevices = list
    ? [...list.devices].sort((left, right) => Number(right.isCurrent) - Number(left.isCurrent))
    : [];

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
            <p className="device-trust-until">
              {devicesRu.trustUntil}:{' '}
              <time dateTime={current.trustedUntil ?? undefined}>
                {current.trustedUntil ? formatDateTime(current.trustedUntil) : ''}
              </time>
            </p>
            <label className="device-trust-change">
              <input
                type="checkbox"
                name="changeTrust"
                checked={changeTrust}
                onChange={(event) => setChangeTrust(event.currentTarget.checked)}
              />
              <span>{devicesRu.trustChange}</span>
            </label>
            <p className="tg-hint">{devicesRu.trustChangeHint}</p>
            <label>
              {devicesRu.trustDays}
              <input
                type="number"
                min={1}
                max={MAX_TRUST_DAYS}
                defaultValue={deviceTrustDaysLeft(current.trustedUntil)}
                disabled={!changeTrust}
                required={changeTrust}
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
      <div className="devices-head">
        <h3 className="settings-subtitle" tabIndex={-1} ref={listHeadingRef}>
          {settingsRu.devicesList}
        </h3>
        {activeOthers.length > 0 && (
          <button
            type="button"
            className="secondary devices-revoke-others"
            disabled={busy || sessionBusy}
            onClick={() => {
              setSessionError('');
              setSessionConfirm({ kind: 'others', count: activeOthers.length });
            }}
          >
            {devicesRu.endOtherSessions}
          </button>
        )}
      </div>
      <p>{settingsRu.sessionHint}</p>
      <p className="tg-hint">{devicesRu.statusHint}</p>
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {loadError && (
        <p className="error" role="alert">
          {loadError}
        </p>
      )}
      {loading && !list && <p role="status">{devicesRu.loading}</p>}
      {list && list.devices.length === 0 && !loading && <p className="tg-hint">{devicesRu.empty}</p>}
      {list && (
        <ul className="device-list">
          {orderedDevices.map((device) => {
            const name = deviceName(device);
            const label = (action: string) => action + ': ' + name;
            const status = deviceStatusLabel(device.status);
            const lastSeenExact = formatDateTime(device.lastSeenAt);
            return (
              <li key={device.id} className="device">
                <div className="device-head">
                  <DeviceIcon platform={device.platform} />
                  <strong>{name}</strong>
                  {device.isCurrent && <span className="badge">{settingsRu.thisDevice}</span>}
                  <span className={'badge device-status device-status--' + device.status}>{status}</span>
                </div>
                <dl className="device-meta">
                  <div>
                    <dt>{settingsRu.deviceLastSeen}</dt>
                    <dd>
                      <time dateTime={device.lastSeenAt} title={lastSeenExact}>
                        {relativeTime(device.lastSeenAt)}
                      </time>
                      <span className="device-meta-muted"> · {lastSeenExact}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>{devicesRu.platform}</dt>
                    <dd>
                      {(device.platform === 'Other' ? settingsRu.deviceOther : device.platform) +
                        ' · ' +
                        (device.browser === 'Other' ? settingsRu.deviceOther : device.browser)}
                    </dd>
                  </div>
                  <div>
                    <dt>{settingsRu.deviceIp}</dt>
                    <dd>{device.ip ?? settingsRu.deviceUnknownIp}</dd>
                  </div>
                  <div>
                    <dt>{devicesRu.created}</dt>
                    <dd>{formatDateTime(device.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>{devicesRu.pinLabel}</dt>
                    <dd>
                      {device.hasPin
                        ? device.trusted && device.trustedUntil
                          ? `${settingsRu.trustedUntil} ${formatDateTime(device.trustedUntil)}`
                          : settingsRu.devicePinSet
                        : settingsRu.devicePinNotSet}
                    </dd>
                  </div>
                  {device.expiresAt && (
                    <div>
                      <dt>{devicesRu.sessionUntil}</dt>
                      <dd>{formatDateTime(device.expiresAt)}</dd>
                    </div>
                  )}
                </dl>
                <div className="device-actions">
                  {device.isCurrent ? (
                    <>
                      <button
                        type="button"
                        className="secondary device-action"
                        disabled={busy}
                        aria-label={label(settingsRu.editDevice)}
                        onClick={() => openForm('info')}
                      >
                        {settingsRu.editDevice}
                      </button>
                      <button
                        type="button"
                        className="secondary device-action"
                        disabled={busy}
                        aria-label={label(
                          device.trusted && device.hasPin ? settingsRu.changePin : settingsRu.setPin,
                        )}
                        onClick={() => openForm(device.trusted && device.hasPin ? 'change' : 'set')}
                      >
                        {device.trusted && device.hasPin ? settingsRu.changePin : settingsRu.setPin}
                      </button>
                    </>
                  ) : (
                    <>
                      {device.authorized && (
                        <button
                          type="button"
                          className="secondary device-action"
                          disabled={busy || sessionBusy}
                          aria-label={label(devicesRu.endSession)}
                          onClick={() => {
                            setSessionError('');
                            setSessionConfirm({ kind: 'one', id: device.id, name });
                          }}
                        >
                          {devicesRu.endSession}
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="secondary device-action"
                    disabled={busy}
                    aria-label={ru.adminPanel.journalTitle + ': ' + name}
                    onClick={() => onOpenJournal(device.id)}
                  >
                    {ru.adminPanel.journalTitle}
                  </button>
                  <button
                    type="button"
                    className="secondary device-action device-action-danger"
                    disabled={busy}
                    aria-label={label(settingsRu.forgetDevice)}
                    onClick={() => {
                      setError('');
                      setForgetError('');
                      setForgetId(device.id);
                    }}
                  >
                    {settingsRu.forgetDevice}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {forgetTarget && (
        <Dialog
          close={() => {
            if (!busy) setForgetId(undefined);
          }}
        >
          <h2>{settingsRu.forgetTitle}</h2>
          <p>{devicesRu.forgetTarget.replace('{name}', deviceName(forgetTarget))}</p>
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
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={() => {
                setForgetId(undefined);
                setForgetError('');
              }}
            >
              {ru.cancel}
            </button>
          </div>
        </Dialog>
      )}
      {sessionConfirm && (
        <Dialog close={() => !sessionBusy && setSessionConfirm(undefined)}>
          <h2>{sessionConfirm.kind === 'one' ? devicesRu.endSessionTitle : devicesRu.endSessionsTitle}</h2>
          <p>
            {sessionConfirm.kind === 'one'
              ? devicesRu.endSessionWarning.replace('{name}', sessionConfirm.name)
              : devicesRu.endSessionsWarning.replace('{count}', String(sessionConfirm.count))}
          </p>
          {sessionError && (
            <p className="error" role="alert">
              {sessionError}
            </p>
          )}
          <div className="settings-dialog-actions">
            <button className="danger-button" disabled={sessionBusy} onClick={() => void revokeSessions()}>
              {sessionBusy ? ru.wait : devicesRu.endSession}
            </button>
            <button
              type="button"
              className="plain"
              disabled={sessionBusy}
              onClick={() => setSessionConfirm(undefined)}
            >
              {ru.cancel}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
