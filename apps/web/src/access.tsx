import { SkipLink } from './skip-link';
import { AuthAppearance } from './appearance';
import { NotificationDraftContext, type NotificationDraft } from './notification-draft';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ru } from './ru';
import { DemoBanner, DemoLauncher } from './demo';
import { endDemoSession, fetchDemoSession } from './demo-session';
import { blockedMessage, canUseKey, keyLogin, request, ResetPassword } from './security';
import { Locked } from './devices';
import { abortPortfolioRequests, subscribeSessionLoss } from './portfolio-client';
import { Workspace } from './workspace';
import { ScreenPath } from './screen-path';
import { useAppRouter } from './routing/app-router';
import { parseHashComponents } from './routing/hash-state';
import { parseResponse } from './api';
import {
  DEFAULT_DEVICE_IDLE_MINUTES,
  DEVICE_PRESENCE_HEARTBEAT_MS,
  grantSchema,
  registerResponseSchema,
  renewResponseSchema,
  sessionSchema,
  type DemoSessionActive,
  type Session,
} from './contracts';
// Сохраняем порядок каскада независимо от первого открытого экрана.
import './appearance.css';
import './journal/journal-details.css';
import './journal/journal-filters.css';
import './journal/journal-table.css';
import './admin.css';
import './settings.css';
import { setUserTimezone } from './timezone';
import {
  clearOfflineLogoutPending,
  clearOfflineRuntime,
  deactivateOfflineRuntime,
  hasOfflineLogoutPending,
  offlineClientSupported,
  offlineRuntimeIdleMs,
  offlineRuntimeMeta,
  offlineRuntimeSnapshot,
  readOfflineStatus,
  setOfflineLogoutPending,
  syncOfflineCache,
  touchOfflineRuntime,
  wipeOffline,
  type OfflineSnapshot,
} from './offline';
import { reportDevicePresence } from './device-presence';
import { notifyOfflineQueue, syncOfflineOutbox } from './offline-queue';
import { OfflineLock, OfflineWorkspace } from './offline-ui';
import { SyncIndicator } from './outbox-ui';
import {
  invalidateTelegramWebApp,
  shouldTelegramAutoAuth,
  suppressTelegramAutoAuth,
  TelegramLoginButton,
  telegramWebAppAuth,
  telegramInvite,
} from './telegram';

function remember(next: Session): Session {
  if (next.user) setUserTimezone(next.user.timezone);
  return next;
}

function inviteFromHash(): string {
  const component = parseHashComponents(location.hash).find(
    (item) => item.rawKey === 'invite' || item.decodedKey === 'invite',
  );
  const value = component?.decodedValue ?? component?.rawValue ?? '';
  return /^([\w-]{43})$/.exec(value)?.[1] ?? '';
}

