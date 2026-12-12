import { useEffect, useState } from 'react';
import { today } from './accounts';
import { finance, rubles } from './finance';
import { ru } from './ru';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import './spending.css';

type Result = { own: string; withCredit: string | null; low: string; lowDate: string; minimum: string };
const label = (date: string) => date.split('-').reverse().join('.');
function monthEnd(day: string, months: number) {
  const result = new Date(day);
  result.setUTCMonth(result.getUTCMonth() + months, 0);
  return result.toISOString().slice(0, 10);
}

export function Warning({ row, item }: { row: Entry; item: Portfolio }) {
  if (!row.included) return null;
  if (BigInt(row.free) < 0n)
    return (
      <small className="error">
        {ru.gap} · {rubles(String(-BigInt(row.free)))}
      </small>
    );
  if (row.shortfalls.length)
    return (
      <small className="account-short">
        {row.shortfalls
          .map(
            (s) =>
              (item.accounts.find((a) => a.id === s.accountId)?.name ?? ru.opAccount) +
              ' · ' +
              ru.missingFunds.toLowerCase() +
              ' ' +
              rubles(s.amount),
          )
          .join(' · ')}
      </small>
    );
  if (BigInt(row.free) < BigInt(item.minimum)) return <small className="below-floor">{ru.belowMinimum}</small>;
  return null;
}

export function Spending({
  item,
  open,
  title,
}: {
  item: Portfolio;
  open: (entry: Entry) => void;
  title: (entry: Entry) => string;
}) {
  const day = today(),
    end = monthEnd(day, 1),
    max = monthEnd(day, 36);
  const [mode, choose] = useState<keyof typeof ru.horizons>('MONTH');
  const [custom, pick] = useState(end);
  const [income, select] = useState('');
  const [result, display] = useState<Result>();
  const [failed, fail] = useState(false);
  const pending = item.rows.filter((r) => !r.actual);
  const overdue = pending.filter((r) => r.date < day);
  const options = pending.filter((r) => r.kind === 'INCOME' && r.date >= day && r.date <= max);
  const suggested = options.find((r) =>
    [r.name, item.categories.find((c) => c.id === r.categoryId)?.name].some(
      (s) => s?.trim().toLowerCase() === ru.salary.toLowerCase(),
    ),
  );
  const pay = options.find((r) => r.id === income) ?? suggested;
  const before = mode === 'SALARY' ? pay?.id : undefined;
  const through =
    mode === 'MONTH'
      ? end
      : mode === 'THIRTY'
        ? new Date(Date.parse(day) + 29 * 86400000).toISOString().slice(0, 10)
        : mode === 'SALARY'
          ? pay?.date
          : custom;
  const valid = !!through && through >= day && through <= max;
  useEffect(() => {
    let active = true;
    fail(false);
    if (!valid) {
      display(undefined);
      return;
    }
    finance('/' + item.id + '/spending?today=' + day + '&through=' + through + (before ? '&before=' + before : ''))
      .then((data) => {
        if (active) display(data);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [item, day, through, before, valid, mode]);
  function reset() {
    display(undefined);
    fail(false);
  }
  return (
    <section className="sheet spending">
      <div className="line">
        <h2>{ru.spendable}</h2>
        <select
          aria-label={ru.horizon}
          value={mode}
          onChange={(e) => {
            reset();
            choose(e.target.value as keyof typeof ru.horizons);
          }}
        >
          {Object.entries(ru.horizons).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </div>
      {mode === 'DATE' && (
        <input
          type="date"
          aria-label={ru.through}
          min={day}
          max={max}
          value={custom}
          onChange={(e) => {
            reset();
            pick(e.target.value);
          }}
        />
      )}
      {mode === 'SALARY' && options.length > 0 && (
        <select
          aria-label={ru.nextIncome}
          value={pay?.id ?? ''}
          onChange={(e) => {
            reset();
            select(e.target.value);
          }}
        >
          <option value="" disabled>
            {ru.nextIncome}
          </option>
          {options.map((r) => (
            <option key={r.id} value={r.id}>
              {label(r.date)} · {title(r)} · {rubles(r.outstanding)}
            </option>
          ))}
        </select>
      )}
      {failed ? (
        <p role="alert">{ru.connectionError}</p>
      ) : !valid ? (
        <p>{mode === 'SALARY' ? (options.length ? ru.nextIncome : ru.noSalary) : ru.pickHorizon}</p>
      ) : !result ? (
        <p>{ru.calculating}</p>
      ) : (
        <>
          <div className="room-values">
            <div>
              <small>{ru.spendOwn}</small>
              <strong>{rubles(result.own)}</strong>
            </div>
            {result.withCredit !== null && (
              <div>
                <small>{ru.spendCredit}</small>
                <strong>{rubles(result.withCredit)}</strong>
              </div>
            )}
          </div>
          <small>
            {label(day)} – {label(through!)} · {ru.minimum} {rubles(result.minimum)}
          </small>
          <small
            className={
              BigInt(result.low) < 0n ? 'error' : BigInt(result.low) < BigInt(result.minimum) ? 'below-floor' : ''
            }
          >
            {ru.intradayLow} {rubles(result.low)} · {label(result.lowDate)}
          </small>
          {result.withCredit !== null && <small>{ru.alternative}</small>}
        </>
      )}
      {overdue.length > 0 && (
        <details>
          <summary>
            {ru.overdueList} ({overdue.length})
          </summary>
          {overdue.map((r) => (
            <button key={r.id} className="plain" onClick={() => open(r)}>
              {title(r)} · {rubles(r.delta)}
              <small>
                {label(r.date)} · {r.included ? ru.inForecast : ru.excludedOp}
              </small>
            </button>
          ))}
        </details>
      )}
    </section>
  );
}
