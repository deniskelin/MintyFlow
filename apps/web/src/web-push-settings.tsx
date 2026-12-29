import { useEffect, useRef, useState } from 'react';
import { connectPush, pushPermission, type WebPushSubscription } from './web-push';
import { webPushRu as t } from './web-push-ru';

export type PushDevice = {
  id: string;
  version: number;
  name: string;
  current: boolean;
  state: 'active' | 'disabled' | 'expired';
};
type Target = Pick<PushDevice, 'id' | 'version'>;
export interface WebPushSettingsProps {
  publicKey: string | null;
  devices: readonly PushDevice[];
  offline: boolean;
  locked: boolean;
  connect: (subscription: WebPushSubscription) => Promise<void>;
  rename(target: Target, name: string): Promise<void>;
  disconnect(target: Target): Promise<void>;
  test(target: Target): Promise<'accepted' | 'rateLimited' | 'failed' | 'unknown'>;
}

export function WebPushSettings(props: WebPushSettingsProps) {
  const { publicKey, devices, offline, locked } = props;
  const [permission, setPermission] = useState(pushPermission);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const refresh = () => setPermission(pushPermission());
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  async function run(action: () => Promise<string>) {
    if (busy || offline || locked) return;
    setBusy(true);
    setMessage('');
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(error instanceof Object && 'status' in error && error.status === 409 ? t.conflict : t.failed);
    } finally {
      setPermission(pushPermission());
      setBusy(false);
      if (document.activeElement === document.body) heading.current?.focus();
    }
  }

  if (locked) return <p>{t.locked}</p>;
  const connected = devices.some((device) => device.current && device.state === 'active');
  return (
    <section>
      <h3 ref={heading} tabIndex={-1}>
        {t.title}
      </h3>
      <p>{t.intro}</p>
      <p>{t[permission]}</p>
      {!publicKey && <p>{t.unavailable}</p>}
      {offline && <p>{t.offline}</p>}
      <fieldset disabled={busy || offline}>
        <legend>{t.current}</legend>
        <button
          type="button"
          disabled={!publicKey || connected || permission === 'unsupported' || permission === 'denied'}
          onClick={() =>
            void run(async () => {
              if (!publicKey) return t.unavailable;
              const result = await connectPush(publicKey, props.connect);
              return result === 'granted' ? t.saved : t[result];
            })
          }
        >
          {t.connect}
        </button>
      </fieldset>
      {devices.map(({ id, version, name, current, state }) => {
        const target = { id, version };
        return (
          <fieldset key={id} disabled={busy || offline}>
            <legend>
              {name}
              {current && ' · ' + t.current}
            </legend>
            <p>{t[state]}</p>
            {state === 'active' && (
              <>
                <DeviceName
                  name={name}
                  save={(value) =>
                    void run(async () => {
                      await props.rename(target, value);
                      return t.saved;
                    })
                  }
                />
                <button
                  type="button"
                  disabled={!publicKey}
                  onClick={() => void run(async () => t[await props.test(target)])}
                >
                  {t.test}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void run(async () => {
                      await props.disconnect(target);
                      return t.saved;
                    })
                  }
                >
                  {t.disconnect}
                </button>
              </>
            )}
          </fieldset>
        );
      })}
      <p role="status">{message}</p>
    </section>
  );
}

function DeviceName({ name, save }: { name: string; save: (value: string) => void }) {
  const [draft, setDraft] = useState<string>();
  const value = draft ?? name;
  return (
    <>
      <label>
        {t.name}
        <input value={value} maxLength={64} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <button type="button" disabled={!value.trim() || value.trim() === name} onClick={() => save(value.trim())}>
        {t.rename}
      </button>
    </>
  );
}
