import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ru } from './ru';
import { useInstall } from './install';
import { canUseKey, keyLogin, request, ResetPassword, Security } from './security';
import { Devices, Locked } from './devices';
import { Workspace } from './workspace';
import { Dialog, clearInvite } from './finance';
import { parseResponse } from './api';
import {
  grantSchema,
  registerResponseSchema,
  renewResponseSchema,
  sessionSchema,
  timezoneResponseSchema,
  type Session,
} from './contracts';
import { CredentialsForm } from './credentials-form';
import { setUserTimezone } from './timezone';
import { TimezoneSelect } from './timezone-select';
import {
  shouldTelegramAutoAuth,
  suppressTelegramAutoAuth,
  TelegramLoginButton,
  TelegramSettingsPanel,
  telegramWebAppAuth,
} from './telegram';

function remember(next: Session): Session {
  if (next.user) setUserTimezone(next.user.timezone);
  return next;
}

function Credentials({
  first,
  invite,
  onSession,
}: {
  first: boolean;
  invite: string;
  onSession: (session: Session) => void;
}) {
  const [signup, setSignup] = useState(false);
  const register = first || (!!invite && signup);
  const [visible, setVisible] = useState(false);
  const [factor, setFactor] = useState(false);
  const [reset, setReset] = useState(false);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tgState, setTgState] = useState<'form' | 'checking' | 'unlinked'>(() =>
    shouldTelegramAutoAuth() ? 'checking' : 'form',
  );
  const [tgProfile, setTgProfile] = useState<{ username?: string | null; firstName?: string | null }>({});
  const tgStarted = useRef(false);

  useEffect(() => {
    if (!shouldTelegramAutoAuth() || tgStarted.current) return;
    tgStarted.current = true;
    let active = true;
    telegramWebAppAuth(false, invite)
      .then((result) => {
        if (!active || !result) return;
        if (result.response.ok && result.data && 'user' in result.data) onSession(result.data);
        else if (result.response.ok && result.data && 'status' in result.data) {
          setTgProfile(result.data.telegram);
          setTgState('unlinked');
        } else {
          if (result.response.status === 400 || result.response.status === 401) setError(ru.telegramSessionExpired);
          setTgState('form');
        }
      })
      .catch(() => {
        if (active) setTgState('form');
      });
    return () => {
      active = false;
    };
  }, []);

  async function createTelegram() {
    setBusy(true);
    setError('');
    try {
      const result = await telegramWebAppAuth(true, invite);
      if (!result) return setTgState('form');
      if (result.response.ok && result.data && 'user' in result.data) onSession(result.data);
      else if (result.response.status === 409) setError(ru.telegramClosed);
      else if (result.response.status === 410) setError(ru.expiredInvite);
      else setError(ru.connectionError);
    } catch {
      setError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  async function useKey() {
    setBusy(true);
    setError('');
    try {
      onSession(await keyLogin());
    } catch {
      setError(ru.passkeyError);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      const response = await fetch(register ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(register && invite ? { ...values, invite } : values),
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        if (register && invite) clearInvite();
        onSession(
          register
            ? await parseResponse(response, registerResponseSchema)
            : await parseResponse(response, grantSchema),
        );
      } else if (response.status === 410) setError(ru.expiredInvite);
      else if (response.status === 409 && invite) {
        setError(ru.emailTaken);
        setSignup(false);
      } else if (response.status === 401) {
        const payload: unknown = await response.json();
        if (payload && typeof payload === 'object' && 'code' in payload && payload.code === 'factor_required')
          setFactor(true);
        else setError(factor ? ru.factorError : ru.invalid);
      } else if (response.status === 429) setError(ru.tooMany);
      else if (response.status === 400) setError(ru.checkInput);
      else if (response.status === 409) {
        form.reset();
        setVisible(false);
        onSession({ user: null, registrationOpen: false });
        setError(ru.closed);
      } else setError(ru.connectionError);
    } catch {
      setError(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  if (reset)
    return (
      <ResetPassword
        back={(done) => {
          setReset(false);
          setChanged(done);
          setFactor(false);
          setVisible(false);
          setError('');
        }}
      />
    );
  if (tgState === 'checking')
    return (
      <p role="status" className="tg-login-check">
        {ru.wait}
      </p>
    );
  if (tgState === 'unlinked')
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void createTelegram();
        }}
      >
        <h1>{ru.telegramUnlinkedTitle}</h1>
        <p>{ru.telegramUnlinkedHint}</p>
        {tgProfile.username && (
          <p>
            Telegram: <strong>@{tgProfile.username}</strong>
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>{busy ? ru.wait : ru.telegramCreate}</button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setError('');
            setTgState('form');
          }}
        >
          {ru.telegramHaveAccount}
        </button>
      </form>
    );
  return (
    <form onSubmit={submit}>
      <h1>{register ? (invite ? ru.acceptSignup : ru.setup) : ru.loginTitle}</h1>
      {invite && (
        <>
          <p>{ru.invited}</p>
          <button
            className="plain"
            type="button"
            disabled={busy}
            onClick={() => {
              setError('');
              setSignup(!signup);
              setFactor(false);
              setVisible(false);
            }}
          >
            {register ? ru.existing : ru.acceptSignup}
          </button>
        </>
      )}
      {changed && (
        <p className="success" role="status">
          {ru.resetDone}
        </p>
      )}
      {register && !invite && <p>{ru.introduction}</p>}
      <label htmlFor="email">{ru.email}</label>
      <input id="email" name="email" type="email" autoComplete="username" required maxLength={254} />
      <label htmlFor="password">{ru.password}</label>
      <div className="password">
        <input
          id="password"
          name="password"
          required
          type={visible ? 'text' : 'password'}
          autoComplete={register ? 'new-password' : 'current-password'}
          aria-describedby={register ? 'hint' : undefined}
          minLength={register ? 15 : 1}
        />
        <button
          className="reveal"
          type="button"
          aria-label={visible ? ru.hide : ru.reveal}
          onClick={() => setVisible(!visible)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M2 12Q12 -4 22 12Q12 28 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {visible && <path d="M3 3L21 21" />}
          </svg>
        </button>
      </div>
      {register && <small id="hint">{ru.passwordHint}</small>}
      {factor && (
        <label>
          {ru.factor}
          <input autoFocus name="code" autoComplete="one-time-code" required />
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button disabled={busy}>{busy ? ru.wait : register ? (invite ? ru.joinFamily : ru.create) : ru.login}</button>
      {!register && canUseKey && (
        <button className="secondary key-login" type="button" disabled={busy} onClick={useKey}>
          {ru.passkeyLogin}
        </button>
      )}
      {!register && <TelegramLoginButton onSession={onSession} />}
      {!register && (
        <button type="button" className="plain" disabled={busy} onClick={() => setReset(true)}>
          {ru.reset}
        </button>
      )}
    </form>
  );
}

function CredentialsSetup({ back, onSaved }: { back: () => void; onSaved: () => Promise<void> }) {
  return (
    <CredentialsForm
      title={ru.telegramCredentialsTitle}
      hint={ru.telegramCredentialsHint}
      onSaved={onSaved}
      onCancel={back}
    />
  );
}

function TimezoneForm({ timezone, onSaved }: { timezone: string; onSaved: () => Promise<void> }) {
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/timezone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timezone: values.timezone }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new Error(
          body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
            ? body.message
            : ru.connectionError,
        );
      }
      await parseResponse(response, timezoneResponseSchema);
      setMessage(ru.timezoneSaved);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="timezone-form" onSubmit={submit}>
      <label>
        {ru.timezone}
        <TimezoneSelect value={timezone} />
      </label>
      <small className="tg-hint">{ru.timezoneHint}</small>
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
      <button className="secondary" disabled={busy}>
        {busy ? ru.wait : ru.timezoneSave}
      </button>
    </form>
  );
}

export function Access({ children }: { children: ReactNode }) {
  const readInvite = () => /^#invite=([\w-]{43})$/.exec(location.hash)?.[1] ?? '';
  const [invite, setInvite] = useState(readInvite);
  useEffect(() => {
    const changed = () => setInvite(readInvite());
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const install = useInstall();
  const [profile, setProfile] = useState(false);
  const [screen, setScreen] = useState<'account' | 'security' | 'devices' | 'telegram' | 'credentials'>('account');
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const signingOut = useRef(false);

  async function refresh(background = false) {
    if (signingOut.current) return;
    const request = ++revision.current;
    if (!background) setBusy(true);
    try {
      const response = await fetch('/api/auth/session', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      const current = await parseResponse(response, sessionSchema);
      if (request === revision.current) {
        setError('');
        if (!current.user) {
          setScreen('account');
          setProfile(false);
        }
        setSession(remember(current));
      }
    } catch {
      if (request === revision.current) {
        setSession(null);
      }
    } finally {
      if (request === revision.current) setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
    function onConnect() {
      void refresh();
    }
    function onDisconnect() {
      ++revision.current;
      setSession(null);
      setBusy(false);
    }
    function onRestore(event: PageTransitionEvent) {
      if (event.persisted) void refresh();
    }
    window.addEventListener('offline', onDisconnect);
    window.addEventListener('online', onConnect);
    window.addEventListener('pageshow', onRestore);
    return () => {
      window.removeEventListener('offline', onDisconnect);
      window.removeEventListener('online', onConnect);
      window.removeEventListener('pageshow', onRestore);
    };
  }, []);

  useEffect(() => {
    if (session || busy) return;
    // После автономного запуска браузер не всегда сообщает о возврате сети.
    const timer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void refresh(true);
    }, 8000);
    return () => clearInterval(timer);
  }, [session, busy]);

  useEffect(() => {
    if (!session?.user) return;
    const delay = Math.max(1000, Date.parse(session.expiresAt) - Date.now() + 100);
    const timer = window.setTimeout(
      () => {
        void refresh(true);
      },
      Math.min(delay, 30_000),
    );
    function onVisibility() {
      if (!document.hidden) void refresh();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [session]);

  const trust = session?.user && session.trustedUntil;
  useEffect(() => {
    if (!trust) return;
    let timer: number | undefined;
    let last = 0;
    async function renew() {
      timer = undefined;
      last = Date.now();
      if (document.hidden || signingOut.current) return;
      try {
        const { expiresAt } = await request('devices/renew', renewResponseSchema, {});
        setSession((previous) =>
          previous?.user && previous.trustedUntil === trust ? { ...previous, expiresAt } : previous,
        );
      } catch {
        void refresh(true);
      }
    }
    function activity(event: Event) {
      if (!event.isTrusted || timer !== undefined) return;
      if (event.target instanceof Element && event.target.closest('[data-end-session]')) return;
      timer = window.setTimeout(
        () => {
          void renew();
        },
        Math.max(0, last + 10000 - Date.now()),
      );
    }
    const events = ['keydown', 'pointerdown', 'wheel', 'touchmove'];
    events.forEach((event) => window.addEventListener(event, activity, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((event) => window.removeEventListener(event, activity));
    };
  }, [trust]);

  async function lock() {
    setProfile(false);
    setBusy(true);
    ++revision.current;
    try {
      await request('devices/lock', null, {});
      setSession({ user: null, registrationOpen: false, locked: true });
    } catch {
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    signingOut.current = true;
    suppressTelegramAutoAuth();
    ++revision.current;
    setBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      setError('');
      setProfile(false);
      setSession({ user: null, registrationOpen: false });
    } catch {
      setError(ru.logoutError);
    } finally {
      signingOut.current = false;
      setBusy(false);
    }
  }

  if (!session)
    return busy ? (
      <p role="status">{ru.checking}</p>
    ) : (
      <div className="disconnected">
        <svg
          width="44"
          height="44"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2 2L22 22M2 8Q4 6 6 5.5M10 4.5Q17 4 22 8M5 12Q7 10 10 10M15 10Q18 11 19 12M8 16Q12 13 16 16" />
          <circle cx="12" cy="20" r="1" />
        </svg>
        <h1 role="alert">{ru.disconnected}</h1>
        <p>{ru.requiresServer}</p>
        <button onClick={() => refresh()}>{ru.retry}</button>
      </div>
    );
  if (!session.user && session.locked) return <Locked refresh={() => refresh()} logout={logout} />;
  if (!session.user)
    return (
      <Credentials
        first={session.registrationOpen}
        invite={invite}
        onSession={(next) => setSession(remember(next))}
      />
    );
  if (screen === 'security') return <Security key={session.user.id} back={() => setScreen('account')} />;
  if (screen === 'devices')
    return (
      <Devices
        key={session.user.id}
        back={() => setScreen('account')}
        onChange={() => {
          setScreen('account');
          void refresh();
        }}
      />
    );
  if (screen === 'telegram')
    return (
      <TelegramSettingsPanel
        key={session.user.id}
        user={session.user}
        back={() => setScreen('account')}
        refreshSession={async () => {
          await refresh(true);
        }}
      />
    );
  if (screen === 'credentials')
    return (
      <CredentialsSetup
        back={() => setScreen('account')}
        onSaved={async () => {
          await refresh(true);
          setScreen('account');
        }}
      />
    );
  const accountLabel = session.user.email ?? ru.telegramAccount;
  return (
    <div className="workspace">
      <div className="topline">
        <span className="wordmark">
          <img width="30" height="30" alt="" src="/icon-192.png" />
          MintyFlow
        </span>
        {session.user.isAdmin && <span className="badge">{ru.admin}</span>}
        <button
          className="profile secondary"
          aria-label={`${accountLabel} — ${ru.account}`}
          title={accountLabel}
          onClick={() => setProfile(true)}
        >
          <span className="profile-avatar" aria-hidden="true">
            {accountLabel.slice(0, 1).toUpperCase()}
          </span>
          <span className="profile-label">{accountLabel}</span>
        </button>
      </div>
      <Workspace viewerId={session.user.id} key={session.user.id + ':' + session.user.timezone} invite={invite} />
      {profile && (
        <Dialog close={() => setProfile(false)}>
          <div className="account">
            <h1>{ru.account}</h1>
            <p className="email">{accountLabel}</p>
            <TimezoneForm
              timezone={session.user.timezone}
              onSaved={async () => {
                await refresh(true);
              }}
            />
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {trust && (
              <button data-end-session disabled={busy} onClick={lock}>
                {ru.lock}
              </button>
            )}
            <button
              className={trust ? 'secondary key-login' : ''}
              onClick={() => {
                setProfile(false);
                setScreen('security');
              }}
            >
              {ru.security}
            </button>
            <button
              className="secondary key-login"
              onClick={() => {
                setProfile(false);
                setScreen('devices');
              }}
            >
              {ru.devices}
            </button>
            {!session.user.email && (
              <button
                className="secondary key-login"
                onClick={() => {
                  setProfile(false);
                  setScreen('credentials');
                }}
              >
                {ru.telegramAddCredentials}
              </button>
            )}
            <button
              className="secondary key-login"
              onClick={() => {
                setProfile(false);
                setScreen('telegram');
              }}
            >
              {ru.telegram}
            </button>
            {install}
            <button data-end-session className="plain" disabled={busy} onClick={logout}>
              {ru.logout}
            </button>
            {children}
          </div>
        </Dialog>
      )}
    </div>
  );
}
