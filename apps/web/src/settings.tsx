import { Appearance } from './appearance';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { parseResponse } from './api';
import { timezoneResponseSchema } from './contracts';
import { CredentialsForm } from './credentials-form';
import { ActivityLog, AdminPanel } from './admin';
import { AppInfo } from './app-info';
import { DangerZone } from './danger-zone';
import { Devices } from './devices';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { Security } from './security';
import { EmailAlerts } from './email-alerts';
import './email-alerts.css';
import { TelegramSettingsPanel } from './telegram';
import { TimezoneSelect } from './timezone-select';
import './settings.css';

export type Section = 'account' | 'security' | 'devices' | 'telegram' | 'app' | 'admin' | 'danger';

type SettingsUser = {
  id: string;
  email: string | null;
  isAdmin: boolean;
  timezone: string;
};

function mobileLayout() {
  return window.matchMedia('(max-width: 859px)').matches;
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
      {user.email && <EmailAlerts key={user.email} />}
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

export function Settings({
  user,
  initialSection,
  onSectionChange,
  trust,
  busy,
  error,
  refresh,
  lock,
  logout,
  forgetCurrent,
  onClose,
  onIntro,
  onDeleted,
}: {
  user: SettingsUser;
  initialSection?: Section | undefined;
  onSectionChange?: ((section: Section | null) => void) | undefined;
  trust: boolean;
  busy: boolean;
  error: string;
  refresh: () => Promise<void>;
  lock: () => Promise<void>;
  logout: () => Promise<void>;
  forgetCurrent: () => Promise<void>;
  onClose: () => void;
  onIntro: () => void;
  onDeleted: () => Promise<void> | void;
}) {
  const [section, setSection] = useState<Section | null>(
    () => initialSection ?? (mobileLayout() ? null : 'account'),
  );
  const [credentials, setCredentials] = useState(false);
  const [devicesRevision, bumpDevicesRevision] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const pendingFocus = useRef<'content' | 'nav' | null>(null);

  function changeSection(next: Section | null) {
    setSection(next);
    onSectionChange?.(next);
  }

  useEffect(() => {
    if (!initialSection) return;
    setCredentials(false);
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (!user.isAdmin && section === 'admin') changeSection('account');
  }, [user.isAdmin, section]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target === 'content') {
      const heading = contentRef.current?.querySelector<HTMLElement>('h2, h1');
      heading?.focus({ preventScroll: true });
    } else {
      const button = navRef.current?.querySelector<HTMLButtonElement>(
        'button[aria-current="true"], button:not(:disabled)',
      );
      button?.focus({ preventScroll: true });
    }
  }, [section, credentials]);

  const sections: { key: Section; label: string }[] = [
    { key: 'account', label: settingsRu.settingsAccount },
    { key: 'security', label: ru.security },
    { key: 'devices', label: settingsRu.devices },
    { key: 'telegram', label: settingsRu.telegram },
    { key: 'app', label: settingsRu.settingsApp },
    ...(user.isAdmin ? [{ key: 'admin' as const, label: settingsRu.settingsAdmin }] : []),
    { key: 'danger', label: settingsRu.dangerZone },
  ];

  function back() {
    pendingFocus.current = 'nav';
    setCredentials(false);
    changeSection(mobileLayout() ? null : 'account');
  }

  function openSection(next: Section) {
    pendingFocus.current = 'content';
    setCredentials(false);
    changeSection(next);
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
  } else if (section === null || section === 'account') {
    content = (
      <AccountSection
        user={user}
        trust={trust}
        busy={busy}
        error={error}
        onCredentials={() => setCredentials(true)}
        onLock={() => void lock()}
        onLogout={() => void logout()}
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
            changeSection('account');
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
        <button className="secondary" onClick={onIntro}>
          {settingsRu.intro.title}
        </button>
        <Appearance />
        <AppInfo timezone={user.timezone} />
      </section>
    );
  } else if (section === 'admin') {
    content = <AdminPanel currentUserId={user.id} />;
  } else {
    content = <DangerZone onClose={onClose} onDeleted={onDeleted} />;
  }

  const showBack = section !== null && !['security', 'telegram'].includes(section);
  return (
    <section className="settings-page">
      <div className="settings-top">
        <h1>{ru.settingsTitle}</h1>
        <button className="secondary settings-close" onClick={onClose}>
          {settingsRu.settingsBackToWorkspace}
        </button>
      </div>
      <div className="settings-shell" data-section={section ?? 'none'}>
        <nav className="settings-nav" aria-label={settingsRu.settingsSectionsNav} ref={navRef}>
          {sections.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-current={section === item.key ? 'true' : undefined}
              onClick={() => openSection(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="settings-content" ref={contentRef}>
          {showBack && (
            <button type="button" className="plain settings-back" onClick={back}>
              {settingsRu.settingsSectionsBack}
            </button>
          )}
          {content}
        </div>
      </div>
    </section>
  );
}
