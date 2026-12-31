import { lazySection } from './lazy-section';
import { navRu } from './navigation.ru';
import { Icon } from './navigation';
import { ItemIcon } from './icon-picker';
import { useState, type FormEvent } from 'react';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import { formatDateTime } from './timezone';
import { Dialog, rubles } from './finance';
import { explicitSelectionIds, selectionLabel, workspaceScope } from './workspace-scope';
import { portfolioClient } from './portfolio-client';
import './analytics.css';
import { Dashboard, HomeIcon, type HomeProps } from './dashboard';
import type { Data } from './workspace';
import { DatePicker } from './date-picker';
import type { PeriodRange } from './period';
import type { ReportKey } from './routing/screen-route';
const Analytics = lazySection(async () => (await import('./analytics')).Analytics);

export function Overview({
  hint,
  analytics,
  home,
  go,
  data,
  date,
  changeDate,
  reload,
  select,
  onSelectionChange,
  reportMode,
  onReportModeChange,
  workingPeriod,
  applyWorkingPeriod,
  resetWorkingPeriod,
}: {
  hint: React.ReactNode;
  analytics: boolean;
  home: HomeProps['home'];
  go: HomeProps['go'];
  data: Data;
  date: string;
  changeDate: (date: string) => void;
  reload: () => void;
  select: (id: string) => void;
  onSelectionChange: (ids: readonly string[]) => void;
  reportMode: ReportKey;
  onReportModeChange: (mode: ReportKey) => void;
  workingPeriod: PeriodRange | null;
  applyWorkingPeriod: (period: PeriodRange) => void;
  resetWorkingPeriod: () => void;
}) {
  const active = data.portfolios.filter((item) => !item.archived);
  const scope = workspaceScope(data);
  const [selection, setSelection] = useState<string[]>();
  function save() {
    if (!selection) return;
    const activeIds = active.map((item) => item.id);
    const allActive = activeIds.length > 0 && activeIds.every((id) => selection.includes(id));
    const next = allActive ? [] : explicitSelectionIds(selection);
    setSelection(undefined);
    onSelectionChange(next);
  }

  const picker = active.length > 0 && (
    <button
      className="secondary"
      onClick={() => {
        setSelection(scope.ids);
      }}
    >
      {dashboardRu.choosePortfolios}
    </button>
  );
  const heading = (tools: React.ReactNode) => (
    <section className="sheet home-title home-heading" data-tour="overview">
      <div className="line home-heading-main">
        <h1 tabIndex={-1}>{navRu.home}</h1>
        <button className="plain mobile-analytics" onClick={() => select('analytics')}>
          {navRu.reports}
        </button>
        {tools}
      </div>
      <div className="line home-context">
        <div className="home-selection">
          <span>{selectionLabel(scope)}</span>
          {picker}
        </div>
        <label className="as-of">
          {ru.onDate}
          <DatePicker
            value={date}
            onChange={(next) => next && changeDate(next)}
            ariaLabel={ru.onDate}
            align="right"
          />
        </label>
      </div>
    </section>
  );
  return (
    <div>
      {hint}
      {analytics && (
        <section className="sheet home-title" data-tour="analytics">
          <div className="line">
            <h1 tabIndex={-1}>{navRu.reports}</h1>
            {picker}
          </div>
          <div className="line">
            <span>{selectionLabel(scope)}</span>
            <button className="plain mobile-analytics" onClick={() => select('overview')}>
              {navRu.home}
            </button>
          </div>
        </section>
      )}
      {analytics ? (
        <Analytics
          data={data}
          date={date}
          key={scope.ids.join()}
          go={go}
          mode={reportMode}
          onModeChange={onReportModeChange}
          workingPeriod={workingPeriod}
          applyWorkingPeriod={applyWorkingPeriod}
          resetWorkingPeriod={resetWorkingPeriod}
        />
      ) : (
        <>
          <Dashboard
            heading={heading}
            key={scope.ids.join()}
            {...{ home, go, select, data, date, reload, workingPeriod }}
          />
          {scope.selected.length !== 1 && (
            <section className="sheet">
              <h2>{ru.flags.free}</h2>
              {!scope.ids.length && <p>{dashboardRu.noSelection}</p>}
              {scope.selected.map((p) => {
                const free = BigInt(p.totals.free);
                const warning = free < 0n ? dashboardRu.negative : free < BigInt(p.minimum) ? ru.belowMinimum : '';
                return (
                  <button key={p.id} className="plain account-row" onClick={() => select(p.id)}>
                    <span>
                      <ItemIcon item={p} /> {p.name}
                      {warning && (
                        <small className="error">
                          <HomeIcon name="alert" className="inline-icon" /> {warning}
                        </small>
                      )}
                    </span>
                    <strong>{rubles(p.totals.free)}</strong>
                  </button>
                );
              })}
            </section>
          )}
        </>
      )}
      {selection && (
        <Dialog close={() => setSelection(undefined)} className="home-portfolios">
          <h2>{dashboardRu.choosePortfolios}</h2>
          <label className="toggle">
            <input
              type="checkbox"
              checked={active.length === selection.length}
              onChange={(event) => setSelection(event.target.checked ? active.map((p) => p.id) : [])}
            />
            {ru.allPortfolios}
          </label>
          {active.map((item) => (
            <label className="toggle" key={item.id}>
              <input
                type="checkbox"
                checked={selection.includes(item.id)}
                onChange={(event) =>
                  setSelection(
                    event.target.checked ? [...selection, item.id] : selection.filter((id) => id !== item.id),
                  )
                }
              />
              <ItemIcon item={item} /> {item.name}
            </label>
          ))}
          <button disabled={!selection.length} onClick={save}>
            {ru.save}
          </button>
        </Dialog>
      )}
    </div>
  );
}

