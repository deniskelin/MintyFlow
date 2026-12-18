import { useState, type FormEvent } from 'react';
import {
  analyticsReportSchema,
  idResponse,
  planSnapshotSchema,
  workspaceDataSchema,
  type AnalyticsStats,
  type Entry,
  type PlanSnapshot,
  type Portfolio,
} from './contracts';
import { Dialog, finance, kopecks, rubles } from './finance';
import { formatDayLong, formatMonthTitle, monthEnd, monthStart } from './period';
import { ru } from './ru';
import { today } from './timezone';
import './month-close.css';

const text = ru.monthClose;

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
}

function accountLine(account: Portfolio['accounts'][number]) {
  return account.name;
}

function entryTitle(row: Entry, portfolio: Portfolio) {
  const category = row.splits.length
    ? row.splits
        .map((split) => portfolio.categories.find((item) => item.id === split.categoryId)?.name)
        .filter(Boolean)
        .join(' · ')
    : portfolio.categories.find((item) => item.id === row.categoryId)?.name;
  if (row.kind.startsWith('ADJUST_')) return ru.adjustment;
  if (row.transfer) return ru.transferTypes[row.transfer];
  if (row.kind === 'REFUND') return row.name ? ru.refund + ' · ' + row.name : ru.refund;
  const kind = row.kind === 'INCOME' ? ru.opTypes.INCOME : row.kind === 'EXPENSE' ? ru.opTypes.EXPENSE : row.kind;
  return row.name || (category ? kind + ' · ' + category : kind);
}

