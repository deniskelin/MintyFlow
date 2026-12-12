import { useEffect, useRef, useState } from 'react';
import { today, type Account } from './accounts';
import { rubles } from './finance';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import { ru } from './ru';
import './calendar.css';

export type View = keyof typeof ru.calViews;
type Step = { id: string; actual: boolean; batch: string | null; balance: string; free: string; change: string };
export type Day = {
  date: string;
  open: string;
  close: string;
  low: string;
  freeOpen: string;
  freeLow: string;
  income: string;
  expense: string;
  inflow: string;
  outflow: string;
  steps: Step[];
  balances: Record<string, string>;
};
type Props = {
  view: View;
  metric: string;
  detail: string;
  selected: string;
  pickDay: (date: string) => void;
  chooseMonth: (date: string) => void;
  days: Day[];
  accounts: Account[];
  rows: Entry[];
  open: (r: Entry) => void;
  title: (r: Entry) => string;
  add?: (date: string) => void;
  single?: Portfolio;
  scope: Portfolio[];
  canOrder: boolean;
  swap: (a: Entry, b: Entry) => Promise<void>;
};
const iso = (d: Date) => d.toISOString().slice(0, 10);
const weekday = (s: string) => (new Date(s).getUTCDay() + 6) % 7;
const plus = (date: string, n: number) => iso(new Date(Date.parse(date) + n * 86400000));
export const monday = (s: string) => plus(s, -weekday(s));
export function shift(date: string, view: View, n: number) {
  if (view === 'week' || view === 'day') return plus(date, n * (view === 'week' ? 7 : 1));
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + n * (view === 'year' ? 12 : 1), 1);
  return iso(d);
}
const label = (s: string) =>
  new Date(s).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const compact = (s: string) =>
  new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 })
    .format(Number(s) / 100)
    .replace(' тыс.', 'к')
    .replace(' млн', 'м');