type Target = { id: string; name: string; archived?: boolean; purgeAt?: string };
type Action = 'RESTORE' | 'PURGE' | 'ARCHIVE' | 'TRASH';
const labels = {
  RESTORE: ru.restore,
  PURGE: dashboardRu.purge,
  ARCHIVE: dashboardRu.archivePortfolio,
  TRASH: dashboardRu.trashPortfolio,
};
const hints = {
  RESTORE: '',
  PURGE: dashboardRu.purgeHint,
  ARCHIVE: dashboardRu.archiveHint,
  TRASH: dashboardRu.trashHint,
};

export function Lifecycle({ item, reload }: { item: Target; reload: (id?: string) => void }) {
  const [action, choose] = useState<Action>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  function close() {
    choose(undefined);
    setError('');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await portfolioClient.changeLifecycle(item.id, {
        action,
        ...Object.fromEntries(new FormData(event.currentTarget)),
        confirm: action === 'PURGE',
      });
      close();
      reload(action === 'RESTORE' ? item.id : undefined);
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lifecycle">
      <button className="plain" onClick={() => choose(item.archived || item.purgeAt ? 'RESTORE' : 'ARCHIVE')}>
        {item.archived || item.purgeAt ? ru.restore : dashboardRu.archivePortfolio}
      </button>
      <button className="plain error" onClick={() => choose(item.purgeAt ? 'PURGE' : 'TRASH')}>
        {item.purgeAt ? dashboardRu.purge : dashboardRu.trashPortfolio}
      </button>
      {action && (
        <Dialog
          close={() => {
            if (!busy) close();
          }}
        >
          <form onSubmit={submit}>
            <h2>{labels[action]}</h2>
            <p>
              <strong>{item.name}</strong>
            </p>
            <p>{hints[action]}</p>
            {(action === 'TRASH' || action === 'PURGE') && (
              <label>
                {dashboardRu.confirmName}: <strong>{item.name}</strong>
                <input required name="name" autoComplete="off" />
              </label>
            )}
            {action === 'PURGE' && (
              <>
                <label>
                  {ru.password}
                  <input type="password" autoComplete="current-password" required name="password" />
                </label>
                <label>
                  {ru.factor}
                  <input name="code" autoComplete="one-time-code" />
                </label>
                <small>{ru.optionalFactor}</small>
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button disabled={busy}>{ru.confirm}</button>
          </form>
        </Dialog>
      )}
    </div>
  );
}

export function Bin({ trash, reload }: { trash: Data['trash']; reload: (id?: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!trash.length) return null;
  return (
    <>
      <button className="plain" onClick={() => setOpen(true)} aria-label={`${ru.trash} (${trash.length})`}>
        <Icon path="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
        <span>
          {ru.trash} ({trash.length})
        </span>
      </button>
      {open && (
        <Dialog close={() => setOpen(false)}>
          <h2>{ru.trash}</h2>
          {trash.map((p) => (
            <div key={p.id} className="member">
              <strong>{p.name}</strong>
              <small>
                {dashboardRu.purgeAt} · {formatDateTime(p.purgeAt)}
              </small>
              <Lifecycle
                item={p}
                reload={(id) => {
                  setOpen(false);
                  reload(id);
                }}
              />
            </div>
          ))}
        </Dialog>
      )}
    </>
  );
}
