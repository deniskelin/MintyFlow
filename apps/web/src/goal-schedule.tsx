import { useState, type FormEvent } from 'react';
import type { GoalView, GoalScheduleAnchor, Portfolio } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import { ru } from './ru';
import { rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { today } from './timezone';
import { accountLabel } from './account-shared';

const text = accountsRu.goals;

const DEBIT_BASES = new Set(['CASH', 'DEBIT', 'SAVINGS', 'DEPOSIT', 'OTHER']);

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function addMonths(date: string, months: number) {
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1 + months, day));
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}

function defaultHorizon(day: string, targetDate: string) {
  const base = targetDate >= day ? targetDate : day;
  const extended = addMonths(base, 6);
  const cap = addMonths(day, 35);
  return extended > cap ? cap : extended;
}

function dayLabel(date: string) {
  return new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function GoalSchedulePanel({
  item,
  goal,
  onApplied,
  onClose,
}: {
  item: Portfolio;
  goal: GoalView;
  onApplied: () => Promise<void> | void;
  onClose: () => void;
}) {
  const day = today();
  const ownAccounts = item.accounts.filter(
    (account) =>
      !account.archivedOn &&
      DEBIT_BASES.has(account.base) &&
      account.opening <= day &&
      (!account.archivedOn || account.archivedOn > day),
  );
  const destinationAccounts = item.accounts.filter(
    (account) =>
      !account.archivedOn &&
      account.opening <= day &&
      goal.accountIds.includes(account.id) &&
      account.flags.savings,
  );
  const incomeRows = item.rows
    .filter((row) => row.kind === 'INCOME' && !row.cancelled && !row.actual && row.at >= day)
    .sort((a, b) => a.at.localeCompare(b.at));
  const incomeById = new Map<string, (typeof incomeRows)[number]>();
  for (const row of incomeRows) if (!incomeById.has(row.id)) incomeById.set(row.id, row);
  const incomes = [...incomeById.values()];
  const [sourceId, setSourceId] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [anchorKind, setAnchorKind] = useState<'AFTER_INCOME' | 'DAY_OF_MONTH'>(
    incomes.length ? 'AFTER_INCOME' : 'DAY_OF_MONTH',
  );
  const [incomeId, setIncomeId] = useState(incomes[0]?.id ?? '');
  const [anchorDay, setAnchorDay] = useState(Number(goal.targetDate.slice(8, 10)));
  const [horizon, setHorizon] = useState(defaultHorizon(day, goal.targetDate));
  const [result, setResult] = useState<Awaited<ReturnType<typeof portfolioClient.previewGoalSchedule>>>();
  const [checked, setChecked] = useState<{
    today: string;
    horizon: string;
    sourceAccountId: string;
    destinationAccountId: string;
    anchor: GoalScheduleAnchor;
  }>();
  const [applyKey, setApplyKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const source = ownAccounts.some((account) => account.id === sourceId) ? sourceId : (ownAccounts[0]?.id ?? '');
  const destination = destinationAccounts.some((account) => account.id === destinationId)
    ? destinationId
    : (destinationAccounts[0]?.id ?? '');
  const selectedIncome = incomes.some((row) => row.id === incomeId) ? incomeId : (incomes[0]?.id ?? '');

  function clearResult() {
    setResult(undefined);
    setChecked(undefined);
    setApplyKey('');
    setError('');
  }

  function operationLabel(id: string) {
    const row = item.rows.find((entry) => entry.id === id);
    const name = row?.name?.trim() || text.scheduleUnknownOperation;
    return row ? `${name} · ${dayLabel(row.date)}` : name;
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearResult();
    setNotice('');
    if (!source || !destination) {
      setError(text.scheduleNoAccounts);
      return;
    }
    if (horizon < day) {
      setError(text.scheduleInvalidHorizon);
      return;
    }
    if (anchorKind === 'AFTER_INCOME' && !selectedIncome) {
      setError(text.scheduleNoIncome);
      return;
    }
    if (anchorKind === 'DAY_OF_MONTH' && (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31)) {
      setError(text.scheduleInvalidHorizon);
      return;
    }
    const anchor: GoalScheduleAnchor =
      anchorKind === 'AFTER_INCOME'
        ? { kind: 'AFTER_INCOME', operationId: selectedIncome }
        : { kind: 'DAY_OF_MONTH', day: anchorDay };
    const body = {
      today: day,
      horizon,
      sourceAccountId: source,
      destinationAccountId: destination,
      anchor,
    };
    setBusy(true);
    try {
      const data = await portfolioClient.previewGoalSchedule(item.id, goal.id, body);
      setResult(data);
      setChecked({
        today: day,
        horizon,
        sourceAccountId: source,
        destinationAccountId: destination,
        anchor,
      });
      setApplyKey(crypto.randomUUID());
    } catch (e) {
      setError(errorMessage(e, text.scheduleFailed));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!result || !checked) return;
    setBusy(true);
    setError('');
    try {
      await portfolioClient.applyGoalSchedule(
        item.id,
        goal.id,
        { ...checked, token: result.token },
        applyKey || undefined,
      );
      setResult(undefined);
      setChecked(undefined);
      setApplyKey('');
      setNotice(text.scheduleDone);
      await onApplied();
    } catch (e) {
      setError(errorMessage(e, text.scheduleApplyFailed));
    } finally {
      setBusy(false);
    }
  }

  const okCount = result?.contributions.filter((entry) => entry.status === 'OK').length ?? 0;
  return (
    <div className="goal-schedule">
      <div className="goals-form-head">
        <h3>{text.scheduleTitle}</h3>
        <button className="plain" type="button" disabled={busy} onClick={onClose}>
          {ru.cancel}
        </button>
      </div>
      <p>{text.scheduleHint}</p>
      {ownAccounts.length === 0 || destinationAccounts.length === 0 ? (
        <p role="alert" className="error">
          {text.scheduleNoAccounts}
        </p>
      ) : (
        <form className="goal-schedule-form" onSubmit={(event) => void preview(event)}>
          <label>
            {text.scheduleSource}
            <select
              value={source}
              onChange={(event) => {
                setSourceId(event.target.value);
                clearResult();
              }}
            >
              {ownAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {accountLabel(account)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {text.scheduleDestination}
            <select
              value={destination}
              onChange={(event) => {
                setDestinationId(event.target.value);
                clearResult();
              }}
            >
              {destinationAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {accountLabel(account)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {text.scheduleAnchor}
            <select
              value={anchorKind}
              onChange={(event) => {
                setAnchorKind(event.target.value as 'AFTER_INCOME' | 'DAY_OF_MONTH');
                clearResult();
              }}
            >
              {incomes.length > 0 && <option value="AFTER_INCOME">{text.scheduleAfterIncome}</option>}
              <option value="DAY_OF_MONTH">{text.scheduleDayOfMonth}</option>
            </select>
          </label>
          {anchorKind === 'AFTER_INCOME' ? (
            <label>
              {text.scheduleIncome}
              <select
                value={selectedIncome}
                onChange={(event) => {
                  setIncomeId(event.target.value);
                  clearResult();
                }}
              >
                {incomes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {(row.name?.trim() || text.scheduleUnknownOperation) + ' · ' + dayLabel(row.date)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {text.scheduleDay}
              <input
                type="number"
                min={1}
                max={31}
                required
                value={anchorDay}
                onChange={(event) => {
                  setAnchorDay(Number(event.target.value));
                  clearResult();
                }}
              />
            </label>
          )}
          <label>
            {text.scheduleHorizon}
            <input
              type="date"
              required
              value={horizon}
              onChange={(event) => {
                setHorizon(event.target.value);
                clearResult();
              }}
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy && !result ? text.scheduleCalculating : text.scheduleCalc}
          </button>
        </form>
      )}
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
      {result && (
        <div className="goal-schedule-result" role="status" aria-live="polite">
          {result.status === 'INVALID' ? (
            <p role="alert" className="error">
              {(result.reason && text.scheduleReasons[result.reason]) || text.scheduleInvalid}
            </p>
          ) : result.status === 'REACHED' ? (
            <p>{text.scheduleReached}</p>
          ) : (
            <>
              <dl className="goal-schedule-summary">
                <div>
                  <dt>{text.schedulePlanned}</dt>
                  <dd>{rubles(result.planned)}</dd>
                </div>
                <div>
                  <dt>{text.scheduleRemaining}</dt>
                  <dd>{rubles(result.remaining)}</dd>
                </div>
                <div>
                  <dt>{text.scheduleShortfall}</dt>
                  <dd className={BigInt(result.shortfall) > 0n ? 'error' : ''}>{rubles(result.shortfall)}</dd>
                </div>
                {result.achievableDate && (
                  <div>
                    <dt>{text.scheduleAchievable}</dt>
                    <dd>{dayLabel(result.achievableDate)}</dd>
                  </div>
                )}
              </dl>
              {result.horizonLimited && (
                <p className="goal-schedule-warning" role="note">
                  {text.scheduleHorizonLimited}
                </p>
              )}
              {result.limiting && (
                <p className="goal-schedule-limiting">
                  {text.scheduleLimiting}: {operationLabel(result.limiting.operationId)} ·{' '}
                  {rubles(result.limiting.amount)} · {dayLabel(result.limiting.date)}
                </p>
              )}
              {result.contributions.length > 0 && (
                <ul className="goal-schedule-list">
                  {result.contributions.map((entry, index) => (
                    <li key={index} className={entry.status === 'PROBLEM' ? 'goal-schedule-problem' : ''}>
                      <div className="goal-schedule-row">
                        <strong>{dayLabel(entry.date)}</strong>
                        <strong>{rubles(entry.amount)}</strong>
                        <span className={entry.status === 'PROBLEM' ? 'error' : 'goal-reached'}>
                          {entry.status === 'OK' ? text.scheduleOk : text.scheduleProblem}
                        </span>
                      </div>
                      <small>
                        {text.scheduleBalanceAfter}: {rubles(entry.balanceAfter)} · {text.scheduleFreeAfter}:{' '}
                        {rubles(entry.freeAfter)} · {text.scheduleRemainingAfter}: {rubles(entry.remainingAfter)}
                      </small>
                      {entry.status === 'PROBLEM' && (
                        <>
                          {entry.blockers.length > 0 && (
                            <ul className="goal-schedule-blockers">
                              {entry.blockers.map((blocker, blockerIndex) => (
                                <li key={blockerIndex}>
                                  {text.scheduleBlockers[blocker.kind]} · {rubles(blocker.amount)} ·{' '}
                                  {dayLabel(blocker.date)}
                                  {blocker.operationId ? ' · ' + operationLabel(blocker.operationId) : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                          {entry.limiting && (
                            <small>
                              {text.scheduleLimiting}: {operationLabel(entry.limiting.operationId)} ·{' '}
                              {rubles(entry.limiting.amount)} · {dayLabel(entry.limiting.date)}
                            </small>
                          )}
                          <small>
                            {entry.laterDate ? `${text.scheduleLater} ${dayLabel(entry.laterDate)}` : ''}
                            {entry.laterDate && entry.reducedAmount ? ' · ' : ''}
                            {entry.reducedAmount ? `${text.scheduleReduce} ${rubles(entry.reducedAmount)}` : ''}
                          </small>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {BigInt(result.shortfall) > 0n && okCount > 0 && <p>{text.schedulePartial}</p>}
              {okCount > 0 && (
                <button type="button" disabled={busy} onClick={() => void apply()}>
                  {busy ? text.scheduleApplying : text.scheduleApply}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
