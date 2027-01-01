import type { FinancialTarget } from './notification-feed';
import { FormSection } from './form-section';
import { GoalSchedulePanel } from './goal-schedule';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { GoalContribution, GoalView, Portfolio } from './contracts';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { accountLabel, SectionHeader, portfolioSections } from './account-shared';
import { Icon } from './ui';
import { today } from './timezone';
import './goals.css';

const text = accountsRu.goals;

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

export function Goals({
  target,
  item,
  open = true,
  onToggle,
  reload,
}: {
  target?: Extract<FinancialTarget, { kind: 'goal' }> | undefined;
  item: Portfolio;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
  reload?: (() => void) | undefined;
}) {
  const section = portfolioSections.goals;
  const [goals, setGoals] = useState<GoalView[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [scheduleId, setScheduleId] = useState<string>();
  const [editingId, setEditingId] = useState<string>();
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [contributions, setContributions] = useState<GoalContribution[]>([]);
  const [contribAmount, setContribAmount] = useState('');
  const [contribDate, setContribDate] = useState(today());
  const [recurring, setRecurring] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const writable = item.role !== 'VIEWER' && !item.archived;
  const savingsAccounts = item.accounts.filter(
    (account) => !account.archivedOn && (account.flags.savings || selectedAccounts.includes(account.id)),
  );

  const focused = useRef<typeof target>(undefined);
  useEffect(() => {
    if (!target || target === focused.current || !goals?.some((g) => g.id === target.goalId)) return;
    focused.current = target;
    if (writable && target.action === 'contribute') setScheduleId(target.goalId);
    const frame = requestAnimationFrame(() => document.getElementById('goal-' + target.goalId)?.focus());
    return () => cancelAnimationFrame(frame);
  }, [target, goals, writable]);
  async function loadGoals() {
    try {
      const list = await portfolioClient.listGoals(item.id, today());
      setGoals(list);
    } catch (e) {
      setError(errorMessage(e, text.loadFailed));
    }
  }
  useEffect(() => {
    let active = true;
    portfolioClient
      .listGoals(item.id, today())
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

  function rememberFocus() {
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
  }
  function restoreFocus() {
    const target = returnFocus.current;
    returnFocus.current = null;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else {
        const root = document.getElementById(section);
        (root?.querySelector<HTMLElement>('.goals-add') ?? document.getElementById(section + '-heading'))?.focus();
      }
    });
  }
  function resetForm() {
    setEditingId(undefined);
    setName('');
    setTargetAmount('');
    setTargetDate('');
    setSelectedAccounts([]);
    setContributions([]);
    setContribAmount('');
    setContribDate(today());
    setRecurring(false);
  }
  function openNew() {
    rememberFocus();
    resetForm();
    setError('');
    setNotice('');
    setFormOpen(true);
  }
  function cancelEdit() {
    resetForm();
    setError('');
    setNotice('');
    setFormOpen(false);
    restoreFocus();
  }
  function startEdit(goal: GoalView) {
    rememberFocus();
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
  useEffect(() => {
    if (!formOpen) return;
    const input = nameInput.current;
    if (input) {
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'nearest' });
    }
  }, [formOpen, editingId]);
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
      await portfolioClient.saveGoal(item.id, editingId || undefined, {
        name: title,
        targetAmount: target,
        targetDate,
        accountIds: selectedAccounts,
        contributions,
      });
      setNotice(text.saved);
      resetForm();
      setFormOpen(false);
      restoreFocus();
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
      await portfolioClient.removeGoal(item.id, goal.id);
      if (scheduleId === goal.id) setScheduleId(undefined);
      if (editingId === goal.id) {
        resetForm();
        setFormOpen(false);
        requestAnimationFrame(() => document.getElementById(section + '-heading')?.focus());
      }
      await loadGoals();
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }
  const negativeNames = (goals ?? []).filter((goal) => BigInt(goal.saved) < 0n).map((goal) => goal.name);
  const warning =
    !open && negativeNames.length > 0 ? (
      <p className="portfolio-section-warning" role="status">
        <Icon name="warning" size={18} />
        <span>
          {text.negativeWarning}: {negativeNames.join(', ')}
        </span>
      </p>
    ) : undefined;

  return (
    <section className="sheet goals" id={section} aria-labelledby={section + '-heading'}>
      <SectionHeader id={section} title={text.title} open={open} onToggle={onToggle} warning={warning} />
      <div id={section + '-content'} className="portfolio-section-body" hidden={!open}>
        <p>{text.hint}</p>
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
          <p>{text.loadFailed}</p>
        ) : goals.length === 0 ? (
          <p>{text.empty}</p>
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
                <article id={'goal-' + goal.id} tabIndex={-1} className="goal-card" key={goal.id}>
                  <header>
                    <div>
                      <strong>{goal.name}</strong>
                      <small>
                        {text.targetLabel}: {rubles(goal.targetAmount)} · {dayLabel(goal.targetDate)}
                      </small>
                    </div>
                    {writable && (
                      <FormSection actions>
                        <div className="goal-actions">
                          <button
                            className="plain"
                            type="button"
                            disabled={busy}
                            aria-expanded={scheduleId === goal.id}
                            onClick={() => {
                              setScheduleId((current) => (current === goal.id ? undefined : goal.id));
                              setNotice('');
                              setError('');
                            }}
                          >
                            {text.schedule}
                          </button>
                          <button className="plain" type="button" disabled={busy} onClick={() => startEdit(goal)}>
                            {text.edit}
                          </button>
                          <button
                            className="plain icon-button"
                            type="button"
                            disabled={busy}
                            aria-label={text.remove}
                            title={text.remove}
                            onClick={() => void remove(goal)}
                          >
                            <Icon name="close" size={18} />
                          </button>
                        </div>
                      </FormSection>
                    )}
                  </header>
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
                    <span>
                      <small>{text.progressLabel}</small>
                      <strong>{progress}%</strong>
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
                  {goal.linkedTransfers && goal.linkedTransfers.length > 0 && (
                    <ul className="goal-contributions goal-linked-transfers">
                      {goal.linkedTransfers.map((transfer) => (
                        <li key={transfer.groupId}>
                          {text.scheduleLinked}: {dayLabel(transfer.date)} · {rubles(transfer.remaining)}{' '}
                          {text.scheduleLinkedRemaining}
                          {BigInt(transfer.paid) > 0n && ` · ${rubles(transfer.paid)} ${text.scheduleLinkedPaid}`}
                          {transfer.cancelled && ` · ${text.scheduleLinkedCancelled}`}
                        </li>
                      ))}
                    </ul>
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
                  {writable && scheduleId === goal.id && (
                    <GoalSchedulePanel
                      item={item}
                      goal={goal}
                      onClose={() => setScheduleId(undefined)}
                      onApplied={async () => {
                        await loadGoals();
                        reload?.();
                      }}
                    />
                  )}
                </article>
              );
            })}
          </div>
        )}

        {writable &&
          (formOpen ? (
            <form className="goals-form" onSubmit={(event) => void save(event)}>
              <div className="goals-form-head">
                <h3>{editingId ? name || text.newTitle : text.newTitle}</h3>
                <button className="plain" type="button" disabled={busy} onClick={cancelEdit}>
                  {ru.cancel}
                </button>
              </div>
              <div className="goals-fields">
                <label>
                  {text.name}
                  <input
                    ref={nameInput}
                    value={name}
                    maxLength={80}
                    required
                    placeholder={text.namePlaceholder}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label>
                  {text.target}
                  <MoneyInput required value={targetAmount} onValueChange={setTargetAmount} />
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
                            event.target.checked
                              ? [...current, account.id]
                              : current.filter((id) => id !== account.id),
                          )
                        }
                      />
                      <span>{accountLabel(account)}</span>
                    </label>
                  ))
                )}
              </fieldset>
              <FormSection title={text.contributions}>
                <fieldset className="goals-contrib-fieldset">
                  <legend>{text.contributions}</legend>
                  {contributions.length === 0 ? (
                    <small>{text.noContributions}</small>
                  ) : (
                    <ul className="goal-contributions-edit">
                      {contributions.map((entry, index) => (
                        <li key={index}>
                          <span>
                            {rubles(entry.amount)} · {dayLabel(entry.date)} ·{' '}
                            {entry.recurring ? text.monthly : text.once}
                          </span>
                          <button
                            className="plain icon-button"
                            type="button"
                            aria-label={text.removeContribution}
                            title={text.removeContribution}
                            onClick={() =>
                              setContributions((current) => current.filter((_, item) => item !== index))
                            }
                          >
                            <Icon name="close" size={18} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="goals-contrib-form">
                    <label>
                      {text.contributionAmount}
                      <MoneyInput value={contribAmount} onValueChange={setContribAmount} />
                    </label>
                    <label>
                      {text.contributionDate}
                      <input
                        type="date"
                        value={contribDate}
                        onChange={(event) => setContribDate(event.target.value)}
                      />
                    </label>
                    <label className="toggle goals-recurring">
                      <input
                        type="checkbox"
                        checked={recurring}
                        onChange={(event) => setRecurring(event.target.checked)}
                      />
                      <span>{text.recurring}</span>
                    </label>
                    <button className="secondary" type="button" disabled={busy} onClick={addContribution}>
                      {text.addContribution}
                    </button>
                  </div>
                </fieldset>
              </FormSection>
              <div className="goals-form-actions">
                <button type="submit" disabled={busy}>
                  {text.save}
                </button>
              </div>
            </form>
          ) : (
            <button className="secondary goals-add" type="button" onClick={openNew}>
              {text.add}
            </button>
          ))}
      </div>
    </section>
  );
}
