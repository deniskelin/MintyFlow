import { useEffect, useState, type FormEvent } from 'react';
import { ru } from './ru';
import type { ResponseSchema } from './api';
import { CredentialsForm } from './credentials-form';
import { TimezoneSelect } from './timezone-select';
import { parseResponse } from './api';
import {
  telegramConfigSchema,
  telegramLinkTokenSchema,
  telegramSettingsViewSchema,
  telegramStartResponseSchema,
  telegramStatusResponseSchema,
  telegramWebAppResponseSchema,
  type GrantResult,
  type TelegramSettingsView,
} from './contracts';
import './telegram.css';

type TelegramWindow = {
  initData?: string;
  ready?: () => void;
  expand?: () => void;
  BackButton?: { show?: () => void; hide?: () => void; onClick?: (cb: () => void) => void };
};
declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWindow };
  }
}

let capturedInitData = '';
let autoAuthSuppressed = false;

export function suppressTelegramAutoAuth() {
  autoAuthSuppressed = true;
}

export function shouldTelegramAutoAuth() {
  return !autoAuthSuppressed && !!capturedInitData;
}

export function captureTelegramWebApp() {
  const fromHash = new URLSearchParams(location.hash.replace(/^#/, '')).get('tgWebAppData') ?? '';
  const raw = window.Telegram?.WebApp?.initData || fromHash;
  if (raw) capturedInitData = raw;
  return !!capturedInitData;
}

export function telegramWebApp() {
  return capturedInitData ? { initData: capturedInitData } : null;
}

export function telegramInvite() {
  const start = new URLSearchParams(capturedInitData).get('start_param');
  return /^invite_([\w-]{43})$/.exec(start ?? '')?.[1] ?? '';
}

export async function telegramWebAppAuth(create = false, invite = '') {
  const app = telegramWebApp();
  if (!app?.initData) return null;
  const response = await fetch('/api/auth/telegram/webapp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: app.initData, create, ...(invite ? { invite } : {}) }),
    signal: AbortSignal.timeout(10000),
  });
  const payload: unknown = await response.json().catch(() => null);
  const parsed = response.ok ? telegramWebAppResponseSchema.safeParse(payload) : null;
  const blockedReason =
    !response.ok && payload && typeof payload === 'object' && 'code' in payload && payload.code === 'blocked'
      ? 'reason' in payload && typeof payload.reason === 'string'
        ? payload.reason
        : ''
      : null;
  return { response, data: parsed?.success ? parsed.data : null, blockedReason };
}

export function TelegramWebAppBoot() {
  useEffect(() => {
    const app = window.Telegram?.WebApp;
    if (!telegramWebApp() || !app) return;
    try {
      app.ready?.();
      app.expand?.();
    } catch {
      /* Внешний сценарий Telegram недоступен. */
    }
  }, []);
  return null;
}

type TelegramSettings = TelegramSettingsView;
export function loadTelegramSettings() {
  return telegramApi('', telegramSettingsViewSchema);
}
type Events = TelegramSettings['settings']['events'];

async function telegramApi<T>(path: string, schema: ResponseSchema<T>, data?: object): Promise<T>;
async function telegramApi(path: string, schema: null, data?: object): Promise<undefined>;
async function telegramApi<T>(
  path: string,
  schema: ResponseSchema<T> | null,
  data?: object,
): Promise<T | undefined> {
  const response = await fetch('/api/telegram' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    ...(data ? { body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
        ? body.message
        : ru.connectionError;
    throw new Error(response.status === 429 ? ru.tooMany : message);
  }
  if (response.status === 204) return undefined;
  const payload: unknown = await response.json();
  return schema ? schema.parse(payload) : undefined;
}

function eventsFromForm(form: HTMLFormElement) {
  const values = new FormData(form);
  return {
    upcoming: {
      enabled: values.get('upcoming') === 'on',
      daysBefore: Number(values.get('daysBefore') ?? 2),
    },
    overdue: { enabled: values.get('overdue') === 'on' },
    cashGap: {
      enabled: values.get('cashGap') === 'on',
      daysAhead: Number(values.get('daysAhead') ?? 7),
    },
    credit: { enabled: values.get('credit') === 'on' },
    ownership: { enabled: values.get('ownership') === 'on' },
    portfolioDeleted: { enabled: values.get('portfolioDeleted') === 'on' },
  };
}

function EventsFields({ events, prefix }: { events: Events; prefix: string }) {
  return (
    <fieldset className="tg-events">
      <legend>{ru.telegramEvents}</legend>
      <label className="tg-check">
        <input type="checkbox" name="upcoming" defaultChecked={events.upcoming.enabled} />
        {ru.telegramUpcoming}
      </label>
      <label className="tg-number">
        {ru.telegramUpcomingDays}
        <input
          type="number"
          name="daysBefore"
          min={0}
          max={14}
          defaultValue={events.upcoming.daysBefore}
          aria-label={`${prefix} ${ru.telegramUpcomingDays}`}
        />
      </label>
      <label className="tg-check">
        <input type="checkbox" name="overdue" defaultChecked={events.overdue.enabled} />
        {ru.telegramOverdue}
      </label>
      <label className="tg-check">
        <input type="checkbox" name="cashGap" defaultChecked={events.cashGap.enabled} />
        {ru.telegramCashGap}
      </label>
      <label className="tg-number">
        {ru.telegramCashGapDays}
        <input
          type="number"
          name="daysAhead"
          min={1}
          max={30}
          defaultValue={events.cashGap.daysAhead}
          aria-label={`${prefix} ${ru.telegramCashGapDays}`}
        />
      </label>
      <label className="tg-check">
        <input type="checkbox" name="credit" defaultChecked={events.credit.enabled} />
        {ru.telegramCredit}
      </label>
      <label className="tg-check">
        <input type="checkbox" name="ownership" defaultChecked={events.ownership.enabled} />
        {ru.telegramOwnership}
      </label>
      <label className="tg-check">
        <input type="checkbox" name="portfolioDeleted" defaultChecked={events.portfolioDeleted.enabled} />
        {ru.telegramPortfolioDeleted}
      </label>
    </fieldset>
  );
}

function PortfolioCard({
  portfolio,
  save,
}: {
  portfolio: TelegramSettings['portfolios'][number];
  save: (path: string, data: object) => Promise<void>;
}) {
  const [custom, setCustom] = useState(portfolio.custom);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const form = event.currentTarget;
      const values = new FormData(form);
      await save('/portfolios/' + portfolio.id, {
        enabled: values.get('enabled') === 'on',
        custom,
        ...(custom ? { events: eventsFromForm(form) } : {}),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="tg-portfolio" onSubmit={submit}>
      <div className="tg-portfolio-head">
        <strong>{portfolio.name}</strong>
        <span className="badge">{ru.roles[portfolio.role] ?? portfolio.role}</span>
      </div>
      <label className="tg-check">
        <input type="checkbox" name="enabled" defaultChecked={portfolio.enabled} />
        {ru.telegramPortfolioEnabled}
      </label>
      <label className="tg-check">
        <input
          type="checkbox"
          name="custom"
          checked={custom}
          onChange={(event) => setCustom(event.currentTarget.checked)}
        />
        {ru.telegramPortfolioCustom}
      </label>
      {custom ? (
        <EventsFields events={portfolio.events} prefix={portfolio.name} />
      ) : (
        <p className="tg-hint">{ru.telegramPortfolioInherit}</p>
      )}
      <button className="secondary" disabled={busy}>
        {busy ? ru.wait : ru.save}
      </button>
    </form>
  );
}

export type TelegramAuthSession = GrantResult;

export function TelegramLoginButton({ onSession }: { onSession: (session: TelegramAuthSession) => void }) {
  const [config, setConfig] = useState<{ enabled: boolean }>();
  const [flow, setFlow] = useState<{ token: string; deepLink: string | null }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/telegram/config', { signal: AbortSignal.timeout(5000) })
      .then((response) => (response.ok ? parseResponse(response, telegramConfigSchema) : null))
      .then((data) => setConfig(data ? { enabled: !!data.enabled } : { enabled: false }))
      .catch(() => setConfig({ enabled: false }));
  }, []);

  useEffect(() => {
    if (!flow) return;
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch('/api/auth/telegram/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: flow.token }),
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok || !active) return;
        const result = await parseResponse(response, telegramStatusResponseSchema);
        if (result.status === 'approved') {
          active = false;
          setFlow(undefined);
          onSession(result);
        } else if (result.status === 'expired') {
          active = false;
          setFlow(undefined);
          setError(ru.telegramExpired);
        } else if (result.status === 'blocked') {
          active = false;
          setFlow(undefined);
          setError(ru.blockedLogin + (result.reason ? ` ${ru.blockedReason}: ${result.reason}` : ''));
        }
      } catch {
        /* Повторим опрос при следующем тике. */
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [flow]);

  async function start() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/telegram/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      const data = await parseResponse(response, telegramStartResponseSchema);
      setFlow({ token: data.token, deepLink: data.deepLink });
      if (data.deepLink) window.open(data.deepLink, '_blank', 'noopener');
    } catch {
      setError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  if (!config?.enabled || telegramWebApp()) return null;
  return (
    <div className="tg-login">
      {flow ? (
        <div className="tg-flow">
          <p role="status">{ru.telegramWaiting}</p>
          <p>{ru.telegramLoginHint}</p>
          {flow.deepLink && (
            <a className="tg-link-button" href={flow.deepLink} target="_blank" rel="noreferrer">
              {ru.telegramOpenBot}
            </a>
          )}
          <button type="button" className="plain" onClick={() => setFlow(undefined)}>
            {ru.cancel}
          </button>
        </div>
      ) : (
        <button type="button" className="secondary key-login" disabled={busy} onClick={start}>
          {ru.telegramLogin}
        </button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function TelegramSettingsPanel({
  user,
  back,
  refreshSession,
}: {
  user: { id: string; email: string | null };
  back: () => void;
  refreshSession: () => Promise<void>;
}) {
  const [data, setData] = useState<TelegramSettings>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ token: string; deepLink: string | null; expiresAt: string }>();
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState('');
  const [credentials, setCredentials] = useState(!user.email);

  async function load() {
    try {
      const result = await loadTelegramSettings();
      if (result.account) setLink(undefined);
      setData(result);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    }
  }
  useEffect(() => {
    void load();
  }, [user.email]);
  useEffect(() => {
    if (!link) return;
    let active = true;
    const poll = async () => {
      if (!active) return;
      if (Date.parse(link.expiresAt) <= Date.now()) return;
      try {
        const result = await loadTelegramSettings();
        if (!active || !result.account) return;
        active = false;
        setData(result);
        setLink(undefined);
        setError('');
        setMessage(ru.telegramLinkedOk);
      } catch {
        /* Повторим при следующем тике. */
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [link]);
  useEffect(() => {
    if (!link) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [link]);

  async function save(path: string, body: object) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await telegramApi(path, null, body);
      if (path === '/settings') await refreshSession();
      setMessage(ru.telegramSaved);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function createLink() {
    setBusy(true);
    setError('');
    setMessage('');
    setCopied('');
    try {
      const result = await telegramApi('/link-token', telegramLinkTokenSchema, {});
      setLink(result);
      setNow(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.telegramLinkFailed);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.deepLink ?? `/start link_${link.token}`);
      setCopied(ru.telegramLinkCopied);
    } catch {
      setCopied(ru.telegramLinkCopyHint);
    }
  }

  async function unlink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget));
      await telegramApi('/unlink', null, values);
      setMessage(ru.telegramUnlinkedOk);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.telegramUnlinkFailed);
    } finally {
      setBusy(false);
    }
  }

  function submitSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void save('/settings', {
      enabled: values.get('enabled') === 'on',
      quietStart: values.get('quietStart') || null,
      quietEnd: values.get('quietEnd') || null,
      timezone: values.get('timezone'),
      events: eventsFromForm(form),
    });
  }
  const remaining = link ? Math.max(0, Date.parse(link.expiresAt) - now) : 0;
  const expired = !!link && remaining <= 0;
  const timer = `${String(Math.floor(remaining / 60000)).padStart(2, '0')}:${String(
    Math.floor((remaining % 60000) / 1000),
  ).padStart(2, '0')}`;

  return (
    <section className="security telegram-panel">
      <h1>{ru.telegram}</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {!!data?.delivery?.failed && (
        <p className="error" role="alert">
          {ru.telegramDeliveryFailed}
        </p>
      )}
      {!data ? (
        <p role="status">{ru.checking}</p>
      ) : (
        <>
          {!data.available && (
            <p className="error" role="alert">
              {ru.telegramUnavailable}
            </p>
          )}
          <div className="tg-card">
            <h2>{ru.account}</h2>
            {data.account ? (
              <>
                <p>
                  <strong>{ru.telegramLinked}</strong>: @{data.account.username ?? data.account.telegramId}
                  {data.account.firstName ? ` · ${data.account.firstName}` : ''}
                </p>
                {!user.email ? (
                  <p className="tg-hint">{ru.telegramCredentialsHint}</p>
                ) : (
                  <details className="tg-details">
                    <summary>{ru.telegramUnlink}</summary>
                    <form onSubmit={unlink}>
                      <p className="tg-hint">{ru.telegramUnlinkHint}</p>
                      <label>
                        {ru.password}
                        <input type="password" name="password" autoComplete="current-password" required />
                      </label>
                      <label>
                        {ru.telegramTotpCode}
                        <input name="code" inputMode="numeric" autoComplete="one-time-code" />
                      </label>
                      <button className="plain error" disabled={busy}>
                        {ru.telegramUnlink}
                      </button>
                    </form>
                  </details>
                )}
              </>
            ) : (
              <>
                <p>{ru.telegramNotLinked}</p>
                {link ? (
                  <div className="tg-link">
                    {expired ? (
                      <>
                        <p className="error" role="alert">
                          {ru.telegramLinkExpired}
                        </p>
                        <button className="secondary" disabled={busy || !data.available} onClick={createLink}>
                          {ru.telegramNewLink}
                        </button>
                      </>
                    ) : (
                      <>
                        <p>{ru.telegramLinkHint}</p>
                        <p className="tg-timer" role="timer">
                          {ru.telegramLinkTimer}: {timer}
                        </p>
                        {link.deepLink && (
                          <a className="tg-link-button" href={link.deepLink} target="_blank" rel="noreferrer">
                            {ru.telegramOpenLink}
                          </a>
                        )}
                        <button type="button" className="secondary" onClick={copyLink}>
                          {ru.telegramCopyLink}
                        </button>
                        {copied && <p role="status">{copied}</p>}
                        <p>{ru.telegramLinkManual}</p>
                        <code className="secret">/start link_{link.token}</code>
                        <button className="plain" onClick={() => load()}>
                          {ru.telegramRefresh}
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <button className="secondary" disabled={busy || !data.available} onClick={createLink}>
                    {ru.telegramLink}
                  </button>
                )}
              </>
            )}
          </div>

          {!user.email && (
            <div className="tg-card">
              <h2>{ru.telegramCredentialsTitle}</h2>
              {credentials ? (
                <>
                  <p className="tg-hint">{ru.telegramCredentialsHint}</p>
                  <CredentialsForm
                    onSaved={async () => {
                      setMessage(ru.telegramCredentialsSaved);
                      setCredentials(false);
                      await refreshSession();
                      await load();
                    }}
                    onCancel={() => setCredentials(false)}
                    cancelLabel={ru.telegramNotNow}
                  />
                </>
              ) : (
                <button className="secondary" onClick={() => setCredentials(true)}>
                  {ru.telegramAddCredentials}
                </button>
              )}
            </div>
          )}

          <form className="tg-card" onSubmit={submitSettings} key={JSON.stringify(data.settings)}>
            <h2>{ru.telegramEnabled}</h2>
            {!data.account && <p className="tg-hint">{ru.telegramLinkFirst}</p>}
            <label className="tg-check">
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={data.settings.enabled}
                disabled={!data.account || !data.available}
              />
              {ru.telegramEnabled}
            </label>
            <label>
              {ru.timezone}
              <TimezoneSelect value={data.settings.timezone} />
            </label>
            <p className="tg-hint">{ru.telegramQuietHint}</p>
            <div className="tg-quiet">
              <label>
                {ru.telegramQuietStart}
                <input type="time" name="quietStart" defaultValue={data.settings.quietStart ?? ''} />
              </label>
              <label>
                {ru.telegramQuietEnd}
                <input type="time" name="quietEnd" defaultValue={data.settings.quietEnd ?? ''} />
              </label>
            </div>
            <EventsFields events={data.settings.events} prefix={ru.account} />
            <button disabled={busy}>{busy ? ru.wait : ru.save}</button>
          </form>

          <div className="tg-card">
            <h2>{ru.telegramPortfolios}</h2>
            <p className="tg-hint">{ru.telegramPortfolioHint}</p>
            {data.portfolios.length ? (
              data.portfolios.map((portfolio) => (
                <PortfolioCard
                  key={portfolio.id + portfolio.custom + portfolio.enabled + JSON.stringify(portfolio.events)}
                  portfolio={portfolio}
                  save={save}
                />
              ))
            ) : (
              <p className="tg-hint">{ru.empty}</p>
            )}
          </div>
        </>
      )}
      <button onClick={back}>{ru.back}</button>
    </section>
  );
}
