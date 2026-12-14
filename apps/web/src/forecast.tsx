import { useEffect, useState } from 'react';
import { today } from './accounts';
import { finance, rubles } from './finance';
import { ru } from './ru';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import './forecast.css';
import { Spending, Warning } from './spending';

import { Calendar, type Day, type View, shift, monday } from './calendar';
function money(value: string) {
  return <strong className={BigInt(value) < 0n ? 'error' : ''}>{rubles(value)}</strong>;
}
function periods(days: Day[]) {
  const result = new Map<string, Day[]>();
  for (const day of days) {
    const key = day.date.slice(0, 7);
    if (!result.has(key)) result.set(key, []);
    result.get(key)!.push(day);
  }
  return [...result];
}
export function Forecast({
  jump,
  viewerId,
  scope,
  add,
  single,
  rows,
  month,
  setMonth,
  reload,
  open,
  title,
}: {
  viewerId: string;
  jump?: string;
  scope: Portfolio[];
  add?: (date: string) => void;
  single?: Portfolio;
  rows: Entry[];
  month: string;
  setMonth: (month: string) => void;
  reload: () => void;
  open: (r: Entry) => void;
  title: (r: Entry) => string;
}) {
  const storage = 'minty-calendar-' + viewerId;
  const [view, changeView] = useState<View>(() => {
    if (jump) return 'day';
    try {
      const saved = localStorage.getItem(storage);
      if (saved && Object.hasOwn(ru.calViews, saved)) return saved as View;
    } catch {
      return 'month';
    }
    return 'month';
  });
  const [metric, measure] = useState('free');
  const [detail, density] = useState('normal');
  const [focus, focusDay] = useState(jump ?? (today().startsWith(month) ? today() : month + '-01'));
  const selected = focus.startsWith(month) ? focus : month + '-01';
  const accounts = scope.flatMap((p) =>
    p.accounts.map((a) => ({ ...a, name: single ? a.name : p.name + ' · ' + a.name })),
  );
  const start =
    view === 'week' ? monday(selected).slice(0, 7) : view === 'year' ? month.slice(0, 4) + '-01' : month;
  function pickDay(date: string) {
    focusDay(date);
    setMonth(date.slice(0, 7));
  }
  function switchView(v: View) {
    changeView(v);
    expand(month);
    try {
      localStorage.setItem(storage, v);
    } catch {
      /* Хранилище браузера отключено. */
    }
  }
  const [months, horizon] = useState(12);
  const [days, show] = useState<Day[]>([]);
  const [expanded, expand] = useState(month);
  const [undo, setUndo] = useState<{ path: string; id: string; undo: string }>();
  const [busy, working] = useState(false);
  const [error, report] = useState('');
  const [failed, fail] = useState('');
  const id = single?.id ?? '';
  const current = today();
  useEffect(() => {
    let active = true;
    fail('');
    finance(
      '/forecast?portfolio=' +
        id +
        '&start=' +
        start +
        '-01&today=' +
        current +
        '&months=' +
        months +
        '&metric=' +
        metric,
    )
      .then((result) => {
        if (active) show(result);
      })
      .catch(() => {
        if (active) fail(ru.connectionError);
      });
    return () => {
      active = false;
    };
  }, [id, start, current, months, rows, metric]);
  async function swap(first: Entry, second: Entry) {
    working(true);
    report('');
    try {
      await finance('/' + id + '/operations/order', {
        first: first.id,
        second: second.id,
        firstPosition: first.position,
        secondPosition: second.position,
      });
      await reload();
    } catch (e) {
      report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
    } finally {
      working(false);
    }
  }
  const canOrder = single && !single.archived && single.role !== 'VIEWER';
  const eligible = (r: Entry) => !r.actual && r.paid === '0' && r.at === r.date;
  return (
    <>
      <div className="cal-controls">
        <select aria-label={ru.calView} value={view} onChange={(e) => switchView(e.target.value as View)}>
          {Object.entries(ru.calViews).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <select
          aria-label={ru.calMetric}
          value={metric}
          onChange={(e) => {
            measure(e.target.value);
            show([]);
          }}
        >
          {Object.entries(ru.calMetrics).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
          <optgroup label={ru.calAccount}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </optgroup>
        </select>
        {view !== 'list' && view !== 'year' && (
          <select aria-label={ru.calDetail} value={detail} onChange={(e) => density(e.target.value)}>
            {Object.entries(ru.calDetails).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        )}
      </div>
      {view !== 'list' && (
        <div className="cal-period">
          <button className="plain" aria-label={ru.calPrev} onClick={() => pickDay(shift(selected, view, -1))}>
            ‹
          </button>
          <input
            aria-label={ru.month}
            type="month"
            value={month}
            min="0001-01"
            max="9996-12"
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid) pickDay(e.target.value + '-01');
            }}
          />
          <button className="plain" aria-label={ru.calForward} onClick={() => pickDay(shift(selected, view, 1))}>
            ›
          </button>
          <button className="secondary" onClick={() => pickDay(today())}>
            {ru.calToday}
          </button>
        </div>
      )}
      {view === 'list' && (
        <>
          {single && !single.archived && <Spending item={single} open={open} title={title} />}
          <div className="ledger-filters">
            <div className="switcher">
              {[12, 24, 36].map((n) => (
                <button
                  key={n}
                  className="plain"
                  aria-pressed={months === n}
                  onClick={() => {
                    if (n !== months) show([]);
                    horizon(n);
                  }}
                >
                  {n} {ru.monthsShort}
                </button>
              ))}
            </div>
            <input
              aria-label={ru.month}
              type="month"
              value={month}
              min="0001-01"
              max="9996-12"
              onChange={(event) => {
                if (event.target.value && event.target.validity.valid) {
                  setMonth(event.target.value);
                  expand(event.target.value);
                }
              }}
            />
            <small>{ru.forecastBasis}</small>
          </div>
        </>
      )}
      {view !== 'list' && error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {undo && (
        <button
          className="secondary"
          disabled={busy}
          onClick={async () => {
            working(true);
            report('');
            try {
              await finance(undo.path, { id: undo.id, undo: undo.undo });
              setUndo(undefined);
              await reload();
            } catch (e) {
              report((e as Error).message);
            } finally {
              working(false);
            }
          }}
        >
          {ru.calUndo}
        </button>
      )}
      {failed ? (
        <p role="alert">{failed}</p>
      ) : !days.length || !days[0].date.startsWith(start) ? (
        <p>{ru.calculating}</p>
      ) : view !== 'list' ? (
        <Calendar
          moved={(action) => {
            report('');
            setUndo(action);
            reload();
          }}
          {...{
            view,
            metric,
            detail,
            selected,
            pickDay,
            days,
            accounts,
            rows,
            open,
            title,
            add,
            single,
            scope,
            swap,
            months,
            canOrder: !!canOrder,
          }}
          chooseMonth={(day) => {
            pickDay(day);
            switchView('month');
          }}
        />
      ) : (
        <div className="sheet projection">
          <div className="period period-labels">
            <span>{ru.period}</span>
            <span>{ru.intradayLow}</span>
            <span>{ru.closing}</span>
          </div>
          {periods(days).map(([key, list]) => {
            const lowest = list.reduce((a, b) => (BigInt(a.low) <= BigInt(b.low) ? a : b));
            const name = new Date(key + '-01T12:00:00').toLocaleDateString('ru-RU', {
              month: 'long',
              year: 'numeric',
            });
            const last = list[list.length - 1];
            return (
              <div key={key}>
                <button
                  className="plain period month-row"
                  aria-expanded={key === expanded}
                  onClick={() => expand(key === expanded ? '' : key)}
                >
                  <span>
                    {key === expanded ? '▾' : '▸'} {name}
                    {BigInt(lowest.low) < 0n && (
                      <small className="error">
                        {ru.gap} · {lowest.date.slice(8)}
                      </small>
                    )}
                    {single && BigInt(lowest.low) >= 0n && BigInt(lowest.low) < BigInt(single.minimum) && (
                      <small className="below-floor">{ru.belowMinimum}</small>
                    )}
                  </span>
                  {money(lowest.low)}
                  {money(last.close)}
                </button>
                {key === expanded && (
                  <div className="daily">
                    <div className="flows">
                      {ru.opTypes.INCOME} {rubles(String(list.reduce((s, d) => s + BigInt(d.income), 0n)))} ·{' '}
                      {ru.opTypes.EXPENSE} {rubles(String(list.reduce((s, d) => s + BigInt(d.expense), 0n)))}
                    </div>
                    {error && (
                      <p role="alert" className="error">
                        {error}
                      </p>
                    )}
                    {list.map((day) => {
                      const events = rows.filter((r) => r.included && r.at === day.date);
                      return (
                        <div key={day.date} data-day={day.date}>
                          <div className="period day-row">
                            <span>
                              {new Date(day.date + 'T12:00:00').toLocaleDateString('ru-RU', {
                                day: 'numeric',
                                month: 'short',
                                weekday: 'short',
                              })}
                            </span>
                            {money(day.low)}
                            {money(day.close)}
                          </div>
                          {events.map((r, i) => {
                            const previous = events[i - 1];
                            return (
                              <div className="movement" key={r.id + '-' + i}>
                                <button className="plain" onClick={() => open(r)}>
                                  <span>
                                    {title(r)}
                                    {r.provisional && ' · ' + ru.provisional}
                                    <small>
                                      {r.actual ? ru.performed : ru.plannedStatus} · {rubles(r.delta)}
                                    </small>
                                    {single && <Warning item={single} row={r} />}
                                  </span>
                                  {money(day.steps[i]?.balance ?? r.free)}
                                </button>
                                {canOrder &&
                                  previous &&
                                  (!r.follows || r.follows !== previous.group) &&
                                  eligible(previous) &&
                                  eligible(r) && (
                                    <button
                                      className="secondary earlier"
                                      aria-label={ru.moveEarlier + ' · ' + title(r)}
                                      disabled={busy}
                                      onClick={() => swap(previous, r)}
                                    >
                                      ↑
                                    </button>
                                  )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