const money = (n: bigint) => rubles(String(n));
const lowDay = (days: Day[]) => days.reduce((a, b) => (BigInt(a.low) < BigInt(b.low) ? a : b));
const sum = (days: Day[], key: 'inflow' | 'outflow') => money(days.reduce((n, d) => n + BigInt(d[key]), 0n));
const keyOf = (s: Step | Entry) => s.id + ':' + s.actual + ':' + s.batch;
function Totals({ days }: { days: Day[] }) {
  const gaps = days.filter((d) => BigInt(d.freeLow) < 0n);
  const items = [
    [ru.calStart, rubles(days[0].open)],
    [ru.calIn, sum(days, 'inflow')],
    [ru.calOut, sum(days, 'outflow')],
    [ru.intradayLow, rubles(lowDay(days).low)],
    [ru.closing, rubles(days.at(-1)!.close)],
    [ru.calDeficit, String(gaps.length)],
    [ru.calNext, gaps.length ? label(gaps[0].date) : '—'],
  ];
  return (
    <details className="cal-box" open>
      <summary>{ru.calReport}</summary>
      {items.map(([k, v]) => (
        <div className="cal-line" key={k}>
          {k}
          <strong>{v}</strong>
        </div>
      ))}
    </details>
  );
}
function Chart({ days, minimum, select }: { days: Day[]; minimum: bigint; select: (d: string) => void }) {
  const [length, set] = useState(1),
    [hover, point] = useState('');
  const last = shift(days[0].date, 'month', length);
  const shown = days.filter((d) => d.date < last);
  const values = shown.flatMap((d) => [Number(d.open), Number(d.close), ...d.steps.map((s) => Number(s.balance))]);
  const lo = Math.min(Number(minimum), ...values),
    hi = Math.max(Number(minimum), ...values);
  const y = (v: string | bigint) => 132 - (120 * (Number(v) - lo)) / (hi - lo || 1);
  const width = 800 / shown.length;
  const index = shown.findIndex((d) => d.date === today());
  const current = shown.find((d) => d.date === hover) ?? shown.at(-1)!;
  return (
    <details className="cal-box cal-chart" open>
      <summary>{ru.calChart}</summary>
      <div className="cal-line">
        <span>
          {label(current.date)} · {rubles(current.close)} · {ru.intradayLow} {rubles(current.low)}
        </span>
        <select aria-label={ru.period} value={length} onChange={(e) => set(Number(e.target.value))}>
          {[1, 3, 6, 12].map((n) => (
            <option key={n} value={n}>
              {n} {ru.monthsShort}
            </option>
          ))}
        </select>
      </div>
      <svg viewBox="0 0 800 144" preserveAspectRatio="none" onPointerLeave={() => point('')}>
        <path d={'M0 ' + y(minimum) + ' H800'} stroke="currentColor" opacity=".45" strokeDasharray="4 6" />
        {index >= 0 && <path d={'M' + index * width + ' 0 V144'} stroke="currentColor" opacity=".5" />}
        {shown.map((day, i) => {
          const x = i * width,
            points = [day.open, ...day.steps.map((s) => s.balance), day.close];
          return (
            <g key={day.date} onClick={() => select(day.date)} onPointerEnter={() => point(day.date)}>
              <rect
                x={x}
                width={width}
                height="144"
                fill={BigInt(day.freeLow) < 0n ? '#ef4444' : hover === day.date ? 'currentColor' : 'transparent'}
                opacity=".18"
              />
              {points.slice(1).map((v, j) => (
                <line
                  key={j}
                  x1={x + (j * width) / (points.length - 1)}
                  x2={x + ((j + 1) * width) / (points.length - 1)}
                  y1={y(points[j])}
                  y2={y(v)}
                  stroke="var(--accent)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={(day.steps[j]?.actual ?? day.date <= today()) ? undefined : '5 3'}
                />
              ))}
              {BigInt(day.freeLow) < 0n && <circle cx={x + width / 2} cy={y(day.low)} r="3" fill="#ef4444" />}
            </g>
          );
        })}
      </svg>
      <small>
        {ru.calFact} ━ · {ru.calPlan} ┄ · ⚠ {ru.gap}
      </small>
    </details>
  );
}
export function Calendar(props: Props) {
  const { days, selected, metric, detail, view, rows, title, accounts, open, add, pickDay, chooseMonth, scope } =
    props;
  const [panel, setPanel] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const month = selected.slice(0, 7);
  const visible = days.filter((d) =>
    view === 'year'
      ? d.date.startsWith(selected.slice(0, 4))
      : view === 'week'
        ? d.date >= monday(selected) && d.date <= plus(monday(selected), 6)
        : view === 'day'
          ? d.date === selected
          : d.date.startsWith(month),
  );
  const minimum = scope.reduce((s, p) => s + BigInt(p.minimum), 0n);
  const entries = new Map(rows.map((r) => [keyOf(r), r]));
  const current = days.find((d) => d.date === selected);
  function pick(date: string) {
    pickDay(date);
    setPanel(true);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.key === 'Escape') setPanel(false);
      if (e.code === 'KeyN' && !e.repeat) add?.(selected);
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      clearTimeout(timer.current);
    };
  }, [add, selected]);
  if (!current || !visible.length) return null;
  function risk(d: Day) {
    if (BigInt(d.freeLow) < 0n) return 'gap';
    if (d.steps.some((s) => entries.get(keyOf(s))?.shortfalls.length)) return 'short';
    if (BigInt(d.freeLow) < minimum) return 'floor';
    if (d.date < today() && d.steps.every((s) => s.actual)) return 'past';
    return 'ok';
  }
  const messages = { gap: ru.gap, short: ru.calShort, floor: ru.belowMinimum, past: '', ok: '' };
  const name = (s: Step) => {
    const r = entries.get(keyOf(s));
    return r ? title(r) : ru.operation;
  };
  const accountName = (s: Step) =>
    accounts.find((a) => a.id === entries.get(keyOf(s))?.accountId)?.name ?? ru.noAccount;
  const stop = () => clearTimeout(timer.current);
  const panelOpen = panel || view === 'day';
  const gap = visible.find((d) => risk(d) === 'gap');
  const detailPanel = (
    <section className={'cal-box cal-panel' + (panelOpen ? ' expanded' : '')} aria-label={label(selected)}>
      <div className="cal-line">
        <h2>{label(selected)}</h2>
        {view !== 'day' && (
          <button className="plain dismiss" aria-label={ru.close} onClick={() => setPanel(false)}>
            ×
          </button>
        )}
      </div>
      <div className="cal-line">
        {ru.calStart}
        <strong>{rubles(current.open)}</strong>
      </div>
      {current.steps.map((s, i) => {
        const row = entries.get(keyOf(s)),
          prev = entries.get(keyOf(current.steps[i - 1] ?? s));
        if (!row) return null;
        return (
          <div key={i} className="cal-event">
            <button className="plain" onClick={() => open(row)}>
              <span>
                {name(s)}
                <small>
                  {accountName(s)} · {s.actual ? ru.performed : ru.plannedStatus}
                </small>
              </span>
              <strong>{rubles(row.delta)}</strong>
              <small>
                {ru.closing} · {rubles(s.balance)}
              </small>
            </button>
            {props.canOrder &&
              i > 0 &&
              prev &&
              !prev.actual &&
              !row.actual &&
              row.paid === '0' &&
              prev.paid === '0' &&
              (!row.follows || row.follows !== prev.group) && (
                <button className="secondary" aria-label={ru.moveEarlier} onClick={() => props.swap(prev, row)}>
                  ↑
                </button>
              )}
          </div>
        );
      })}
      {!current.steps.length && <p>{ru.calNone}</p>}
      <div className="cal-line">
        {ru.calIn}
        <strong>{rubles(current.inflow)}</strong>
      </div>
      <div className="cal-line">
        {ru.calOut}
        <strong>{rubles(current.outflow)}</strong>
      </div>
      <div className="cal-line">
        {ru.intradayLow}
        <strong>{rubles(current.low)}</strong>
      </div>
      <div className="cal-line">
        {ru.closing}
        <strong>{rubles(current.close)}</strong>
      </div>
      {messages[risk(current)] && (
        <p className="cal-risk">
          ⚠ {messages[risk(current)]} · {rubles(current.freeLow)}
        </p>
      )}
      <details>
        <summary>{ru.calBalances}</summary>
        {accounts
          .filter((a) => a.id in current.balances)
          .map((a) => (
            <div key={a.id} className="cal-line">
              {a.name}
              <strong>{rubles(current.balances[a.id])}</strong>
            </div>
          ))}
      </details>
      {add && (
        <button onClick={() => add(selected)} aria-label={ru.calAdd}>
          ＋ {ru.calAdd}
        </button>
      )}
    </section>
  );
  return (
    <div className={'calendar view-' + view}>
      <div className="cal-body">
        {view === 'year' ? (
          <div className="cal-year">
            {Array.from({ length: 12 }, (_, i) => {
              const period = visible.filter((d) => Number(d.date.slice(5, 7)) === i + 1);
              return (
                <button className="plain" key={i} onClick={() => chooseMonth(period[0].date)}>
                  {new Date(period[0].date).toLocaleDateString('ru-RU', { month: 'long', timeZone: 'UTC' })}
                  <strong>{rubles(period.at(-1)!.close)}</strong>
                  <small>
                    {ru.intradayLow} · {rubles(lowDay(period).low)}
                  </small>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="cal-grid">
            {view !== 'day' && ru.weekdayNames.map((n) => <small key={n}>{n}</small>)}
            {visible.map((d, i) => {
              const status = risk(d),
                warning = messages[status];
              return (
                <div
                  key={d.date}
                  data-date={d.date}
                  data-risk={status}
                  aria-current={d.date === today() ? 'date' : undefined}
                  className={'cal-cell' + (d.date === selected ? ' selected' : '')}
                  style={{ gridColumnStart: !i && view === 'month' ? weekday(d.date) + 1 : undefined }}
                  onContextMenu={(e) => {
                    if (add) {
                      e.preventDefault();
                      add(d.date);
                    }
                  }}
                  onDoubleClick={() => add?.(d.date)}
                  onPointerDown={(e) => {
                    if (e.pointerType === 'touch' && add) timer.current = window.setTimeout(() => add(d.date), 550);
                  }}
                  onPointerUp={stop}
                  onPointerCancel={stop}
                  onPointerMove={stop}
                >
                  <button
                    className="plain cal-pick"
                    aria-label={
                      label(d.date) +
                      ' · ' +
                      rubles(d.close) +
                      ' · ' +
                      ru.intradayLow +
                      ' ' +
                      rubles(d.low) +
                      ' ' +
                      warning
                    }
                    onClick={() => pick(d.date)}
                  >
                    <span className="cal-number">
                      <b>{Number(d.date.slice(-2))}</b>
                      {warning && <span title={warning}>⚠</span>}
                    </span>
                    <span className="cal-changes">
                      {detail === 'compact' ? (
                        <>
                          +{rubles(d.inflow)}
                          <br />−{rubles(d.outflow)}
                        </>
                      ) : (
                        d.steps.slice(0, 2).map((s, j) => (
                          <span key={j}>
                            {name(s)} · {rubles(s.change)}
                            {detail === 'full' && (
                              <small>
                                {accountName(s)} · {s.actual ? ru.performed : ru.plannedStatus} ·{' '}
                                {rubles(s.balance)}
                              </small>
                            )}
                          </span>
                        ))
                      )}
                      {d.steps.length > 2 && detail !== 'compact' && (
                        <span>
                          {ru.calMore} {d.steps.length - 2}
                        </span>
                      )}
                    </span>
                    <span
                      className="cal-move"
                      data-direction={
                        BigInt(d.close) > BigInt(d.open) ? 'up' : BigInt(d.close) < BigInt(d.open) ? 'down' : ''
                      }
                    >
                      {d.close !== d.open && money(BigInt(d.close) - BigInt(d.open))}
                    </span>
                    {d.low !== d.close && (
                      <span className="cal-low" title={ru.intradayLow + ' ' + rubles(d.low)}>
                        ↓ {compact(d.low)}
                      </span>
                    )}
                    <strong title={rubles(d.close)}>{compact(d.close)}</strong>
                  </button>
                  {add && (
                    <button
                      className="cal-plus secondary"
                      aria-label={ru.calAdd + ' · ' + label(d.date)}
                      onClick={() => add(d.date)}
                    >
                      +
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {gap && (
          <button className="cal-risk plain" onClick={() => pick(gap.date)}>
            ⚠ {label(gap.date)} · {ru.gap} · {rubles(gap.freeLow)} ›
          </button>
        )}
        <Chart
          days={days.filter((d) => d.date >= month + '-01')}
          minimum={metric === 'free' ? minimum : 0n}
          select={pick}
        />
      </div>
      <aside className="cal-side">
        {panelOpen && view !== 'day' && (
          <button className="cal-scrim" aria-label={ru.close} onClick={() => setPanel(false)} />
        )}
        {detailPanel}
        <Totals days={visible} />
      </aside>
    </div>
  );
}
