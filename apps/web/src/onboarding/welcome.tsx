import type { ReactNode } from 'react';
import { DemoLauncher } from '../demo';
import { settingsRu } from '../settings-ru';

const t = settingsRu.intro;

export function Welcome({
  busy,
  error,
  onStart,
  onSkip,
}: {
  busy: boolean;
  error: ReactNode;
  onStart: () => void;
  onSkip: () => void;
}) {
  return (
    <section className="sheet onboarding-welcome" aria-labelledby="onboarding-welcome-title">
      <img className="onboarding-welcome-mark" src="/icons/icon-rounded-64.png" width="56" height="56" alt="" />
      <p className="onboarding-welcome-kicker">MintyFlow</p>
      <h1 id="onboarding-welcome-title">{t.welcomeTitle}</h1>
      <p>{t.welcomeLead}</p>
      <div className="onboarding-welcome-actions">
        <button disabled={busy} onClick={onStart}>
          {t.start}
        </button>
        <DemoLauncher disabled={busy} label={t.demo} className="secondary" />
        <button type="button" className="plain" disabled={busy} onClick={onSkip}>
          {t.quit}
        </button>
      </div>
      {error}
    </section>
  );
}
