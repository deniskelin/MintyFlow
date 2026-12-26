import { useEffect, useState } from 'react';
import type { Hint, Portfolio } from '@mintyflow/contracts';
import { today } from '../account-shared';
import { rubles } from '../finance';
import { useNavigation } from '../navigation-context';
import { portfolioClient } from '../portfolio-client';
import { ru } from '../ru';
import { dashboardRu } from '../dashboard-ru';
import { loadTelegramSettings } from '../telegram';

function NotificationSummary({ id }: { id: string }) {
  const nav = useNavigation();
  const [status, setStatus] = useState<string>(ru.wait);
  useEffect(() => {
    let active = true;
    void loadTelegramSettings()
      .then((data) => {
        if (!active) return;
        const enabled =
          data.available &&
          data.account &&
          data.settings.enabled &&
          data.portfolios.some((p) => p.id === id && p.enabled);
        setStatus(enabled ? ru.adminPanel.notificationsEnabled : ru.adminPanel.notificationsDisabled);
      })
      .catch(() => {
        if (active) setStatus(ru.connectionError);
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <div>
      <span role="status">{status}</span>
      {nav.settingsAvailable && (
        <button className="plain" onClick={() => nav.open('telegram', id)}>
          {dashboardRu.welcome.notifications}
        </button>
      )}
    </div>
  );
}

export function InvitedWelcome({ item, close }: { item: Portfolio; close: () => void }) {
  const [busy, setBusy] = useState(true);
  const [failed, fail] = useState(false);
  // Отметить сам показ, даже если участник уйдёт через навигацию или закроет вкладку.
  useEffect(() => {
    void portfolioClient
      .intro({ action: 'welcome', id: item.id })
      .catch(() => fail(true))
      .finally(() => setBusy(false));
  }, [item.id]);
  const t = dashboardRu.welcome;
  const accounts = item.accounts.filter((a) => !a.archivedOn);
  const day = today();
  const payments = item.rows
    .filter(
      (r) =>
        !r.actual &&
        !r.cancelled &&
        r.date >= day &&
        BigInt(r.outstanding) > 0n &&
        (r.kind === 'EXPENSE' ||
          (r.kind === 'TRANSFER_OUT' && (r.transfer === 'REPAY' || r.transfer === 'LOAN_PAYMENT'))),
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 3);
  async function dismiss() {
    setBusy(true);
    try {
      if (failed) await portfolioClient.intro({ action: 'welcome', id: item.id });
      close();
    } catch {
      fail(true);
      setBusy(false);
    }
  }
  return (
    <section className="sheet intro-card" aria-label={t.title}>
      <h2>{t.title}</h2>
      <p>
        <strong>
          {item.name} · {ru.roles[item.role]}
        </strong>{' '}
        · {item.role === 'VIEWER' ? ru.viewerHint : ru.managerHint}
      </p>
      <p>
        <strong>{t.accounts}</strong> · {accounts.map((a) => a.name).join(', ') || t.empty}
      </p>
      <strong>{t.upcoming}</strong>
      {payments.length ? (
        <ul>
          {payments.map((r) => (
            <li key={r.id}>
              {r.date.split('-').reverse().join('.')} ·{' '}
              {r.name || (r.transfer ? ru.transferTypes[r.transfer] : ru.opTypes.EXPENSE)} · {rubles(r.outstanding)}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t.none}</p>
      )}
      <NotificationSummary id={item.id} />
      {failed && <p role="alert">{ru.connectionError}</p>}
      <button disabled={busy} onClick={dismiss}>
        {t.open}
      </button>
      <button className="plain" disabled={busy} onClick={dismiss}>
        {ru.skip}
      </button>
    </section>
  );
}

type Topic = Exclude<Hint, 'disabled'>;
export function ContextHint({
  hint,
  seen,
  local,
  reload,
}: {
  hint: Topic;
  seen: Hint[];
  local: Set<Hint>;
  reload: () => Promise<void>;
}) {
  const [visible, show] = useState(() => !seen.includes(hint) && !local.has(hint));
  const [failed, fail] = useState(false);
  const [busy, wait] = useState(false);
  const disabled = seen.includes('disabled') || local.has('disabled');
  useEffect(() => {
    if (!visible || disabled || local.has(hint)) return;
    local.add(hint);
    void portfolioClient.intro({ action: 'hint', hint }).catch(() => local.delete(hint));
  }, [visible, disabled, hint, local]);
  if (!visible || disabled) return null;
  async function disable() {
    wait(true);
    fail(false);
    try {
      await portfolioClient.intro({ action: 'hint', hint: 'disabled' });
      local.add('disabled');
      show(false);
      await reload();
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <aside role="note" className="context-hint" aria-label={dashboardRu.hints.label}>
      <p className="context-hint-text">{dashboardRu.hints[hint]}</p>
      <div className="context-hint-actions">
        <button type="button" className="button button-ghost" onClick={() => show(false)}>
          {dashboardRu.hints.dismiss}
        </button>
        <button type="button" className="button button-ghost" disabled={busy} onClick={disable}>
          {dashboardRu.hints.disable}
        </button>
      </div>
      {failed && (
        <p role="alert" className="error context-hint-error">
          {ru.connectionError}
        </p>
      )}
    </aside>
  );
}