function Credentials({
  first,
  invite,
  onSession,
  onInviteAccepted,
}: {
  first: boolean;
  invite: string;
  onSession: (session: Session) => void;
  onInviteAccepted: () => void;
}) {
  const router = useAppRouter();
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

  function finishAuth(next: Session, acceptedInvite = false) {
    router.clearTelegramHash();
    if (acceptedInvite) {
      router.clearInviteHash();
      onInviteAccepted();
    }
    onSession(next);
  }

  function failTelegramFinal() {
    invalidateTelegramWebApp();
    router.clearTelegramHash();
    setError(ru.telegramLoginFailed);
    setTgState('form');
  }

  useEffect(() => {
    if (!shouldTelegramAutoAuth() || tgStarted.current) return;
    tgStarted.current = true;
    let active = true;
    telegramWebAppAuth(false, invite)
      .then((result) => {
        if (!active || !result) return;
        if (result.response.ok && result.data && 'user' in result.data) finishAuth(result.data);
        else if (result.response.ok && result.data && 'status' in result.data) {
          setTgProfile(result.data.telegram);
          setTgState('unlinked');
        } else {
          if (result.response.status === 403 && result.blockedReason !== null) {
            setError(blockedMessage(result.blockedReason));
            setTgState('form');
          } else if (result.response.status === 400 || result.response.status === 401) {
            failTelegramFinal();
          } else {
            setTgState('form');
          }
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
      if (result.response.ok && result.data && 'user' in result.data) {
        finishAuth(result.data, !!invite);
      } else if (result.response.status === 403 && result.blockedReason !== null)
        setError(blockedMessage(result.blockedReason));
      else if (result.response.status === 409) setError(ru.telegramClosed);
      else if (result.response.status === 410) setError(ru.expiredInvite);
      else if (result.response.status === 400 || result.response.status === 401) failTelegramFinal();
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
      finishAuth(await keyLogin());
    } catch (e) {
      setError(e instanceof Error && e.message.startsWith(ru.blockedLogin) ? e.message : ru.passkeyError);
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
        const next = register
          ? await parseResponse(response, registerResponseSchema)
          : await parseResponse(response, grantSchema);
        finishAuth(next, register && !!invite);
      } else if (response.status === 410) setError(ru.expiredInvite);
      else if (response.status === 409 && invite) {
        setError(ru.emailTaken);
        setSignup(false);
      } else if (response.status === 401) {
        const payload: unknown = await response.json();
        if (payload && typeof payload === 'object' && 'code' in payload && payload.code === 'factor_required')
          setFactor(true);
        else setError(factor ? ru.factorError : ru.invalid);
      } else if (response.status === 403) {
        const payload: unknown = await response.json().catch(() => null);
        const reason =
          payload && typeof payload === 'object' && 'code' in payload && payload.code === 'blocked'
            ? 'reason' in payload && typeof payload.reason === 'string'
              ? payload.reason
              : ''
            : null;
        setError(reason === null ? ru.denied : blockedMessage(reason));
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
  const credentials = (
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
      {!register && <TelegramLoginButton onSession={(next) => finishAuth(next)} />}
      {!register && (
        <button type="button" className="plain" disabled={busy} onClick={() => setReset(true)}>
          {ru.reset}
        </button>
      )}
    </form>
  );
  return (
    <>
      {credentials}
      {!factor && <DemoLauncher disabled={busy} />}
    </>
  );
}

export function Access() {
  const draft = useRef<NotificationDraft | null>(null);
  const router = useAppRouter();
  const [invite, setInvite] = useState(() => inviteFromHash() || telegramInvite());
  useEffect(() => {
    const changed = () => setInvite(inviteFromHash());
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const [introUser, setIntroUser] = useState('');
  const [tourUser, setTourUser] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [demo, setDemo] = useState<DemoSessionActive | null>(null);
  const [offline, setOffline] = useState<OfflineSnapshot | null>(null);
  const [offlineLocked, setOfflineLocked] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const signingOut = useRef(false);
  const activeUser = session?.user;
  useEffect(() => {
    if (
      (session && (!activeUser || draft.current?.userId !== activeUser.id)) ||
      router.route.key !== 'settingsSection' ||
      router.route.section !== 'notifications'
    )
      draft.current = null;
  }, [session, activeUser, router.route]);
  const authScreenVisible = !offline && !activeUser && !busy && !demo;

  useEffect(() => {
    if (demo)
      router.setAvailability({
        isAdmin: false,
        isSettingsSectionAvailable: (section) =>
          section === 'appearance' || section === 'help' || section === 'about',
      });
    else if (activeUser) router.setAvailability({ isAdmin: activeUser.isAdmin });
    else router.setAvailability(() => ({ isAdmin: true }));
  }, [router.setAvailability, activeUser, demo]);

  useEffect(() => {
    if (authScreenVisible) router.captureReturnTarget();
  }, [authScreenVisible, router.captureReturnTarget, router.url]);

  useEffect(() => {
    if (offline !== null || activeUser || demo) router.completeAuthentication();
  }, [offline, activeUser, demo, router.completeAuthentication]);

  useEffect(() => {
    if (activeUser) router.clearTelegramHash();
  }, [activeUser?.id, router.clearTelegramHash]);

  async function fallbackOffline() {
    abortPortfolioRequests();
    if (!offlineClientSupported()) {
      setSession(null);
      setOffline(null);
      setOfflineLocked(false);
      return false;
    }
    const active = offlineRuntimeSnapshot();
    if (active) {
      setSession(null);
      setOffline(active);
      setOfflineLocked(false);
      return true;
    }
    const status = await readOfflineStatus();
    if (status.enabled && status.hasSnapshot) {
      setSession(null);
      setOffline(null);
      setOfflineLocked(true);
      return true;
    }
    setSession(null);
    setOffline(null);
    setOfflineLocked(false);
    return false;
  }

  async function refresh(background = false) {
    if (signingOut.current) return;
    const request = ++revision.current;
    if (!background) setBusy(true);
    try {
      const demoSession = await fetchDemoSession();
      if (request === revision.current && demoSession.active) {
        setError('');
        setOffline(null);
        setOfflineLocked(false);
        setSession(null);
        setDemo(demoSession);
        setBusy(false);
        return;
      }
      if (request === revision.current) setDemo(null);
      if (hasOfflineLogoutPending()) {
        const out = await fetch('/api/auth/logout', {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
        });
        if (!out.ok) throw new Error();
        clearOfflineLogoutPending();
        clearOfflineRuntime();
        setOffline(null);
        setOfflineLocked(false);
        setError('');
        setSession({ user: null, registrationOpen: false });
        return;
      }
      const response = await fetch('/api/auth/session', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      const current = await parseResponse(response, sessionSchema);
      if (request === revision.current) {
        setError('');
        setOffline(null);
        setOfflineLocked(false);
        if (current.user) {
          deactivateOfflineRuntime();
          notifyOfflineQueue();
        } else {
          abortPortfolioRequests();
          clearOfflineRuntime();
          if (!('locked' in current && current.locked)) void wipeOffline();
        }
        setSession(remember(current));
        if (current.user) {
          void syncOfflineCache();
          void syncOfflineOutbox();
        }
      }
    } catch {
      if (request === revision.current) await fallbackOffline();
    } finally {
      if (request === revision.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (signingOut.current) return undefined;
    return subscribeSessionLoss(() => {
      if (signingOut.current) return;
      abortPortfolioRequests();
      ++revision.current;
      router.captureReturnTarget();
      router.clearMessages();
      setOffline(null);
      setOfflineLocked(false);
      setError('');
      setBusy(false);
      setSession((previous) => ({
        user: null,
        registrationOpen: previous && 'registrationOpen' in previous ? previous.registrationOpen === true : false,
      }));
      void refresh(true);
    });
  }, [router.captureReturnTarget, router.clearMessages]);

  useEffect(() => {
    void refresh();
    function onConnect() {
      void refresh();
    }
    function onDisconnect() {
      ++revision.current;
      void fallbackOffline().finally(() => setBusy(false));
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
    if (!offline) return;
    const events = ['keydown', 'pointerdown', 'wheel', 'touchmove'];
    const touch = () => touchOfflineRuntime();
    events.forEach((event) => window.addEventListener(event, touch, { passive: true }));
    const timer = window.setInterval(() => {
      const meta = offlineRuntimeMeta();
      const active = offlineRuntimeSnapshot();
      const limit = (meta?.idleMinutes ?? DEFAULT_DEVICE_IDLE_MINUTES) * 60000;
      if (!active || !meta || offlineRuntimeIdleMs() >= limit) {
        clearOfflineRuntime();
        setOffline(null);
        setOfflineLocked(true);
      }
    }, 5000);
    return () => {
      events.forEach((event) => window.removeEventListener(event, touch));
      clearInterval(timer);
    };
  }, [offline]);

  useEffect(() => {
    if (session || busy || demo) return;
    // После автономного запуска браузер не всегда сообщает о возврате сети.
    const timer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void refresh(true);
    }, 8000);
    return () => clearInterval(timer);
  }, [session, busy, demo]);

  useEffect(() => {
    if (!session?.user || demo) return;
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
  }, [session, demo]);

  const signedIn = !!session?.user;
  const trust = session?.user ? session.trustedUntil : undefined;
  useEffect(() => {
    if (!signedIn || demo) return;
    let timer: number | undefined;
    let last = 0;
    const throttle = trust ? 10_000 : 60_000;
    async function renew() {
      timer = undefined;
      last = Date.now();
      if (document.hidden || signingOut.current) return;
      try {
        const { expiresAt } = await request(trust ? 'devices/renew' : 'session/renew', renewResponseSchema, {});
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
        Math.max(0, last + throttle - Date.now()),
      );
    }
    const events = ['keydown', 'pointerdown', 'wheel', 'touchmove'];
    events.forEach((event) => window.addEventListener(event, activity, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((event) => window.removeEventListener(event, activity));
    };
  }, [signedIn, trust, demo]);

  // Присутствие устройства подтверждает только открытое приложение, но не
  // продлевает сеанс: без heartbeat сеанс остаётся активным как «Авторизован».
  useEffect(() => {
    if (!signedIn || demo) return;
    let stopped = false;
    const report = (online: boolean) => {
      if (stopped && online) return;
      void reportDevicePresence(online);
    };
    report(true);
    const timer = window.setInterval(() => report(true), DEVICE_PRESENCE_HEARTBEAT_MS);
    const onVisibility = () => {
      if (!document.hidden) report(true);
    };
    const onOnline = () => report(true);
    const onPageHide = () => report(false);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
      report(false);
    };
  }, [signedIn, demo]);

  async function lock() {
    setBusy(true);
    ++revision.current;
    try {
      await request('devices/lock', null, {});
      clearOfflineRuntime();
      setOffline(null);
      setOfflineLocked(false);
      notifyOfflineQueue();
      setSession({ user: null, registrationOpen: false, locked: true });
    } catch {
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function completeSignOut() {
    await wipeOffline();
    router.signOutToRoot();
    clearOfflineLogoutPending();
    clearOfflineRuntime();
    setOffline(null);
    setOfflineLocked(false);
    notifyOfflineQueue();
    setError('');
    setSession({ user: null, registrationOpen: false });
  }

  async function logout() {
    signingOut.current = true;
    suppressTelegramAutoAuth();
    ++revision.current;
    setBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      await completeSignOut();
    } catch {
      setError(ru.logoutError);
    } finally {
      signingOut.current = false;
      setBusy(false);
    }
  }

  // Сервер уже забыл текущее устройство и очистил cookie сессии и доверия.
  async function forgetCurrent() {
    signingOut.current = true;
    suppressTelegramAutoAuth();
    ++revision.current;
    setBusy(true);
    try {
      await completeSignOut();
    } finally {
      signingOut.current = false;
      setBusy(false);
    }
  }

  function lockOffline() {
    clearOfflineRuntime();
    setOffline(null);
    setOfflineLocked(true);
  }

  async function exitOffline() {
    await wipeOffline();
    router.signOutToRoot();
    setOfflineLogoutPending();
    clearOfflineRuntime();
    setOffline(null);
    setOfflineLocked(false);
    setSession(null);
    setBusy(false);
    void refresh();
  }

  if (demo) {
    const demoPath = router.pathModel;
    const demoUser = {
      id: demo.user.id,
      email: null,
      isAdmin: false,
      timezone: demo.user.timezone,
    };
    return (
      <div className="workspace">
        <SkipLink />
        <ScreenPath
          brand={demoPath.brand}
          nodes={demoPath.nodes}
          navLabel={ru.screenPath.nav}
          homeLabel={ru.screenPath.homeShort.toLowerCase()}
          onNavigate={(href) => router.navigate(href)}
          actions={
            <>
              <span id="notification-bell" />
              <DemoBanner sessionId={demo.sessionId} expiresAt={demo.expiresAt} />
            </>
          }
        />
        <NotificationDraftContext value={{ cache: draft, userId: demo.user.id }}>
          <Workspace
            demo
            settingsSession={{
              user: demoUser,
              trust: false,
              busy: false,
              error: '',
              refresh: async () => {},
              lock: async () => {},
              logout: () => {
                void endDemoSession(demo.sessionId);
              },
              forgetCurrent: async () => {},
              onIntro: () => {},
              onTour: () => {},
              onDeleted: () => {},
            }}
            onLogout={() => {
              void endDemoSession(demo.sessionId);
            }}
            viewerId={demo.user.id}
            timezone={demo.user.timezone}
            key={demo.sessionId}
            invite=""
          />
        </NotificationDraftContext>
      </div>
    );
  }
  if (offline)
    return (
      <OfflineWorkspace
        snapshot={offline}
        onLock={lockOffline}
        onExit={() => {
          void exitOffline();
        }}
      />
    );
  if (offlineLocked)
    return (
      <OfflineLock
        onUnlocked={(snapshot) => {
          setOffline(snapshot);
          setOfflineLocked(false);
          notifyOfflineQueue();
        }}
        onRetry={() => void refresh()}
        onWiped={() => {
          router.signOutToRoot();
          setOfflineLogoutPending();
          clearOfflineRuntime();
          setOffline(null);
          setOfflineLocked(false);
          setSession(null);
          setBusy(false);
          void refresh();
        }}
      />
    );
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
  if (!session.user) {
    if ('blocked' in session)
      return (
        <div className="disconnected">
          <h1 role="alert">{ru.blockedLogin}</h1>
          {session.reason && (
            <p>
              {ru.blockedReason}: {session.reason}
            </p>
          )}
          <button onClick={() => void logout()}>{ru.logout}</button>
        </div>
      );
    if (session.locked) return <Locked refresh={() => refresh()} logout={logout} />;
    return (
      <>
        <AuthAppearance />
        <Credentials
          first={session.registrationOpen}
          invite={invite}
          onSession={(next) => setSession(remember(next))}
          onInviteAccepted={() => setInvite('')}
        />
      </>
    );
  }
  const accountLabel = session.user.email ?? ru.telegramAccount;
  async function refreshSettings() {
    await refresh(true);
  }
  function accountDeleted() {
    suppressTelegramAutoAuth();
    router.signOutToRoot();
    ++revision.current;
    signingOut.current = false;
    setError('');
    void wipeOffline();
    clearOfflineLogoutPending();
    clearOfflineRuntime();
    setOffline(null);
    setOfflineLocked(false);
    notifyOfflineQueue();
    setSession({ user: null, registrationOpen: false });
  }
  const path = router.pathModel;
  return (
    <div className="workspace">
      <SkipLink />
      <ScreenPath
        brand={path.brand}
        nodes={path.nodes}
        navLabel={ru.screenPath.nav}
        homeLabel={ru.screenPath.homeShort.toLowerCase()}
        onNavigate={(href) => router.navigate(href)}
        actions={
          <>
            {session.user.isAdmin && (
              <button
                className="badge admin-open"
                aria-label={ru.admin}
                title={ru.admin}
                onClick={() => router.navigate('/admin')}
              >
                <svg
                  className="admin-icon"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 3 5 6v5c0 4.4 2.9 8 7 10 4.1-2 7-5.6 7-10V6l-7-3Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
                <span className="admin-label">{ru.admin}</span>
              </button>
            )}
            <span id="notification-bell" />
            <SyncIndicator />
            <button
              className="profile secondary"
              aria-label={`${accountLabel} — ${ru.settingsTitle}`}
              onClick={() => router.navigate('/settings/account')}
            >
              <svg
                className="profile-icon"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21a8 8 0 0 1 16 0" />
              </svg>
              <span className="profile-label">{accountLabel}</span>
            </button>
          </>
        }
      />
      <NotificationDraftContext value={{ cache: draft, userId: session.user.id }}>
        <Workspace
          introRequested={introUser === session.user.id}
          consumeIntro={() => setIntroUser('')}
          tourRequested={tourUser === session.user.id}
          consumeTour={() => setTourUser('')}
          settingsSession={{
            user: session.user,
            trust: !!trust,
            busy,
            error,
            refresh: refreshSettings,
            lock,
            logout: () => void logout(),
            forgetCurrent,
            onIntro: () => {
              setIntroUser(session.user.id);
              router.navigate('/');
            },
            onTour: () => {
              setTourUser(session.user.id);
              router.navigate('/');
            },
            onDeleted: accountDeleted,
          }}
          onLogout={() => void logout()}
          viewerId={session.user.id}
          timezone={session.user.timezone}
          key={session.user.id}
          invite={invite}
        />
      </NotificationDraftContext>
    </div>
  );
}