export function MonthClose({
  item,
  openEntry,
  add,
  reload,
}: {
  item: Portfolio;
  openEntry: (entry: Entry) => void;
  add?: ((date: string) => void) | undefined;
  reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState<Portfolio>();
  const [stats, setStats] = useState<AnalyticsStats>();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<PlanSnapshot>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const day = today();
  const month = day.slice(0, 7);

  async function loadState() {
    setLoading(true);
    setError('');
    try {
      const data = await finance('?date=' + day + '&today=' + day, workspaceDataSchema);
      const current = data.portfolios.find((portfolio) => portfolio.id === item.id);
      if (!current) throw new Error(ru.denied);
      setFresh(current);
      try {
        const report = await finance(
          '/analytics?portfolio=' + item.id + '&from=' + monthStart(day) + '&to=' + monthEnd(day) + '&today=' + day,
          analyticsReportSchema,
        );
        setStats(report.stats);
      } catch {
        setStats(undefined);
      }
      reload();
    } catch (e) {
      setError(errorMessage(e, ru.connectionError));
    } finally {
      setLoading(false);
    }
  }

  function start() {
    setOpen(true);
    setFresh(undefined);
    setStats(undefined);
    setInputs({});
    setSnapshot(undefined);
    setBusy(false);
    setError('');
    setNotice('');
    void loadState();
  }
  function close() {
    if (!busy) setOpen(false);
  }

  const accounts =
    fresh?.accounts.filter((account) => !account.archivedOn && account.opening <= day && account.typeId) ?? [];
  function parsed(account: Portfolio['accounts'][number]) {
    const raw = (inputs[account.id] ?? '').trim();
    if (!raw) return undefined;
    try {
      return kopecks(raw, true);
    } catch {
      return null;
    }
  }
  const changed = accounts.flatMap((account) => {
    const value = parsed(account);
    return value !== undefined && value !== null && value !== account.balance ? [{ account, value }] : [];
  });
  const invalid = accounts.some((account) => parsed(account) === null);

  async function reconcile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fresh || !changed.length || invalid) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      for (const { account, value } of changed) {
        await finance('/' + item.id + '/accounts/' + account.id + '/reconcile', idResponse, {
          date: day,
          balance: value,
          expected: account.balance,
          comment: text.reconcileComment,
        });
      }
      setInputs({});
      setNotice(text.reconciled);
      await loadState();
    } catch (e) {
      setError(errorMessage(e, ru.connectionError));
    } finally {
      setBusy(false);
    }
  }

  async function createSnapshot() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const created = await finance('/' + item.id + '/snapshots', planSnapshotSchema, {
        name: text.snapshotPrefix + ' · ' + formatMonthTitle(day),
        today: day,
      });
      setSnapshot(created);
      setNotice(text.snapshotCreated);
      reload();
    } catch (e) {
      setError(errorMessage(e, text.snapshotFailed));
    } finally {
      setBusy(false);
    }
  }

  const pending =
    fresh?.rows
      .filter((row) => !row.actual && !row.cancelled && row.date <= day && BigInt(row.outstanding) > 0n)
      .sort((a, b) => a.date.localeCompare(b.date)) ?? [];
  const nextMonth = (() => {
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
    return next.toISOString().slice(0, 10);
  })();

  return (
    <>
      {item.role !== 'VIEWER' && !item.archived && (
        <button className="secondary month-close-open" type="button" onClick={start}>
          {text.open}
        </button>
      )}
      {open && (
        <Dialog close={close}>
          <div className="month-close-dialog">
            <h2>{text.title}</h2>
            <small>{formatMonthTitle(day)}</small>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="month-close-notice">
                {notice}
              </p>
            )}
            {loading && !fresh ? (
              <p role="status">{text.loading}</p>
            ) : fresh ? (
              <>
                <section className="month-close-step">
                  <h3>
                    <span>1</span>
                    {text.reconcileTitle}
                  </h3>
                  <p>{text.reconcileHint}</p>
                  <form onSubmit={(event) => void reconcile(event)}>
                    <div className="month-close-accounts">
                      {accounts.map((account) => {
                        const value = parsed(account);
                        const diff =
                          value !== undefined && value !== null ? BigInt(value) - BigInt(account.balance) : null;
                        return (
                          <label className="month-close-account" key={account.id}>
                            <span>
                              {accountLine(account)}
                              <small>
                                {text.bookBalance}: {rubles(account.balance)}
                              </small>
                            </span>
                            <input
                              inputMode="decimal"
                              value={inputs[account.id] ?? ''}
                              placeholder={text.actualPlaceholder}
                              aria-label={text.actualBalance + ': ' + account.name}
                              onChange={(event) =>
                                setInputs((current) => ({ ...current, [account.id]: event.target.value }))
                              }
                            />
                            <small className={value === null ? 'error' : diff ? 'snapshot-negative' : ''}>
                              {value === null
                                ? ru.invalidMoney
                                : diff === null
                                  ? ''
                                  : diff === 0n
                                    ? text.matches
                                    : text.adjustment + ': ' + (diff > 0n ? '+' : '') + rubles(String(diff))}
                            </small>
                          </label>
                        );
                      })}
                    </div>
                    <button type="submit" disabled={busy || !changed.length || invalid}>
                      {text.reconcileApply}
                    </button>
                  </form>
                </section>

                <section className="month-close-step">
                  <h3>
                    <span>2</span>
                    {text.pendingTitle}
                  </h3>
                  {pending.length === 0 ? (
                    <p>{text.pendingEmpty}</p>
                  ) : (
                    <>
                      <p>{text.pendingHint}</p>
                      <div className="month-close-pending">
                        {pending.map((row) => (
                          <div className="month-close-row" key={row.id + ':' + row.date + ':' + row.kind}>
                            <span>
                              <strong>{entryTitle(row, fresh)}</strong>
                              <small>
                                {formatDayLong(row.date)} · {rubles(row.outstanding)}
                                {row.date < day ? ' · ' + ru.overdueOp : ''}
                              </small>
                            </span>
                            <button
                              className="secondary"
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setOpen(false);
                                openEntry(row);
                              }}
                            >
                              {text.openOperation}
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>

                <section className="month-close-step">
                  <h3>
                    <span>3</span>
                    {text.planTitle}
                  </h3>
                  {stats ? (
                    <div className="month-close-stats">
                      <div>
                        <small>{ru.figures.income}</small>
                        <strong>{rubles(stats.income)}</strong>
                      </div>
                      <div>
                        <small>{ru.figures.expense}</small>
                        <strong>{rubles(stats.expense)}</strong>
                      </div>
                      <div>
                        <small>{ru.figures.flow}</small>
                        <strong className={BigInt(stats.flow) < 0n ? 'snapshot-negative' : ''}>
                          {rubles(stats.flow)}
                        </strong>
                      </div>
                    </div>
                  ) : (
                    <p>{text.planUnavailable}</p>
                  )}
                  <small>{text.planHint}</small>
                </section>

                <section className="month-close-step">
                  <h3>
                    <span>4</span>
                    {text.finishTitle}
                  </h3>
                  {snapshot ? (
                    <>
                      <p>{text.finishDone}</p>
                      <p>
                        <strong>{snapshot.name}</strong>
                      </p>
                      <div className="month-close-actions">
                        {add && (
                          <button
                            className="secondary"
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setOpen(false);
                              add(nextMonth);
                            }}
                          >
                            {text.planNext}
                          </button>
                        )}
                        <button type="button" disabled={busy} onClick={close}>
                          {text.done}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p>{text.finishHint}</p>
                      <button type="button" disabled={busy} onClick={() => void createSnapshot()}>
                        {text.finish}
                      </button>
                    </>
                  )}
                </section>
              </>
            ) : null}
          </div>
        </Dialog>
      )}
    </>
  );
}
