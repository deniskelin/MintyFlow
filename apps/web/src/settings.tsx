import type { Portfolio } from './contracts';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { parseResponse } from './api';
import { timezoneResponseSchema } from './contracts';
import { CredentialsForm } from './credentials-form';
import { EmailChangeForm } from './email-change-form';
import { followLink } from './routing/follow-link';
import { AppInfo } from './app-info';
import { DangerZone } from './danger-zone';
import { DataArchive } from './data-archive';
import { DevicesPage } from './devices/DevicesPage';
import { ru } from './ru';
import { OnboardingSettings } from './onboarding/settings';
import { settingsRu } from './settings-ru';
import { Security } from './security';
import { TelegramSettingsPanel } from './telegram';
import { TimezoneSelect } from './timezone-select';
import { useAppRouter } from './routing/app-router';
import './settings.css';
import { lazySection } from './lazy-section';
import { VisualizationSettings } from './visualization-settings';
import { settingsRootGroups, type SettingsSectionId } from './settings-navigation';
import { settingsGroupDescription, settingsGroupLabel, settingsSectionLabel } from './settings-navigation-labels';

const NotificationPanel = lazySection(async () => (await import('./notification-settings')).NotificationPanel);

export type Section = SettingsSectionId;

type SettingsUser = {
  id: string;
  email: string | null;
  isAdmin: boolean;
  timezone: string;
};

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
      setMessage(settingsRu.timezoneSaved);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="timezone-form settings-block" onSubmit={submit}>
      <label>
        {settingsRu.timezone}
        <TimezoneSelect value={timezone} />
      </label>
      <small className="tg-hint">{settingsRu.timezoneHint}</small>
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
        {busy ? ru.wait : settingsRu.timezoneSave}
      </button>
    </form>
  );
}

function AccountSection({
  user,
  trust,
  busy,
  error,
  sessionBlocked,
  onCredentials,
  onLock,
  onLogout,
  refresh,
}: {
  user: SettingsUser;
  trust: boolean;
  busy: boolean;
  error: string;
  sessionBlocked: boolean;
  onCredentials: () => void;
  onLock: () => void;
  onLogout: () => void;
  refresh: () => Promise<void>;
}) {
  return (
    <section className="security settings-account">
      <h2 className="settings-section-title">{settingsRu.account}</h2>
      <div className="settings-block settings-account-email">
        <p className="email">{user.email ?? ru.telegramAccount}</p>
        {user.email && <EmailChangeForm onChanged={refresh} />}
      </div>
      <TimezoneForm timezone={user.timezone} onSaved={refresh} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="settings-block settings-account-actions">
        <div className="settings-action-row">
          {!user.email && (
            <button className="secondary key-login" onClick={onCredentials}>
              {settingsRu.telegramAddCredentials}
            </button>
          )}
          {trust && (
            <button data-end-session disabled={busy || sessionBlocked} onClick={onLock}>
              {settingsRu.lock}
            </button>
          )}
          <button data-end-session className="plain" disabled={busy || sessionBlocked} onClick={onLogout}>
            {ru.logout}
          </button>
        </div>
      </div>
    </section>
  );
}

function SettingsSidebar({
  section,
  offline,
  demo,
}: {
  section: SettingsSectionId;
  offline: boolean;
  demo: boolean;
}) {
  const router = useAppRouter();
  const navigate = (href: string) => router.navigate(href);
  const groups = demo
    ? settingsRootGroups(offline).filter((group) => group.kind === 'page')
    : settingsRootGroups(offline);
  return (
    <nav className="settings-nav" aria-label={settingsRu.settingsSectionsNav}>
      {groups.map((group) =>
        group.kind === 'group' ? (
          <div className="settings-nav-group" key={group.id}>
            <strong className="settings-nav-heading">{settingsGroupLabel(group.id)}</strong>
            {(group.children ?? []).map((child) => {
              const href = `/settings/${child}`;
              return (
                <a
                  key={child}
                  href={href}
                  aria-current={section === child ? 'page' : undefined}
                  onClick={(event) => followLink(event, href, navigate)}
                >
                  {settingsSectionLabel(child)}
                </a>
              );
            })}
          </div>
        ) : (
          <a
            key={group.id}
            className="settings-nav-top"
            href={`/settings/${group.section}`}
            aria-current={section === group.section ? 'page' : undefined}
            onClick={(event) => followLink(event, `/settings/${group.section}`, navigate)}
          >
            {settingsGroupLabel(group.id)}
          </a>
        ),
      )}
    </nav>
  );
}

