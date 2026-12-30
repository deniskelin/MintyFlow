import { useEffect, useState } from 'react';
import { today } from '../account-shared';
import { DemoLauncher } from '../demo';
import { portfolioClient } from '../portfolio-client';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { Button } from '../ui';

const t = settingsRu.intro.tour;

export function OnboardingSettings({
  onWizard,
  onTour,
  demo = false,
}: {
  onWizard: () => void;
  onTour: () => void;
  demo?: boolean | undefined;
}) {
  const [disabled, setDisabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    void portfolioClient
      .workspace(today(), today())
      .then((data) => {
        if (active) {
          setDisabled((data.seenHints ?? []).includes('disabled'));
          setError('');
        }
      })
      .catch(() => {
        if (active) setError(ru.connectionError);
      });
    return () => {
      active = false;
    };
  }, [revision]);

  async function run(work: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      setNotice(success);
      setRevision((value) => value + 1);
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleHints() {
    if (disabled === undefined) return;
    const enabled = disabled;
    await run(() => portfolioClient.intro({ action: 'hints', enabled }), t.hintsSaved);
  }

  return (
    <section className="settings-onboarding" aria-labelledby="settings-onboarding-title">
      <h3 id="settings-onboarding-title">{t.title}</h3>
      <p className="tg-hint">{t.settingsHint}</p>
      <div className="settings-onboarding-actions">
        {!demo && (
          <Button type="button" variant="secondary" onClick={onWizard}>
            {t.launchWizard}
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={onTour}>
          {t.launchTour}
        </Button>
        {!demo && (
          <DemoLauncher disabled={false} label={t.launchDemo} className="button button-secondary button-md" />
        )}
      </div>
      <label className="toggle settings-onboarding-hints">
        <input
          type="checkbox"
          checked={disabled === false}
          disabled={disabled === undefined || busy}
          onChange={() => void toggleHints()}
        />
        <span>
          {t.hints} · {disabled === false ? t.hintsOn : t.hintsOff}
        </span>
      </label>
      <Button
        type="button"
        variant="ghost"
        disabled={busy || disabled === undefined}
        onClick={() => void run(() => portfolioClient.intro({ action: 'hints-reset' }), t.hintsReset)}
      >
        {t.resetHints}
      </Button>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
