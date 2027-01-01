import { LoanOverdue } from './loan-overdue';
import { useDestination } from './navigation-context';
import { useEffect, useState } from 'react';
import { accountLabel, today } from './account-shared';
import { rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { dashboardRu } from './dashboard-ru';
import { ru } from './ru';
import { calendarRu } from './calendar-ru';
import { payerName } from './payers';
import { Snapshots } from './snapshots';
import { MonthClose } from './month-close';
import { Scenarios } from './scenarios';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import { rateAt } from '@mintyflow/core';
import { currencyRu, displayRate } from './currency-ru';
import './forecast.css';
import { Icon } from './ui';
import { Spending, Warning, warningKind } from './spending';
import type { PurchaseDraft } from './purchase-check';
import type { Seed } from './operation-tools';
import { GapRepairAction } from './gap-repair';

import {
  Calendar,
  CalendarStatus,
  type Day,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from './calendar';
import { PeriodPicker } from './date-picker';
import { MAX_MONTHS, monthEnd, monthSpan, monthStart, singleMonth, type PeriodRange } from './period';
import { shift, monday, type View } from './calendar-utils';
import type { MoveUndo } from './calendar';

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
function clampDate(date: string, period: PeriodRange) {
  return date < period.from ? period.from : date > period.to ? period.to : date;
}
function initialFocus(jump: string | undefined, period: PeriodRange | null, fallbackMonth: string) {
  const current = today();
  if (period) {
    if (jump && jump >= period.from && jump <= period.to) return jump;
    if (current >= period.from && current <= period.to) return current;
    return current < period.from ? period.from : period.to;
  }
  if (jump) return jump;
  return current.startsWith(fallbackMonth) ? current : fallbackMonth + '-01';
}

export function Forecast({
  jump,
  viewerId,
  scope,
  add,
  single,
  rows,
  date,
  period,
  applyPeriod,
  resetPeriod,
  reload,
  open,
  title,
  addPurchase,
}: {
  viewerId: string;
  jump?: string | undefined;
  scope: Portfolio[];
  add?: ((date: string) => void) | undefined;
  addPurchase?: ((date: string, seed: Seed, purchase: PurchaseDraft) => void) | undefined;
  single?: Portfolio | undefined;
  rows: Entry[];
  date: string;
  period: PeriodRange | null;
  applyPeriod: (period: PeriodRange) => void;
  resetPeriod: () => void;
  reload: () => void;
  open: (r: Entry) => void;
  title: (r: Entry) => string;
}) {
  const storage = 'minty-calendar-' + viewerId;
  const [view, changeView] = useState<View>(() => {
    if (jump) return 'day';
    try {
      const saved = localStorage.getItem(storage);
      if (saved && Object.hasOwn(calendarRu.calViews, saved)) return saved as View;
    } catch {
      return 'month';
    }
    return 'month';
  });
  useDestination('calendar', () => changeView('month'));
  const [metric, measure] = useState('free');
  const [detail, density] = useState('normal');
  const [fallbackMonth, setFallbackMonth] = useState((jump ?? date).slice(0, 7));
  const [focus, focusDay] = useState(() => initialFocus(jump, period, (jump ?? date).slice(0, 7)));
  const [days, show] = useState<Day[]>([]);
  const [expanded, expand] = useState((jump ?? date).slice(0, 7));
  const [undo, setUndo] = useState<MoveUndo>();
  const [busy, working] = useState(false);
  const [error, report] = useState('');
  const [failed, fail] = useState('');
  const id = (scope.length === 1 ? scope[0]?.id : single?.id) ?? '';
  const scopeKey = scope.map((portfolio) => portfolio.id).join(',');
  const current = today();
  const accounts = scope.flatMap((p) =>
    p.accounts.map((a) => ({
      ...a,
      name: single ? accountLabel(a) : p.name + ' · ' + accountLabel(a),
    })),
  );
  const quotes = accounts.flatMap((a) => {
    if (!a.fx || (a.archivedOn && a.archivedOn <= current)) return [];
    const rate = rateAt(a.fx.rates, a.currency, current);
    return rate ? [a.name + ' · ' + a.currency + ' × ' + displayRate(rate.micros) + ' ₽ · ' + rate.date] : [];
  });
  const selected = focus;
  const activePeriod: PeriodRange =
    period ?? (view === 'list' ? monthsRangeFor(fallbackMonth) : singleMonth(fallbackMonth + '-01'));

  function pickDay(nextDate: string) {
    if (period) {
      focusDay(clampDate(nextDate, period));
    } else {
      focusDay(nextDate);
      setFallbackMonth(nextDate.slice(0, 7));
    }
  }
  function switchView(v: View) {
    changeView(v);
    try {
      localStorage.setItem(storage, v);
    } catch {
      /* Хранилище браузера отключено. */
    }
  }

  useEffect(() => {
    if (!period) return;
    setFallbackMonth(period.from.slice(0, 7));
    focusDay((previous) => {
      const now = today();
      if (previous >= period.from && previous <= period.to) return previous;
      return now >= period.from && now <= period.to ? now : now < period.from ? period.from : period.to;
    });
    expand(period.from.slice(0, 7));
  }, [period?.from, period?.to, period?.mode]);

  const fetchStartMonth =
    view === 'week'
      ? monday(period ? period.from : focus).slice(0, 7)
      : view === 'year' && !period
        ? focus.slice(0, 4) + '-01'
        : period
          ? period.from.slice(0, 7)
          : activePeriod.from.slice(0, 7);
  useEffect(() => {
    let active = true;
    fail('');
    if (!scope.length) {
      show([]);
      return () => {
        active = false;
      };
    }
    const input = {
      start: fetchStartMonth + '-01',
      today: current,
      months: MAX_MONTHS,
      metric,
    };
    const load =
      scope.length === 1
        ? portfolioClient.forecast({ ...input, portfolio: scope[0]!.id })
        : portfolioClient.forecast({ ...input, portfolios: scope.map((portfolio) => portfolio.id) });
    load
      .then((result) => {
        if (active) show(result);
      })
      .catch(() => {
        if (active) fail(ru.connectionError);
      });
    return () => {
      active = false;
    };
  }, [scopeKey, fetchStartMonth, current, rows, metric]);

  async function swap(first: Entry, second: Entry) {
    working(true);
    report('');
    try {
      await portfolioClient.orderOperations(id, {
        first: first.id,
        second: second.id,
        firstPosition: first.position,
        secondPosition: second.position,
      });
      reload();
    } catch (e) {
      report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
    } finally {
      working(false);
    }
  }
  const canOrder = single && !single.archived && single.role !== 'VIEWER';
  const eligible = (r: Entry) => !r.actual && r.paid === '0' && r.at === r.date;
  const startReady = days.length > 0 && days[0]!.date.slice(0, 7) === fetchStartMonth;

  function navTarget(direction: -1 | 1) {
    const raw = shift(selected, view, direction);
    if (!period) return raw;
    if (view === 'month') {
      const key = raw.slice(0, 7);
      if (key < period.from.slice(0, 7) || key > period.to.slice(0, 7)) return undefined;
      return clampDate(raw, period);
    }
    if (view === 'year') {
      const year = raw.slice(0, 4);
      if (year < period.from.slice(0, 4) || year > period.to.slice(0, 4)) return undefined;
      return clampDate(raw, period);
    }
    return raw < period.from || raw > period.to ? undefined : raw;
  }
  const todayAllowed = !period || (current >= period.from && current <= period.to);
  function clearPeriod() {
    resetPeriod();
    setFallbackMonth(date.slice(0, 7));
    const month = date.slice(0, 7);
    focusDay(current.startsWith(month) ? current : date);
    expand(month);
  }
  if (!scope.length)
    return (
      <section className="sheet empty-selection">
        <p role="status">{dashboardRu.noSelection}</p>
      </section>
    );

  return (
    <>
      <div className="cal-controls">
        <div className="cal-selects">
          <select aria-label={calendarRu.calView} value={view} onChange={(e) => switchView(e.target.value as View)}>
            {Object.entries(calendarRu.calViews).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label={calendarRu.calMetric}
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
            <optgroup label={calendarRu.calAccount}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          </select>
          {view === 'day' && (
            <select
              className="cal-detail"
              aria-label={calendarRu.calDetail}
              value={detail}
              onChange={(e) => density(e.target.value)}
            >
              {Object.entries(calendarRu.calDetails).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          )}
        </div>
        {single && (
          <div className="cal-control-actions">
            <Snapshots item={single} />
            <MonthClose item={single} openEntry={open} add={add} reload={reload} />
            <Scenarios
              item={single}
              onOpenDay={(day) => {
                pickDay(day);
                switchView('day');
              }}
            />
          </div>
        )}
      </div>
      {view === 'list' && single && !single.archived && (
        <Spending
          item={single}
          open={open}
          title={title}
          canAdd={single.role !== 'VIEWER'}
          onAddPurchase={addPurchase}
        />
      )}
      <div className="cal-period">
        {view !== 'list' && (
          <>
            <button
              type="button"
              className="plain cal-nav-btn"
              aria-label={calendarRu.calPrev}
              title={calendarRu.calPrev}
              disabled={!navTarget(-1)}
              onClick={() => {
                const target = navTarget(-1);
                if (target) pickDay(target);
              }}
            >
              <ChevronLeftIcon />
            </button>
            <button
              type="button"
              className="plain cal-nav-btn"
              aria-label={calendarRu.calForward}
              title={calendarRu.calForward}
              disabled={!navTarget(1)}
              onClick={() => {
                const target = navTarget(1);
                if (target) pickDay(target);
              }}
            >
              <ChevronRightIcon />
            </button>
          </>
        )}
        <PeriodPicker
          value={activePeriod}
          onApply={(next) => {
            applyPeriod(next);
            const target =
              current >= next.from && current <= next.to ? current : current < next.from ? next.from : next.to;
            focusDay(target);
            expand(target.slice(0, 7));
          }}
          onReset={clearPeriod}
          canReset={period !== null}
          showReset={false}
          ariaLabel={ru.period}
          maxMonths={MAX_MONTHS}
        />
        {period !== null && (
          <button
            type="button"
            className="secondary cal-period-reset period-clear"
            aria-label={ru.pickerReset}
            title={ru.pickerReset}
            onClick={clearPeriod}
          >
            <Icon name="close" size={16} />
            <span>{calendarRu.calReset}</span>
          </button>
        )}
        {view !== 'list' && (
          <button
            type="button"
            className="secondary cal-today"
            disabled={!todayAllowed}
            title={!todayAllowed ? 'Сегодня вне выбранного периода' : undefined}
            onClick={() => pickDay(current)}
          >
            {calendarRu.calToday}
          </button>
        )}
      </div>
      {quotes.length > 0 && (
        <p className="forecast-basis">
          {currencyRu.assumption} {quotes.join(' · ')}
        </p>
      )}
      {view === 'list' && <small className="forecast-basis">{calendarRu.forecastBasis}</small>}
      {scope.map((item) => (
        <LoanOverdue key={item.id} item={item} open={open} />
      ))}
      {view !== 'list' && error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {undo && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={async () => {
            working(true);
            report('');
            try {
              await portfolioClient.undoMove(undo.portfolioId, undo.id, undo.undo);
              setUndo(undefined);
              reload();
            } catch (e) {
              report((e as Error).message);
            } finally {
              working(false);
            }
          }}
        >
          {calendarRu.calUndo}
        </button>
      )}
      {failed ? (
        <p role="alert">{failed}</p>
      ) : !startReady ? (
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
            months: period ? monthSpan(period.from, period.to) : 12,
            canOrder: !!canOrder,
            period,
            reload,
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
            <span>{calendarRu.closing}</span>
          </div>
          {periods(days.filter((day) => day.date >= activePeriod.from && day.date <= activePeriod.to)).map(
            ([key, list]) => {
              const lowest = list.reduce((a, b) => (BigInt(a.low) <= BigInt(b.low) ? a : b));
              const name = new Date(key + '-01T12:00:00').toLocaleDateString('ru-RU', {
                month: 'long',
                year: 'numeric',
              });
              const last = list[list.length - 1]!;
              return (
                <div key={key}>
                  <button
                    type="button"
                    className="plain period month-row"
                    aria-expanded={key === expanded}
                    onClick={() => expand(key === expanded ? '' : key)}
                  >
                    <span>
                      <span className="month-caret" aria-hidden="true">
                        {key === expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
                      </span>
                      {name}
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
                                <div
                                  className="movement"
                                  key={r.id + '-' + i}
                                  data-state={r.actual ? 'actual' : 'planned'}
                                >
                                  <button type="button" className="plain" onClick={() => open(r)}>
                                    <span>
                                      {title(r)}
                                      {r.provisional && ' · ' + ru.provisional}
                                      <small>
                                        <CalendarStatus actual={r.actual} /> · {rubles(r.delta)}
                                        {!r.actual &&
                                        payerName(
                                          scope.find((portfolio) => portfolio.id === r.portfolioId),
                                          r.payerId,
                                        )
                                          ? ` · ${calendarRu.calPayer}: ${payerName(
                                              scope.find((portfolio) => portfolio.id === r.portfolioId),
                                              r.payerId,
                                            )}`
                                          : ''}
                                      </small>
                                      {single && <Warning item={single} row={r} />}
                                    </span>
                                    {money(day.steps[i]?.balance ?? r.free)}
                                  </button>
                                  {single && warningKind(r, single) && (
                                    <GapRepairAction
                                      item={single}
                                      operationId={r.id}
                                      through={days.at(-1)?.date}
                                      reload={reload}
                                      className="gap-repair-row"
                                    />
                                  )}
                                  {canOrder &&
                                    previous &&
                                    (!r.follows || r.follows !== previous.group) &&
                                    eligible(previous) &&
                                    eligible(r) && (
                                      <button
                                        type="button"
                                        className="secondary cal-icon-button earlier"
                                        aria-label={ru.moveEarlier + ' · ' + title(r)}
                                        title={ru.moveEarlier}
                                        disabled={busy}
                                        onClick={() => swap(previous, r)}
                                      >
                                        <ArrowUpIcon />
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
            },
          )}
        </div>
      )}
    </>
  );
}

function monthsRangeFor(month: string): PeriodRange {
  const start = monthStart(month + '-01');
  return { mode: 'months', from: start, to: monthEnd(addMonthsLocal(start, 11)) };
}
function addMonthsLocal(date: string, count: number) {
  const [year = 0, month = 0] = date.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + count, 1)).toISOString().slice(0, 10);
}
