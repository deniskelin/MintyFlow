import { useState, type FormEvent } from 'react';
import type { PlanSnapshot, Portfolio, SnapshotChange, SnapshotCompare } from './contracts';
import { planSnapshotSchema, snapshotCompareSchema, snapshotListSchema } from './contracts';
import { Dialog, finance, rubles } from './finance';
import { ru } from './ru';
import { formatDateTime, today } from './timezone';
import './snapshots.css';

const text = ru.snapshots;
type Horizon = '12' | '24' | '36';

function dayLabel(date: string) {
  return new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
function monthLabel(date: string) {
  return new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
}
function signed(value: string) {
  if (BigInt(value) > 0n) return '+' + rubles(value);
  return rubles(value);
}
function tone(value: string) {
  return BigInt(value) > 0n ? 'snapshot-positive' : BigInt(value) < 0n ? 'snapshot-negative' : '';
}
function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
}
function kindLabel(kind: SnapshotChange['kind']) {
  return kind === 'ADDED' ? text.added : kind === 'REMOVED' ? text.removed : text.changed;
}

function Change({ change }: { change: SnapshotChange }) {
  const flow =
    change.kind === 'CHANGED' && change.beforeFlow !== null && change.afterFlow !== null
      ? `${text.flow}: ${rubles(change.beforeFlow)} → ${rubles(change.afterFlow)}`
      : '';
  return (
    <div className="snapshot-change">
      <div>
        <strong>
          {kindLabel(change.kind)}
          {change.name ? ': ' + change.name : ''}
        </strong>
        <small>{[change.date ? dayLabel(change.date) : '', flow].filter(Boolean).join(' · ')}</small>
      </div>
      <strong className={tone(change.impact)} title={text.delta}>
        {signed(change.impact)}
      </strong>
    </div>
  );
}

