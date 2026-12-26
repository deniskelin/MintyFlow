import { useEffect, useState } from 'react';
import { today } from './account-shared';
import { rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { calendarRu } from './calendar-ru';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import './spending.css';
import { SpendingHorizonPicker, type SpendingMode } from './date-picker';
import { PurchaseCheckPanel, type PurchaseDraft } from './purchase-check';
import type { Seed } from './operation-tools';
import type { PortfolioSpendingResult } from './contracts';

type Result = PortfolioSpendingResult;
const label = (date: string) => date.split('-').reverse().join('.');
function monthEnd(day: string, months: number) {
  const result = new Date(day);
  result.setUTCMonth(result.getUTCMonth() + months, 0);
  return result.toISOString().slice(0, 10);
}

export type WarningKind = 'gap' | 'short' | 'floor';

export function warningKind(row: Entry, item: Portfolio): WarningKind | null {
  if (!row.included) return null;
  if (BigInt(row.free) < 0n) return 'gap';
  if (row.shortfalls.length) return 'short';
  if (BigInt(row.free) < BigInt(item.minimum)) return 'floor';
  return null;
}

export function Warning({ row, item }: { row: Entry; item: Portfolio }) {
  const kind = warningKind(row, item);
  if (!kind) return null;
  if (kind === 'gap')
    return (
      <small className="error">
        {ru.gap} · {rubles(String(-BigInt(row.free)))}
      </small>
    );
  if (kind === 'short')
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
  return <small className="below-floor">{ru.belowMinimum}</small>;
}

export function Spending({
  item,
  open,
  title,
  canAdd = false,
  onAddPurchase,
}: {
  item: Portfolio;
  open: (entry: Entry) => void;
  title: (entry: Entry) => string;
  canAdd?: boolean | undefined;
  onAddPurchase?: ((date: string, seed: Seed, purchase: PurchaseDraft) => void) | undefined;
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
    portfolioClient
      .portfolioSpending(item.id, day, through, before)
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
        <SpendingHorizonPicker
          mode={mode satisfies SpendingMode}
          custom={custom}
          payId={pay?.id ?? ''}
          options={options.map((r) => ({
            id: r.id,
            date: r.date,
            label: `${label(r.date)} · ${title(r)} · ${rubles(r.outstanding)}`,
          }))}
          day={day}
          ariaLabel={ru.horizon}
          onChange={(next) => {
            reset();
            choose(next.mode);
            pick(next.custom);
            select(next.payId);
          }}
        />
      </div>
      {failed ? (
        <p role="alert">{ru.connectionError}</p>
      ) : !valid ? (
        <p>{mode === 'SALARY' ? (options.length ? ru.nextIncome : ru.noSalary) : calendarRu.pickHorizon}</p>
      ) : !result ? (
        <p>{ru.calculating}</p>
      ) : (
        <>
          <div className="room-values">
            <div>
              <small>{calendarRu.spendOwn}</small>
              <strong>{rubles(result.own)}</strong>
            </div>
            {result.withCredit !== null && (
              <div>
                <small>{calendarRu.spendCredit}</small>
                <strong>{rubles(result.withCredit)}</strong>
              </div>
            )}
          </div>
          <small>
            {label(day)} – {label(through ?? '')} · {ru.minimum} {rubles(result.minimum)}
          </small>
          <small
            className={
              BigInt(result.low) < 0n ? 'error' : BigInt(result.low) < BigInt(result.minimum) ? 'below-floor' : ''
            }
          >
            {ru.intradayLow} {rubles(result.low)} · {label(result.lowDate)}
          </small>
          {result.withCredit !== null && <small>{calendarRu.alternative}</small>}
        </>
      )}
      <PurchaseCheckPanel
        item={item}
        day={day}
        max={max}
        defaultThrough={valid && through ? through : end}
        before={before ?? null}
        title={title}
        canWrite={canAdd}
        onAddPurchase={onAddPurchase}
      />
      {overdue.length > 0 && (
        <details>
          <summary>
            {calendarRu.overdueList} ({overdue.length})
          </summary>
          {overdue.map((r) => (
            <button key={r.id} className="plain" onClick={() => open(r)}>
              {title(r)} · {rubles(r.delta)}
              <small>
                {label(r.date)} · {r.included ? calendarRu.inForecast : ru.excludedOp}
              </small>
            </button>
          ))}
        </details>
      )}
    </section>
  );
}
