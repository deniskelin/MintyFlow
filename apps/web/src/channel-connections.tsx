import { useEffect, useRef, useState } from 'react';
import { command, connections, type Command, type Connections } from './channel-connections-api';
import { channelRu as t } from './channel-connections-ru';
import { NotificationError } from './notification-preferences';
import { WebPushSettings } from './web-push-settings';
import { ru } from './ru';

export default function ChannelConnections({ offline, changed }: { offline: boolean; changed: () => void }) {
  const [data, setData] = useState<Connections>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [revision, refresh] = useState(0);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (offline) return;
    let active = true;
    setBusy(true);
    void connections()
      .then((result) => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) {
          setData(undefined);
          setMessage(t.failed);
        }
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [revision, offline]);
  async function send(input: Command) {
    if (!live.current || offline || busy) throw new Error('inactive');
    setBusy(true);
    setMessage('');
    try {
      const { status } = await command(input);
      if (!live.current) return status;
      if (
        status === 'accepted' &&
        input.action !== 'testEmail' &&
        input.action !== 'testPush' &&
        input.action !== 'requestEmail'
      )
        changed();
      return status;
    } catch (error) {
      if (error instanceof NotificationError && error.status === 429) setMessage(t.limit);
      throw error;
    } finally {
      if (live.current) {
        setBusy(false);
        refresh((n) => n + 1);
      }
    }
  }
  async function email(
    input: Extract<Command, { action: 'requestEmail' | 'testEmail' | 'confirmEmail' | 'disableEmail' }>,
  ) {
    setCode('');
    try {
      const status = await send(input);
      setMessage(
        status !== 'accepted' || input.action === 'testEmail'
          ? t[status]
          : input.action === 'requestEmail'
            ? t.sent
            : t.saved,
      );
    } catch (error) {
      const status = error instanceof NotificationError ? error.status : 0;
      setMessage(
        status === 429
          ? t.limit
          : status === 409
            ? t.conflict
            : status === 400 && input.action === 'confirmEmail'
              ? t.invalid
              : t.failed,
      );
    }
  }
  async function save(input: Command) {
    if ((await send(input)) !== 'accepted') throw new Error('channel');
  }
  return (
    <section className="channel-connections">
      <h3>{t.title}</h3>
      <p>{t.intro}</p>
      <button
        type="button"
        className="secondary"
        disabled={busy || offline}
        onClick={() => {
          setCode('');
          setMessage('');
          refresh((n) => n + 1);
          changed();
        }}
      >
        {t.refresh}
      </button>
      <p role="status">{busy ? ru.wait : message}</p>
      {data && (
        <fieldset disabled={offline || busy}>
          <legend>{t.email}</legend>
          <p>{t.hint}</p>
          {!data.email.available && <p>{t.unavailable}</p>}
          <p>{data.email.verified ? t.verified : t.unverified}</p>
          <div className="notify-row">
            {data.email.verified ? (
              <>
                <button
                  type="button"
                  disabled={!data.email.available}
                  onClick={() => void email({ action: 'testEmail' })}
                >
                  {t.test}
                </button>
                <button type="button" className="secondary" onClick={() => void email({ action: 'disableEmail' })}>
                  {t.disable}
                </button>
              </>
            ) : (
              data.email.available && (
                <>
                  <button type="button" onClick={() => void email({ action: 'requestEmail' })}>
                    {t.request}
                  </button>
                  <label>
                    {t.code}
                    <input
                      value={code}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!/^\d{8}$/.test(code)}
                    onClick={() => void email({ action: 'confirmEmail', code })}
                  >
                    {t.confirm}
                  </button>
                </>
              )
            )}
          </div>
        </fieldset>
      )}
      {data && (
        <fieldset disabled={busy}>
          <legend className="notify-sr">{t.title}</legend>
          <WebPushSettings
            offline={offline}
            locked={false}
            publicKey={data.publicKey}
            devices={data.devices}
            connect={(subscription) => save({ action: 'connectPush', subscription })}
            disconnect={(target) => save({ action: 'disablePush', ...target })}
            rename={(target, name) => save({ action: 'renamePush', ...target, name })}
            test={async (target) => {
              try {
                return await send({ action: 'testPush', ...target });
              } catch (e) {
                if (e instanceof NotificationError && e.status === 429) return 'rateLimited';
                throw e;
              }
            }}
          />
        </fieldset>
      )}
    </section>
  );
}
