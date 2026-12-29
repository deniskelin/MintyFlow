import { Appearance } from './appearance';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { parseResponse } from './api';
import { timezoneResponseSchema } from './contracts';
import { CredentialsForm } from './credentials-form';
import { ActivityLog, AdminPanel } from './admin';
import { AppInfo } from './app-info';
import { DangerZone } from './danger-zone';
import { DataArchive } from './data-archive';
import { Devices } from './devices';
import { ru } from './ru';
import { OnboardingSettings } from './onboarding/settings';
import { settingsRu } from './settings-ru';
import { Security } from './security';
import { TelegramSettingsPanel } from './telegram';
import { TimezoneSelect } from './timezone-select';
import { useAppRouter } from './routing/app-router';
import './settings.css';

export type Section = 'account' | 'security' | 'devices' | 'telegram' | 'app' | 'data' | 'admin' | 'danger';

type SettingsUser = {
  id: string;
  email: string | null;
  isAdmin: boolean;
  timezone: string;
};

function followLink(event: React.MouseEvent<HTMLAnchorElement>, href: string, navigate: (href: string) => void) {
  if (
    event.button !== 0 ||
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    (event.currentTarget.target && event.currentTarget.target !== '_self') ||
    event.currentTarget.hasAttribute('download')
  ) {
    return;
  }
  event.preventDefault();
  navigate(href);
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
      setMessage(settingsRu.timezoneSaved);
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
  onCredentials,
  onLock,
  onLogout,
  refresh,
}: {
  user: SettingsUser;
  trust: boolean;
  busy: boolean;
  error: string;
  onCredentials: () => void;
  onLock: () => void;
  onLogout: () => void;
  refresh: () => Promise<void>;
}) {
  return (
    <section className="security settings-account">
      <h2 className="settings-section-title">{settingsRu.settingsAccount}</h2>
      <p className="email">{user.email ?? ru.telegramAccount}</p>
      <TimezoneForm timezone={user.timezone} onSaved={refresh} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!user.email && (
        <button className="secondary key-login" onClick={onCredentials}>
          {settingsRu.telegramAddCredentials}
        </button>
      )}
      {trust && (
        <button data-end-session disabled={busy} onClick={onLock}>
          {settingsRu.lock}
        </button>
      )}
      <button data-end-session className="plain" disabled={busy} onClick={onLogout}>
        {ru.logout}
      </button>
    </section>
  );
}

const sectionLabels: Record<Section, string> = {
  account: settingsRu.account,
  security: ru.security,
  devices: settingsRu.devices,
  telegram: settingsRu.telegram,
  app: settingsRu.settingsApp,
  data: settingsRu.dataArchive.title,
  admin: settingsRu.settingsAdmin,
  danger: settingsRu.dangerZone,
};

export function Settings({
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
}: {
  user: SettingsUser;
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
}) {
  const router = useAppRouter();
  const [credentials, setCredentials] = useState(false);
  const [devicesRevision, bumpDevicesRevision] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const navigate = (href: string) => router.navigate(href);

  useEffect(() => {
    setCredentials(false);
  }, [section]);

  useEffect(() => {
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

  const allSections: { key: Section; label: string }[] = [
    { key: 'account', label: sectionLabels.account },
    { key: 'security', label: sectionLabels.security },
    { key: 'devices', label: sectionLabels.devices },
    { key: 'telegram', label: sectionLabels.telegram },
    { key: 'app', label: sectionLabels.app },
    { key: 'data', label: sectionLabels.data },
    ...(user.isAdmin ? [{ key: 'admin' as const, label: sectionLabels.admin }] : []),
    { key: 'danger', label: sectionLabels.danger },
  ];
  const sections = offline ? allSections.filter((item) => item.key === 'data') : allSections;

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
      <AccountSection
        user={user}
        trust={trust}
        busy={busy}
        error={error}
        onCredentials={() => setCredentials(true)}
        onLock={() => void lock()}
        onLogout={() => logout()}
        refresh={refresh}
      />
    );
  } else if (section === 'security') {
    content = <Security back={back} />;
  } else if (section === 'devices') {
    content = (
      <section className="security settings-devices">
        <h2 className="settings-section-title">{settingsRu.devices}</h2>
        <p className="tg-hint settings-section-hint">{settingsRu.devicesSectionHint}</p>
        <Devices
          userId={user.id}
          onForgetCurrent={forgetCurrent}
          onDeviceChange={() => bumpDevicesRevision((value) => value + 1)}
          onChange={() => {
            setCredentials(false);
            navigate('/settings/account');
            void refresh();
          }}
        />
        <ActivityLog userId={user.id} reloadKey={devicesRevision} />
      </section>
    );
  } else if (section === 'telegram') {
    content = (
      <TelegramSettingsPanel user={{ id: user.id, email: user.email }} back={back} refreshSession={refresh} />
    );
  } else if (section === 'app') {
    content = (
      <section className="security settings-app">
        <h2 className="settings-section-title">{settingsRu.settingsApp}</h2>
        <OnboardingSettings onWizard={onIntro} onTour={onTour} />
        <Appearance />
        <AppInfo timezone={user.timezone} />
      </section>
    );
  } else if (section === 'data') {
    content = <DataArchive userId={user.id} offline={offline} hasPassword={Boolean(user.email)} />;
  } else if (section === 'admin') {
    content = <AdminPanel currentUserId={user.id} />;
  } else {
    content = <DangerZone onClose={closeSettings} onDeleted={onDeleted} />;
  }

  return (
    <section className="settings-page">
      <div className="settings-top">
        <h1>{ru.settingsTitle}</h1>
        <button className="secondary settings-close" onClick={() => navigate('/')}>
          {settingsRu.settingsRoot.backToWorkspace}
        </button>
      </div>
      <div className="settings-shell" data-section={section}>
        <nav className="settings-nav" aria-label={settingsRu.settingsSectionsNav}>
          {sections.map((item) => {
            const href = `/settings/${item.key}`;
            return (
              <a
                key={item.key}
                href={href}
                aria-current={section === item.key ? 'true' : undefined}
                onClick={(event) => followLink(event, href, navigate)}
              >
                {item.label}
              </a>
            );
          })}
        </nav>
        <div className="settings-content" ref={contentRef}>
          {!offline && (
            <a
              className="plain settings-back"
              href="/settings"
              onClick={(event) => followLink(event, '/settings', navigate)}
            >
              {settingsRu.settingsSectionsBack}
            </a>
          )}
          {content}
        </div>
      </div>
    </section>
  );
}