export function Settings({
  portfolios,
  user,
  section,
  trust,
  busy,
  error,
  refresh,
  lock,
  logout,
  forgetCurrent,
  onIntro,
  onTour,
  onDeleted,
  offline = false,
  demo = false,
}: {
  user: SettingsUser;
  portfolios: Portfolio[];
  section: Section;
  trust: boolean;
  busy: boolean;
  error: string;
  refresh: () => Promise<void>;
  lock: () => Promise<void>;
  logout: () => void;
  forgetCurrent: () => Promise<void>;
  onIntro: () => void;
  onTour: () => void;
  onDeleted: () => Promise<void> | void;
  offline?: boolean | undefined;
  demo?: boolean | undefined;
}) {
  const router = useAppRouter();
  const [credentials, setCredentials] = useState(false);
  const [devicesRevision, bumpDevicesRevision] = useState(0);
  const [dangerOpenToken, setDangerOpenToken] = useState(0);
  const [dangerBlocking, setDangerBlocking] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const skipAccountHeadingFocus = useRef(false);
  const navigate = (href: string) => router.navigate(href);

  useEffect(() => {
    setCredentials(false);
  }, [section]);

  useEffect(() => {
    if (section === 'account' && router.effects.includes('open-danger')) {
      if (router.consumeEffect('open-danger')) {
        skipAccountHeadingFocus.current = true;
        setDangerOpenToken((value) => value + 1);
      }
    }
  }, [section, router.effects, router.consumeEffect]);

  useEffect(() => {
    if (section === 'account' && skipAccountHeadingFocus.current) {
      skipAccountHeadingFocus.current = false;
      return;
    }
    skipAccountHeadingFocus.current = false;
    const target = contentRef.current?.querySelector<HTMLElement>('h2, h1');
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [section]);

  useEffect(() => {
    if (!credentials) return;
    const target = contentRef.current?.querySelector<HTMLElement>('h2, h1');
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [credentials]);

  function back() {
    setCredentials(false);
    navigate('/settings');
  }

  function closeSettings() {
    navigate('/');
  }

  let content: ReactNode;
  if (credentials) {
    content = (
      <section className="security">
        <h2 className="settings-section-title">{settingsRu.telegramCredentialsTitle}</h2>
        <CredentialsForm
          hint={settingsRu.telegramCredentialsHint}
          onSaved={async () => {
            await refresh();
            setCredentials(false);
          }}
          onCancel={() => setCredentials(false)}
        />
      </section>
    );
  } else if (section === 'account') {
    content = (
      <>
        <AccountSection
          user={user}
          trust={trust}
          busy={busy}
          error={error}
          sessionBlocked={dangerBlocking}
          onCredentials={() => setCredentials(true)}
          onLock={() => void lock()}
          onLogout={() => logout()}
          refresh={refresh}
        />
        <DangerZone
          onClose={closeSettings}
          onDeleted={onDeleted}
          openToken={dangerOpenToken}
          onBlockingChange={setDangerBlocking}
        />
      </>
    );
  } else if (section === 'security') {
    content = <Security back={back} />;
  } else if (section === 'devices') {
    content = (
      <section className="security settings-devices">
        <h2 className="settings-section-title">{settingsRu.devices}</h2>
        <p className="tg-hint settings-section-hint">{settingsRu.devicesSectionHint}</p>
        <DevicesPage
          userId={user.id}
          reloadKey={devicesRevision}
          onForgetCurrent={forgetCurrent}
          onDeviceChange={() => bumpDevicesRevision((value) => value + 1)}
          onChange={() => {
            bumpDevicesRevision((value) => value + 1);
            void refresh();
          }}
        />
      </section>
    );
  } else if (section === 'notifications') {
    content = (
      <section className="notify">
        <h2 className="settings-section-title">{settingsRu.notifications.title}</h2>
        <NotificationPanel key={user.id} portfolios={portfolios} />
      </section>
    );
  } else if (section === 'telegram') {
    content = (
      <>
        <a
          href="/settings/notifications"
          onClick={(event) => followLink(event, '/settings/notifications', navigate)}
        >
          {settingsRu.notifications.title}
        </a>
        <TelegramSettingsPanel user={{ id: user.id, email: user.email }} back={back} refreshSession={refresh} />
      </>
    );
  } else if (section === 'data') {
    content = <DataArchive userId={user.id} offline={offline} hasPassword={Boolean(user.email)} />;
  } else if (section === 'appearance') {
    content = <VisualizationSettings />;
  } else if (section === 'help') {
    content = (
      <section className="security settings-help">
        <h2 className="settings-section-title">{settingsRu.settingsSectionHelp}</h2>
        <p className="tg-hint settings-section-hint">{settingsGroupDescription('help')}</p>
        <OnboardingSettings onWizard={onIntro} onTour={onTour} demo={demo} />
      </section>
    );
  } else if (section === 'about') {
    content = (
      <section className="security settings-about">
        <h2 className="settings-section-title">{settingsRu.settingsSectionAbout}</h2>
        <p className="tg-hint settings-section-hint">{settingsGroupDescription('about')}</p>
        <AppInfo timezone={user.timezone} />
      </section>
    );
  } else {
    content = null;
  }

  return (
    <section className="settings-page">
      <div className="settings-top">
        <h1>{ru.settingsTitle}</h1>
      </div>
      <div className="settings-shell" data-section={section}>
        <SettingsSidebar section={section} offline={offline} demo={demo} />
        <div className="settings-content" ref={contentRef}>
          {content}
        </div>
      </div>
    </section>
  );
}
