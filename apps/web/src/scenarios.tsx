import { useState, type FormEvent } from 'react';
import {
  planScenarioSchema,
  scenarioCompareSchema,
  scenarioListSchema,
  workspaceDataSchema,
  type Entry,
  type PlanScenario,
  type Portfolio,
  type ScenarioChange,
  type ScenarioCompare,
} from './contracts';
import { Dialog, finance, kopecks, rubles } from './finance';
import { ru } from './ru';
import { formatDateTime, today } from './timezone';
import './scenarios.css';

const text = ru.scenarios;
type Horizon = '12' | '24' | '36';
type AddChange = Extract<ScenarioChange, { type: 'ADD' }>;
type Overlay = { action: 'EDIT' | 'CANCEL'; amount: string; date: string; name?: string };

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
  return BigInt(value) > 0n ? '+' + rubles(value) : rubles(value);
}
function tone(value: string) {
  return BigInt(value) > 0n ? 'scenario-positive' : BigInt(value) < 0n ? 'scenario-negative' : '';
}
function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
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
function changeLabel(type: ScenarioImpactType) {
  return type === 'ADD' ? text.added : type === 'CANCEL' ? text.cancelled : text.edited;
}
type ScenarioImpactType = ScenarioCompare['changes'][number]['type'];

function Comparison({ data }: { data: ScenarioCompare }) {
  const last = data.points.at(-1)!;
  const lowDelta = (BigInt(data.summary.scenarioLow) - BigInt(data.summary.baseLow)).toString();
  const metrics = [
    {
      key: 'today',
      label: text.today,
      before: data.summary.baseFreeToday,
      after: data.summary.scenarioFreeToday,
      delta: data.summary.baseline,
      sub: '',
    },
    {
      key: 'low',
      label: text.minimum,
      before: data.summary.baseLow,
      after: data.summary.scenarioLow,
      delta: lowDelta,
      sub: `${dayLabel(data.summary.baseLowDate)} → ${dayLabel(data.summary.scenarioLowDate)}`,
    },
    {
      key: 'end',
      label: text.end,
      before: last.baseFree,
      after: last.scenarioFree,
      delta: last.delta,
      sub: dayLabel(last.date),
    },
  ];
  const unchanged = data.changes.length === 0 && BigInt(data.summary.baseline) === 0n;
  return (
    <div className="scenario-compare">
      <section>
        <h3>{ru.scenarios.changes}</h3>
        <div className="scenario-changes">
          <div className="scenario-change">
            <div>
              <strong>{text.baseline}</strong>
              <small>{dayLabel(data.today)}</small>
            </div>
            <strong className={tone(data.summary.baseline)}>{signed(data.summary.baseline)}</strong>
          </div>
          {data.changes.map((change) => (
            <div className="scenario-change" key={change.changeId}>
              <div>
                <strong>
                  {changeLabel(change.type)}
                  {change.name ? ': ' + change.name : ''}
                </strong>
                <small>
                  {change.date ? dayLabel(change.date) : ''}
                  {change.type === 'EDIT' && change.beforeFlow !== null && change.afterFlow !== null
                    ? ` · ${rubles(change.beforeFlow)} → ${rubles(change.afterFlow)}`
                    : ''}
                </small>
              </div>
              <strong className={tone(change.impact)}>{signed(change.impact)}</strong>
            </div>
          ))}
          {unchanged && <p>{text.noChanges}</p>}
        </div>
      </section>
      <section>
        <div className="scenario-metrics">
          {metrics.map((metric) => (
            <div className="scenario-metric" key={metric.key}>
              <div>
                <strong>{metric.label}</strong>
                {metric.sub && <small>{metric.sub}</small>}
              </div>
              <div className="scenario-values">
                <span>
                  <small>{text.plan}</small> {rubles(metric.before)}
                </span>
                <span aria-hidden="true">→</span>
                <span>
                  <small>{text.scenario}</small> {rubles(metric.after)}
                </span>
                <strong className={tone(metric.delta)}>{signed(metric.delta)}</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <div className="scenario-table-wrap">
          <table className="scenario-table">
            <thead>
              <tr>
                <th>{text.month}</th>
                <th>{text.plan}</th>
                <th>{text.scenario}</th>
                <th>{text.delta}</th>
              </tr>
            </thead>
            <tbody>
              {data.points.map((point) => (
                <tr key={point.date}>
                  <td>{monthLabel(point.date)}</td>
                  <td>{rubles(point.baseFree)}</td>
                  <td>{rubles(point.scenarioFree)}</td>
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

export function Scenarios({ item }: { item: Portfolio }) {
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState<Portfolio>();
  const [list, setList] = useState<PlanScenario[]>();
  const [view, setView] = useState<'list' | 'edit' | 'compare'>('list');
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string>();
  const [draftName, setDraftName] = useState('');
  const [adds, setAdds] = useState<AddChange[]>([]);
  const [overlays, setOverlays] = useState<Record<string, Overlay>>({});
  const [kind, setKind] = useState<'INCOME' | 'EXPENSE'>('EXPENSE');
  const [opName, setOpName] = useState('');
  const [opAmount, setOpAmount] = useState('');
  const [opDate, setOpDate] = useState(today());
  const [opAccount, setOpAccount] = useState('');
  const [compare, setCompare] = useState<ScenarioCompare>();
  const [horizon, setHorizon] = useState<Horizon>('12');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const now = today();
  const writable = item.role !== 'VIEWER' && !item.archived;
  const accounts = fresh?.accounts.filter((account) => !account.archivedOn && account.opening <= now) ?? [];
  const baseOps =
    fresh?.rows
      .filter(
        (row) =>
          !row.actual &&
          !row.cancelled &&
          BigInt(row.outstanding) > 0n &&
          (row.kind === 'INCOME' || row.kind === 'EXPENSE') &&
          !row.group &&
          row.date >= now,
      )
      .sort((a, b) => a.date.localeCompare(b.date)) ?? [];
  const baseIds = new Set(baseOps.map((row) => row.id));

  async function loadAll() {
    const day = today();
    const [data, scenarios] = await Promise.all([
      finance('?date=' + day + '&today=' + day, workspaceDataSchema),
      finance('/' + item.id + '/scenarios', scenarioListSchema),
    ]);
    const current = data.portfolios.find((portfolio) => portfolio.id === item.id);
    if (!current) throw new Error(ru.denied);
    setFresh(current);
    setList(scenarios);
  }
  function start() {
    setOpen(true);
    setView('list');
    setFresh(undefined);
    setList(undefined);
    setName('');
    setCompare(undefined);
    setEditingId(undefined);
    setError('');
    setLoading(true);
    void loadAll()
      .catch((e) => setError(errorMessage(e, ru.connectionError)))
      .finally(() => setLoading(false));
  }
  function close() {
    if (!busy) setOpen(false);
  }
  function backToList() {
    setView('list');
    setCompare(undefined);
    setError('');
  }
  function beginScenario(scenario: PlanScenario) {
    const nextAdds: AddChange[] = [];
    const nextOverlays: Record<string, Overlay> = {};
    for (const change of scenario.changes) {
      if (change.type === 'ADD') nextAdds.push(change);
      else if (change.type === 'CANCEL') {
        nextOverlays[change.operationId] = { action: 'CANCEL', amount: '', date: '' };
      } else {
        nextOverlays[change.operationId] = {
          action: 'EDIT',
          amount: change.amount ? rubles(change.amount, false) : '',
          date: change.date ?? '',
          ...(change.name ? { name: change.name } : {}),
        };
      }
    }
    setEditingId(scenario.id);
    setDraftName(scenario.name);
    setAdds(nextAdds);
    setOverlays(nextOverlays);
    setCompare(undefined);
    setError('');
    setView('edit');
  }
  function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = name.trim();
    if (!title) {
      setError(text.invalidName);
      return;
    }
    setEditingId(undefined);
    setDraftName(title);
    setAdds([]);
    setOverlays({});
    setCompare(undefined);
    setError('');
    setView('edit');
  }
  function addOperation(event: { preventDefault(): void }) {
    event.preventDefault();
    const title = opName.trim();
    if (!title) {
      setError(text.invalidOpName);
      return;
    }
    let amount: string;
    try {
      amount = kopecks(opAmount);
      if (BigInt(amount) <= 0n) throw new Error('amount');
    } catch {
      setError(text.invalidAmount);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(opDate)) {
      setError(text.invalidDate);
      return;
    }
    setAdds((current) => [
      ...current,
      {
        type: 'ADD',
        id: crypto.randomUUID(),
        kind,
        name: title,
        amount,
        date: opDate,
        accountId: opAccount || null,
      },
    ]);
    setOpName('');
    setOpAmount('');
    setError('');
  }
  function buildChanges(): ScenarioChange[] {
    const result: ScenarioChange[] = [...adds];
    const byId = new Map(baseOps.map((row) => [row.id, row]));
    for (const [operationId, overlay] of Object.entries(overlays)) {
      if (!baseIds.has(operationId)) continue;
      if (overlay.action === 'CANCEL') {
        result.push({ type: 'CANCEL', operationId });
        continue;
      }
      const edit: Extract<ScenarioChange, { type: 'EDIT' }> = { type: 'EDIT', operationId };
      if (overlay.amount.trim()) {
        try {
          const amount = kopecks(overlay.amount);
          if (BigInt(amount) <= 0n) throw new Error('amount');
          edit.amount = amount;
        } catch {
          throw new Error(text.invalidAmount);
        }
      }
      if (overlay.date && /^\d{4}-\d{2}-\d{2}$/.test(overlay.date)) edit.date = overlay.date;
      if (overlay.name) edit.name = overlay.name;
      if (!edit.amount && !edit.date && !edit.name) continue;
      // Если пользователь оставил исходные сумму и дату, изменение не нужно.
      const base = byId.get(operationId)!;
      if (edit.amount === base.outstanding && (!edit.date || edit.date === base.date) && !edit.name) continue;
      result.push(edit);
    }
    return result;
  }
  async function saveAndCompare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = draftName.trim();
    if (!title) {
      setError(text.invalidName);
      return;
    }
    let changes: ScenarioChange[];
    try {
      changes = buildChanges();
    } catch (e) {
      setError(errorMessage(e, text.invalidAmount));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await finance(
        '/' + item.id + '/scenarios' + (editingId ? '/' + editingId : ''),
        planScenarioSchema,
        { name: title, changes },
      );
      setEditingId(saved.id);
      setDraftName(saved.name);
      setList((current) => [saved, ...(current ?? []).filter((entry) => entry.id !== saved.id)]);
      const result = await finance(
        '/' + item.id + '/scenarios/' + saved.id + '/compare?today=' + today() + '&horizon=' + horizon,
        scenarioCompareSchema,
      );
      setCompare(result);
      setView('compare');
    } catch (e) {
      setError(errorMessage(e, text.saveFailed));
    } finally {
      setBusy(false);
    }
  }
  async function compareScenario(scenario: PlanScenario, months: Horizon = horizon) {
    setHorizon(months);
    setBusy(true);
    setError('');
    setCompare(undefined);
    setEditingId(scenario.id);
    setView('compare');
    try {
      const result = await finance(
        '/' + item.id + '/scenarios/' + scenario.id + '/compare?today=' + today() + '&horizon=' + months,
        scenarioCompareSchema,
      );
      setCompare(result);
    } catch (e) {
      setError(errorMessage(e, text.compareFailed));
    } finally {
      setBusy(false);
    }
  }
  async function removeScenario(scenario: PlanScenario) {
    setBusy(true);
    setError('');
    try {
      await finance('/' + item.id + '/scenarios/' + scenario.id + '/remove', null, {});
      setList((current) => current?.filter((entry) => entry.id !== scenario.id) ?? []);
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }
  function setOverlay(operationId: string, overlay: Overlay | undefined) {
    setOverlays((current) => {
      const next = { ...current };
      if (overlay) next[operationId] = overlay;
      else delete next[operationId];
      return next;
    });
  }

  return (
    <>
      <button className="secondary scenarios-open" type="button" onClick={start}>
        {text.open}
      </button>
      {open && (
        <Dialog close={close}>
          <div className="scenarios-dialog">
            {view === 'list' && (
              <>
                <h2>{text.title}</h2>
                {writable && (
                  <form className="scenarios-create" onSubmit={createDraft}>
                    <label>
                      {text.newName}
                      <input
                        value={name}
                        maxLength={80}
                        placeholder={text.newPlaceholder}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <button type="submit" disabled={busy || loading}>
                      {text.create}
                    </button>
                  </form>
                )}
                {error && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                {loading ? (
                  <p role="status">{text.loading}</p>
                ) : list?.length ? (
                  <ul className="scenarios-list">
                    {list.map((scenario) => (
                      <li key={scenario.id}>
                        <div className="scenario-info">
                          <strong>{scenario.name}</strong>
                          <small>
                            {text.updated}{' '}
                            {formatDateTime(scenario.updatedAt, { dateStyle: 'short', timeStyle: 'short' })}
                          </small>
                        </div>
                        <div className="scenario-actions">
                          <button
                            className="secondary"
                            type="button"
                            disabled={busy}
                            onClick={() => void compareScenario(scenario)}
                          >
                            {text.compare}
                          </button>
                          {writable && (
                            <>
                              <button
                                className="plain"
                                type="button"
                                disabled={busy}
                                onClick={() => beginScenario(scenario)}
                              >
                                {text.edit}
                              </button>
                              <button
                                className="plain"
                                type="button"
                                disabled={busy}
                                aria-label={text.remove}
                                title={text.remove}
                                onClick={() => void removeScenario(scenario)}
                              >
                                ×
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{text.empty}</p>
                )}
              </>
            )}

            {view === 'edit' && fresh && (
              <form className="scenarios-editor" onSubmit={(event) => void saveAndCompare(event)}>
                <div className="line">
                  <button className="plain" type="button" disabled={busy} onClick={backToList}>
                    ← {text.back}
                  </button>
                </div>
                <h2>{editingId ? draftName : text.newTitle}</h2>
                <label>
                  {text.newName}
                  <input
                    value={draftName}
                    maxLength={80}
                    required
                    onChange={(event) => setDraftName(event.target.value)}
                  />
                </label>
                <section className="scenario-section">
                  <h3>{text.addsTitle}</h3>
                  {adds.length > 0 && (
                    <div className="scenario-adds">
                      {adds.map((entry) => (
                        <div className="scenario-add-row" key={entry.id}>
                          <span>
                            <strong>
                              {entry.kind === 'INCOME' ? text.income : text.expense} · {entry.name}
                            </strong>
                            <small>
                              {dayLabel(entry.date)} · {rubles(entry.amount)}
                              {entry.accountId
                                ? ' · ' +
                                  (fresh.accounts.find((account) => account.id === entry.accountId)?.name ?? '')
                                : ' · ' + text.noAccount}
                            </small>
                          </span>
                          <button
                            className="plain"
                            type="button"
                            disabled={busy}
                            aria-label={text.removeChange + ': ' + entry.name}
                            onClick={() => setAdds((current) => current.filter((item) => item.id !== entry.id))}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="scenario-add-form">
                    <label>
                      {text.type}
                      <select
                        value={kind}
                        onChange={(event) => setKind(event.target.value as 'INCOME' | 'EXPENSE')}
                      >
                        <option value="EXPENSE">{text.expense}</option>
                        <option value="INCOME">{text.income}</option>
                      </select>
                    </label>
                    <label>
                      {text.addName}
                      <input value={opName} maxLength={120} onChange={(event) => setOpName(event.target.value)} />
                    </label>
                    <label>
                      {text.addAmount}
                      <input
                        inputMode="decimal"
                        value={opAmount}
                        onChange={(event) => setOpAmount(event.target.value)}
                      />
                    </label>
                    <label>
                      {text.addDate}
                      <input type="date" value={opDate} onChange={(event) => setOpDate(event.target.value)} />
                    </label>
                    <label>
                      {text.addAccount}
                      <select value={opAccount} onChange={(event) => setOpAccount(event.target.value)}>
                        <option value="">{text.noAccount}</option>
                        {accounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button className="secondary" type="button" disabled={busy} onClick={addOperation}>
                      {text.addButton}
                    </button>
                  </div>
                </section>
                <section className="scenario-section">
                  <h3>{text.baseTitle}</h3>
                  <p>{text.baseHint}</p>
                  {baseOps.length === 0 ? (
                    <p>{text.baseEmpty}</p>
                  ) : (
                    <div className="scenario-base-list">
                      {baseOps.map((row) => {
                        const title = entryTitle(row, fresh);
                        const overlay = overlays[row.id];
                        const action = overlay?.action ?? 'KEEP';
                        return (
                          <div className="scenario-base-row" key={row.id}>
                            <div className="scenario-base-head">
                              <span>
                                <strong>{title}</strong>
                                <small>
                                  {dayLabel(row.date)} · {rubles(row.outstanding)}
                                </small>
                              </span>
                              <select
                                aria-label={text.baseTitle + ': ' + title}
                                value={action}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  if (value === 'KEEP') setOverlay(row.id, undefined);
                                  else if (value === 'CANCEL')
                                    setOverlay(row.id, { action: 'CANCEL', amount: '', date: '' });
                                  else
                                    setOverlay(row.id, {
                                      action: 'EDIT',
                                      amount: rubles(row.outstanding, false),
                                      date: row.date,
                                    });
                                }}
                              >
                                <option value="KEEP">{text.actionKeep}</option>
                                <option value="EDIT">{text.actionEdit}</option>
                                <option value="CANCEL">{text.actionCancel}</option>
                              </select>
                            </div>
                            {overlay?.action === 'EDIT' && (
                              <div className="scenario-edit-row">
                                <label>
                                  {text.newAmount}
                                  <input
                                    inputMode="decimal"
                                    aria-label={text.newAmount + ': ' + title}
                                    value={overlay.amount}
                                    onChange={(event) =>
                                      setOverlay(row.id, { ...overlay, amount: event.target.value })
                                    }
                                  />
                                </label>
                                <label>
                                  {text.newDate}
                                  <input
                                    type="date"
                                    aria-label={text.newDate + ': ' + title}
                                    value={overlay.date}
                                    onChange={(event) =>
                                      setOverlay(row.id, { ...overlay, date: event.target.value })
                                    }
                                  />
                                </label>
                                <button
                                  className="plain"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setOverlay(row.id, undefined)}
                                >
                                  {text.removeEdit}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
                {error && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                <div className="scenario-editor-actions">
                  <button type="submit" disabled={busy}>
                    {text.saveCompare}
                  </button>
                  <button className="secondary" type="button" disabled={busy} onClick={backToList}>
                    {text.back}
                  </button>
                </div>
              </form>
            )}

            {view === 'compare' && (
              <>
                <div className="line">
                  <button className="plain" type="button" disabled={busy} onClick={backToList}>
                    ← {text.back}
                  </button>
                  {writable && compare && (
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => beginScenario(compare.scenario)}
                    >
                      {text.editScenario}
                    </button>
                  )}
                </div>
                <h2>{compare?.scenario.name ?? draftName}</h2>
                <label className="scenario-horizon">
                  {text.horizon}
                  <select
                    value={horizon}
                    disabled={busy || !compare}
                    onChange={(event) =>
                      compare && void compareScenario(compare.scenario, event.target.value as Horizon)
                    }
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
                {busy && !compare ? (
                  <p role="status">{text.comparing}</p>
                ) : compare ? (
                  <Comparison data={compare} />
                ) : null}
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
