import { useEffect, useState, type FormEvent } from 'react';
import {
  goalViewListSchema,
  planGoalSchema,
  type GoalContribution,
  type GoalView,
  type Portfolio,
} from './contracts';
import { finance, kopecks, rubles } from './finance';
import { ru } from './ru';
import { today } from './timezone';
import './goals.css';

const text = ru.goals;

function dayLabel(date: string) {
  return new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
}
function percent(saved: string, target: string) {
  const targetValue = BigInt(target);
  if (targetValue <= 0n) return 0;
  const value = (BigInt(saved) * 100n) / targetValue;
  if (value <= 0n) return 0;
  if (value >= 100n) return 100;
  return Number(value);
}

export function Goals({ item }: { item: Portfolio }) {
  const [goals, setGoals] = useState<GoalView[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string>();
  const [formOpen, setFormOpen] = useState(false);
  const showForm = formOpen || Boolean(editingId);
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [contributions, setContributions] = useState<GoalContribution[]>([]);
  const [contribAmount, setContribAmount] = useState('');
  const [contribDate, setContribDate] = useState(today());
  const [recurring, setRecurring] = useState(false);
  const writable = item.role !== 'VIEWER' && !item.archived;
  const savingsAccounts = item.accounts.filter(
    (account) => !account.archivedOn && (account.flags.savings || selectedAccounts.includes(account.id)),
  );

  async function loadGoals() {
    try {
      const list = await finance('/' + item.id + '/goals?today=' + today(), goalViewListSchema);
      setGoals(list);
    } catch (e) {
      setError(errorMessage(e, text.loadFailed));
    }
  }
  useEffect(() => {
    let active = true;
    finance('/' + item.id + '/goals?today=' + today(), goalViewListSchema)
      .then((list) => {
        if (active) setGoals(list);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e, text.loadFailed));
      });
    return () => {
      active = false;
    };
  }, [item.id]);

  function resetForm(keepOpen = false) {
    setEditingId(undefined);
    setName('');
    setTargetAmount('');
    setTargetDate('');
    setSelectedAccounts([]);
    setContributions([]);
    setContribAmount('');
    setContribDate(today());
    setRecurring(false);
    setFormOpen(keepOpen);
  }
  function startEdit(goal: GoalView) {
    setEditingId(goal.id);
    setName(goal.name);
    setTargetAmount(rubles(goal.targetAmount, false));
    setTargetDate(goal.targetDate);
    setSelectedAccounts(goal.accountIds);
    setContributions(goal.contributions);
    setError('');
    setNotice('');
    setFormOpen(true);
  }
  function addContribution() {
    let amount: string;
    try {
      amount = kopecks(contribAmount, false);
      if (BigInt(amount) <= 0n) throw new Error('amount');
    } catch {
      setError(text.invalidContribution);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(contribDate)) {
      setError(text.invalidContribution);
      return;
    }
    setContributions((current) => [...current, { amount, date: contribDate, recurring }]);
    setContribAmount('');
    setError('');
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = name.trim();
    if (!title) {
      setError(text.invalidName);
      return;
    }
    let target: string;
    try {
      target = kopecks(targetAmount, false);
      if (BigInt(target) <= 0n) throw new Error('target');
    } catch {
      setError(text.invalidTarget);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      setError(text.noDate);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await finance('/' + item.id + '/goals' + (editingId ? '/' + editingId : ''), planGoalSchema, {
        name: title,
        targetAmount: target,
        targetDate,
        accountIds: selectedAccounts,
        contributions,
      });
      setNotice(text.saved);
      resetForm();
      await loadGoals();
    } catch (e) {
      setError(errorMessage(e, text.saveFailed));
    } finally {
      setBusy(false);
    }
  }
  async function remove(goal: GoalView) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await finance('/' + item.id + '/goals/' + goal.id + '/remove', null, {});
      if (editingId === goal.id) resetForm();
      await loadGoals();
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sheet goals">
      <div className="section-head">
        <h2>{text.title}</h2>
        {writable && (
          <button
            type="button"
            className="secondary"
            aria-expanded={showForm}
            aria-controls="goal-form"
            onClick={() => {
              setError('');
              setNotice('');
              if (showForm) resetForm();
              else resetForm(true);
            }}
          >
            {showForm ? ru.cancel : text.add}
          </button>
        )}
      </div>
      <p className="section-hint">{text.hint}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="goals-notice">
          {notice}
        </p>
      )}
      {goals === undefined ? (
        <p className="section-empty">{text.loadFailed}</p>
      ) : goals.length === 0 ? (
        <p className="section-empty">{text.empty}</p>
      ) : (
        <div className="goals-list">
          {goals.map((goal) => {
            const target = BigInt(goal.targetAmount);
            const saved = BigInt(goal.saved);
            const progress = percent(goal.saved, goal.targetAmount);
            const accountNames = goal.accountIds
              .map((id) => item.accounts.find((account) => account.id === id)?.name)
              .filter(Boolean)
              .join(' · ');
            return (
              <article className="goal-card" key={goal.id}>
                <header>
                  <div>
                    <strong>{goal.name}</strong>
                    <small>
                      {text.targetLabel}: {rubles(goal.targetAmount)} · {dayLabel(goal.targetDate)}
                    </small>
                  </div>
                  {writable && (
                    <div className="goal-actions">
                      <button className="plain" type="button" disabled={busy} onClick={() => startEdit(goal)}>
                        {text.edit}
                      </button>
                      <button
                        className="plain"
                        type="button"
                        disabled={busy}
                        aria-label={text.remove}
                        title={text.remove}
                        onClick={() => void remove(goal)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </header>
                <div className="goal-progress-row">
                  <div
                    className="goal-progress"
                    role="progressbar"
                    aria-label={text.progressLabel + ': ' + goal.name}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progress}
                  >
                    <span style={{ width: progress + '%' }} />
                  </div>
                  <strong className="goal-percent">{progress}%</strong>
                </div>
                <div className="goal-values">
                  <span>
                    <small>{text.savedLabel}</small>
                    <strong>{rubles(goal.saved)}</strong>
                  </span>
                  <span>
                    <small>{text.projectedLabel}</small>
                    <strong className={BigInt(goal.projected) >= target ? 'goal-reached' : ''}>
                      {rubles(goal.projected)}
                    </strong>
                  </span>
                </div>
                {saved < 0n && (
                  <small className="error">
                    {text.savedLabel}: {rubles(goal.saved)}
                  </small>
                )}
                {accountNames && (
                  <small>
                    {text.accounts}: {accountNames}
                  </small>
                )}
                {goal.contributions.length > 0 && (
                  <ul className="goal-contributions">
                    {goal.contributions.map((entry, index) => (
                      <li key={index}>
                        {rubles(entry.amount)} · {dayLabel(entry.date)} ·{' '}
                        {entry.recurring ? text.monthly : text.once}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}

      {writable && showForm && (
        <form id="goal-form" className="goals-form" onSubmit={(event) => void save(event)}>
          <h3>{editingId ? name : text.newTitle}</h3>
          <div className="goals-fields">
            <label>
              {text.name}
              <input
                value={name}
                maxLength={80}
                required
                placeholder={text.namePlaceholder}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              {text.target}
              <input
                inputMode="decimal"
                required
                value={targetAmount}
                onChange={(event) => setTargetAmount(event.target.value)}
              />
            </label>
            <label>
              {text.date}
              <input
                type="date"
                required
                value={targetDate}
                onChange={(event) => setTargetDate(event.target.value)}
              />
            </label>
          </div>
          <fieldset className="goals-accounts">
            <legend>{text.accounts}</legend>
            {savingsAccounts.length === 0 ? (
              <small>{text.noAccounts}</small>
            ) : (
              savingsAccounts.map((account) => (
                <label className="toggle" key={account.id}>
                  <input
                    type="checkbox"
                    checked={selectedAccounts.includes(account.id)}
                    onChange={(event) =>
                      setSelectedAccounts((current) =>
                        event.target.checked ? [...current, account.id] : current.filter((id) => id !== account.id),
                      )
                    }
                  />
                  {account.name}
                </label>
              ))
            )}
          </fieldset>
          <fieldset className="goals-contrib-fieldset">
            <legend>{text.contributions}</legend>
            {contributions.length === 0 ? (
              <small>{text.noContributions}</small>
            ) : (
              <ul className="goal-contributions-edit">
                {contributions.map((entry, index) => (
                  <li key={index}>
                    <span>
                      {rubles(entry.amount)} · {dayLabel(entry.date)} · {entry.recurring ? text.monthly : text.once}
                    </span>
                    <button
                      className="plain"
                      type="button"
                      aria-label={text.removeContribution}
                      title={text.removeContribution}
                      onClick={() => setContributions((current) => current.filter((_, item) => item !== index))}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="goals-contrib-form">
              <label>
                {text.contributionAmount}
                <input
                  inputMode="decimal"
                  value={contribAmount}
                  onChange={(event) => setContribAmount(event.target.value)}
                />
              </label>
              <label>
                {text.contributionDate}
                <input type="date" value={contribDate} onChange={(event) => setContribDate(event.target.value)} />
              </label>
              <label className="toggle goals-recurring">
                <input
                  type="checkbox"
                  checked={recurring}
                  onChange={(event) => setRecurring(event.target.checked)}
                />
                {text.recurring}
              </label>
              <button className="secondary" type="button" disabled={busy} onClick={addContribution}>
                {text.addContribution}
              </button>
            </div>
          </fieldset>
          <div className="goals-form-actions">
            <button type="submit" disabled={busy}>
              {text.save}
            </button>
            <button className="secondary" type="button" disabled={busy} onClick={() => resetForm()}>
              {ru.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