function Comparison({ data }: { data: SnapshotCompare }) {
  const last = data.points.at(-1)!;
  const metrics = [
    {
      key: 'today',
      label: text.today,
      before: data.summary.snapshotFreeToday,
      after: data.summary.currentFreeToday,
      delta: data.summary.baseline,
      sub: '',
    },
    {
      key: 'low',
      label: text.minimum,
      before: data.summary.snapshotLow,
      after: data.summary.currentLow,
      delta: (BigInt(data.summary.currentLow) - BigInt(data.summary.snapshotLow)).toString(),
      sub: `${dayLabel(data.summary.snapshotLowDate)} → ${dayLabel(data.summary.currentLowDate)}`,
    },
    {
      key: 'end',
      label: text.end,
      before: last.snapshotFree,
      after: last.currentFree,
      delta: last.delta,
      sub: dayLabel(last.date),
    },
  ];
  const unchanged = data.changes.length === 0 && BigInt(data.summary.baseline) === 0n;
  return (
    <div className="snapshot-compare">
      <section>
        <h3>{text.summary}</h3>
        <div className="snapshot-metrics">
          {metrics.map((metric) => (
            <div className="snapshot-metric" key={metric.key}>
              <div>
                <strong>{metric.label}</strong>
                {metric.sub && <small>{metric.sub}</small>}
              </div>
              <div className="snapshot-values">
                <span>
                  <small>{text.was}</small> {rubles(metric.before)}
                </span>
                <span aria-hidden="true">→</span>
                <span>
                  <small>{text.now}</small> {rubles(metric.after)}
                </span>
                <strong className={tone(metric.delta)}>{signed(metric.delta)}</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>{text.changes}</h3>
        <div className="snapshot-changes">
          <div className="snapshot-change">
            <div>
              <strong>{text.baseline}</strong>
              <small>{dayLabel(data.today)}</small>
            </div>
            <strong className={tone(data.summary.baseline)}>{signed(data.summary.baseline)}</strong>
          </div>
          {data.changes.map((change, index) => (
            <Change change={change} key={(change.operationId ?? '') + ':' + index} />
          ))}
          {unchanged && <p>{text.noChanges}</p>}
        </div>
      </section>
      <section>
        <h3>{text.horizon}</h3>
        <div className="snapshot-table-wrap">
          <table className="snapshot-table">
            <thead>
              <tr>
                <th>{text.month}</th>
                <th>{text.was}</th>
                <th>{text.now}</th>
                <th>{text.delta}</th>
              </tr>
            </thead>
            <tbody>
              {data.points.map((point) => (
                <tr key={point.date}>
                  <td>{monthLabel(point.date)}</td>
                  <td>{rubles(point.snapshotFree)}</td>
                  <td>{rubles(point.currentFree)}</td>
                  <td className={tone(point.delta)}>{signed(point.delta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function Snapshots({ item }: { item: Portfolio }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PlanSnapshot[]>();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<PlanSnapshot>();
  const [compare, setCompare] = useState<SnapshotCompare>();
  const [horizon, setHorizon] = useState<Horizon>('12');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const writable = item.role !== 'VIEWER' && !item.archived;
  const now = today();

  async function refreshList() {
    setBusy(true);
    setError('');
    try {
      setItems(await finance('/' + item.id + '/snapshots', snapshotListSchema));
    } catch (e) {
      setError(errorMessage(e, text.loading));
    } finally {
      setBusy(false);
    }
  }
  function start() {
    setOpen(true);
    setItems(undefined);
    setSelected(undefined);
    setCompare(undefined);
    setError('');
    setName('');
    setHorizon('12');
    void refreshList();
  }
  function close() {
    if (!busy) setOpen(false);
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const trimmed = name.trim();
      const body = trimmed ? { name: trimmed, today: today() } : { today: today() };
      const created = await finance('/' + item.id + '/snapshots', planSnapshotSchema, body);
      setName('');
      setItems((current) => [created, ...(current ?? [])]);
    } catch (e) {
      setError(errorMessage(e, text.createFailed));
    } finally {
      setBusy(false);
    }
  }
  async function remove(snapshot: PlanSnapshot) {
    setBusy(true);
    setError('');
    try {
      await finance('/' + item.id + '/snapshots/' + snapshot.id + '/remove', null, {});
      setItems((current) => current?.filter((entry) => entry.id !== snapshot.id));
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }
  async function compareWith(snapshot: PlanSnapshot, months: Horizon = horizon) {
    setSelected(snapshot);
    setCompare(undefined);
    setHorizon(months);
    setBusy(true);
    setError('');
    try {
      const result = await finance(
        '/' + item.id + '/snapshots/' + snapshot.id + '/compare?today=' + today() + '&horizon=' + months,
        snapshotCompareSchema,
      );
      setCompare(result);
    } catch (e) {
      setError(errorMessage(e, text.compareFailed));
    } finally {
      setBusy(false);
    }
  }
  function back() {
    setSelected(undefined);
    setCompare(undefined);
    setError('');
  }

  return (
    <>
      <button className="secondary snapshots-open" type="button" onClick={start}>
        {text.open}
      </button>
      {open && (
        <Dialog close={close}>
          <div className="snapshots-dialog">
            {selected ? (
              <>
                <div className="line">
                  <button className="plain" type="button" disabled={busy} onClick={back}>
                    ← {text.back}
                  </button>
                </div>
                <h2>{selected.name}</h2>
                <small>
                  {text.on} {dayLabel(selected.asOf)}
                </small>
                <label className="snapshot-horizon">
                  {text.horizon}
                  <select
                    value={horizon}
                    disabled={busy}
                    onChange={(event) => void compareWith(selected, event.target.value as Horizon)}
                  >
                    {(['12', '24', '36'] as const).map((months) => (
                      <option key={months} value={months}>
                        {months} {text.months}
                      </option>
                    ))}
                  </select>
                </label>
                {error && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                {compare ? <Comparison data={compare} /> : busy && <p role="status">{text.comparing}</p>}
              </>
            ) : (
              <>
                <h2>{text.title}</h2>
                {writable && (
                  <form className="snapshots-create" onSubmit={(event) => void create(event)}>
                    <label>
                      {text.name}
                      <input
                        value={name}
                        maxLength={80}
                        placeholder={text.namePlaceholder}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <button type="submit" disabled={busy}>
                      {text.create}
                    </button>
                  </form>
                )}
                {error && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                {busy && items === undefined ? (
                  <p role="status">{text.loading}</p>
                ) : items?.length ? (
                  <ul className="snapshots-list">
                    {items.map((snapshot) => {
                      const expired = snapshot.through < now;
                      return (
                        <li key={snapshot.id}>
                          <div className="snapshot-info">
                            <strong>{snapshot.name}</strong>
                            <small>
                              {text.on} {dayLabel(snapshot.asOf)} · {text.created}{' '}
                              {formatDateTime(snapshot.createdAt, { dateStyle: 'short', timeStyle: 'short' })}
                            </small>
                            {expired && <small className="error">{text.expired}</small>}
                          </div>
                          <div className="snapshot-actions">
                            <button
                              className="secondary"
                              type="button"
                              disabled={busy || expired}
                              title={expired ? text.expired : undefined}
                              onClick={() => void compareWith(snapshot)}
                            >
                              {text.compare}
                            </button>
                            {writable && (
                              <button
                                className="plain"
                                type="button"
                                disabled={busy}
                                aria-label={text.remove}
                                title={text.remove}
                                onClick={() => void remove(snapshot)}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p>{text.empty}</p>
                )}
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
