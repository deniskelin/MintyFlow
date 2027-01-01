import { useEffect, useState } from 'react';
import { accountLabel, today } from './account-shared';
import { kopecks, rubles, Dialog } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { workspaceScope } from './workspace-scope';
import { insights, InsightDetails } from './insights';
import { formatDay, type Jump } from './dashboard';
import { dashboardRu } from './dashboard-ru';
import type { Data } from './workspace';
import { ru } from './ru';
import { analyticsRu } from './analytics-ru';
import './analytics.css';
import { PeriodPicker } from './date-picker';
import { MAX_MONTHS, singleMonth, type PeriodRange } from './period';
import { Icon } from './ui';
import type { AnalyticsReport, AnalyticsPoint, AnalyticsAsset, AnalyticsLine } from './contracts';
type Metric = 'net' | 'debt' | 'savings' | 'free';
type Point = AnalyticsPoint;
type Asset = AnalyticsAsset;
type Line = AnalyticsLine;
type Report = AnalyticsReport;
type Drill = (name: string, lines: Line[]) => void;
const metrics: Metric[] = ['net', 'savings', 'debt'];
const trendSeries: Record<Metric, { tone: number; dash?: string }> = {
  free: { tone: 1 },
  net: { tone: 2 },
  savings: { tone: 3, dash: '8 5' },
  debt: { tone: 4, dash: '2 5' },
};
const showNumber = (metric: Metric) => (metric === 'free' ? 1 : metrics.indexOf(metric) + 1);
const decimal = (v: string | null, unit = '%') =>
  v === null ? '—' : (Number(v) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + unit;
const money = (n: bigint) => rubles(String(n));
const spending = (r: Line) => ['EXPENSE', 'INTEREST', 'FEE', 'REFUND'].includes(r.kind);
const sign = (r: Line) => (r.kind === 'REFUND' ? -1n : 1n);
function title(r: Line) {
  if (r.kind === 'FEE' || r.kind === 'INTEREST') return ru.legs[r.kind];
  if (r.transfer) return ru.transferTypes[r.transfer];
  if (r.kind === 'REFUND') return ru.refund + (r.name ? ' · ' + r.name : '');
  return r.name || ru.opTypes[r.kind as keyof typeof ru.opTypes] || ru.adjustment;
}
function Lines({ rows, data }: { rows: Line[]; data: Data }) {
  const accounts = data.portfolios.flatMap((p) => p.accounts);
  const account = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? ru.noAccount;
  return (
    <>
      {!rows.length && <p>{analyticsRu.reportNone}</p>}
      {rows.map((r) => (
        <details key={r.id} className="comparison">
          <summary>
            <Icon name="chevronDown" size={18} />
            <span className="comparison-title">
              {title(r)} · {rubles(r.fact)}{' '}
              {r.cancelled
                ? ' · ' + ru.cancelledAmount
                : r.overdue
                  ? ' · ' + ru.overdueOp
                  : !r.initial
                    ? ' · ' + analyticsRu.nonPlan
                    : ''}
            </span>
          </summary>
          {(Object.keys(analyticsRu.compare) as (keyof typeof analyticsRu.compare)[]).map((k) => (
            <div key={k} className="cal-line">
              {analyticsRu.compare[k]}
              <strong>{k === 'percent' ? decimal(r.percent) : rubles(r[k])}</strong>
            </div>
          ))}
          {r.initial && (
            <p>
              {analyticsRu.reportInitial} · {formatDay(r.initial.date)} · {rubles(r.initial.amount)}
            </p>
          )}
          {r.remaining !== '0' && (
            <p>
              {analyticsRu.reportCurrent} · {formatDay(r.due)} · {account(r.accountId)}
            </p>
          )}
          {r.payments.map((p, i) => (
            <div key={i}>
              <p>
                {formatDay(p.date)} · {account(p.accountId)} · {rubles(p.amount)}
              </p>
              {r.initial && (
                <small>
                  {analyticsRu.reportDays} · {(Date.parse(p.date) - Date.parse(r.initial.date)) / 86400000}
                </small>
              )}
            </div>
          ))}
        </details>
      ))}
    </>
  );
}
type Bucket = { name: string; value: bigint; lines: Line[] };
function Ring({ label, items, drill }: { label: string; items: Bucket[]; drill: Drill }) {
  const total = items.reduce((s, x) => s + (x.value > 0n ? x.value : 0n), 0n);
  let cursor = 0;
  const segments = items.map((item, index) => {
    let share = 0;
    const offset = cursor;
    if (item.value > 0n && total > 0n) {
      share = (Number(item.value) / Number(total)) * 100;
      cursor += share;
    }
    return { item, index, share, offset };
  });
  const visible = segments.filter((segment) => segment.share > 0);
  return (
    <section className="sheet ring-section">
      <h2>{label}</h2>
      {total > 0n && (
        <svg className="ring" viewBox="0 0 120 120" role="img" aria-label={label}>
          {visible.map(({ item, index, share, offset }) => (
            <circle
              key={index}
              className={`ring-segment chart-${(index % 6) + 1}`}
              pathLength="100"
              cx="60"
              cy="60"
              r="48"
              transform="rotate(-90 60 60)"
              fill="none"
              strokeWidth="18"
              strokeDasharray={share + ' ' + (100 - share)}
              strokeDashoffset={-offset}
              onClick={() => drill(item.name, item.lines)}
            >
              <title>{`${index + 1}. ${item.name} · ${money(item.value)}`}</title>
            </circle>
          ))}
          {visible.map(({ index, share, offset }) => {
            const angle = ((offset + share / 2) / 100) * Math.PI * 2 - Math.PI / 2;
            const x = (60 + 48 * Math.cos(angle)).toFixed(2);
            const y = (60 + 48 * Math.sin(angle)).toFixed(2);
            return (
              <g key={index} transform={`translate(${x} ${y})`} aria-hidden="true">
                <circle r="6.5" className="ring-label-bg" />
                <text className="ring-label" textAnchor="middle" dominantBaseline="central">
                  {index + 1}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {!items.length && <p>{analyticsRu.reportNone}</p>}
      <div className="ring-legend">
        {items.map((item, i) => (
          <button key={i} className="plain account-row series-row" onClick={() => drill(item.name, item.lines)}>
            <span className="series-name">
              <span className={`series-marker chart-${(i % 6) + 1}`}>{i + 1}</span>
              <span className="series-text">{item.name}</span>
            </span>
            <strong>{money(item.value)}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}
function Trend({ points, forecast, go }: { points: Point[]; forecast: boolean; go: (j: Jump) => void }) {
  const [chosen, set] = useState<Metric[]>(metrics),
    [focus, choose] = useState('');
  const visible: Metric[] = forecast ? ['free'] : chosen;
  const day = points.find((d) => d.date === focus) ?? points.at(-1);
  if (!points.length || !day) {
    return (
      <section className="sheet">
        <h2>{forecast ? ru.reports.forecast : analyticsRu.reportFact}</h2>
        <p>{analyticsRu.reportNone}</p>
      </section>
    );
  }
  const all = points.flatMap((d) => visible.map((k) => Number(d[k])));
  const min = Math.min(...all),
    max = Math.max(...all);
  const x = (i: number) => (points.length === 1 ? 300 : (i * 600) / (points.length - 1));
  return (
    <section className="sheet">
      <h2>{forecast ? ru.reports.forecast : analyticsRu.reportFact}</h2>
      <div className="trend-keys" role="group" aria-label={analyticsRu.reportSeries}>
        {(forecast ? visible : metrics).map((k) => (
          <button
            key={k}
            type="button"
            className={`plain trend-key chart-${trendSeries[k].tone}`}
            aria-pressed={visible.includes(k)}
            onClick={() => {
              if (!forecast)
                set(
                  visible.includes(k)
                    ? visible.length === 1
                      ? visible
                      : visible.filter((m) => m !== k)
                    : [...visible, k],
                );
            }}
          >
            <span className="series-marker" aria-hidden="true">
              {showNumber(k)}
            </span>
            <svg
              className="series-swatch"
              width="28"
              height="10"
              viewBox="0 0 28 10"
              aria-hidden="true"
              focusable="false"
            >
              <line x1="1" y1="5" x2="27" y2="5" strokeDasharray={trendSeries[k].dash} strokeLinecap="round" />
            </svg>
            <span>{ru.calMetrics[k]}</span>
          </button>
        ))}
      </div>
      <svg className="trend" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {visible.map((k) => (
          <polyline
            key={k}
            className={`chart-${trendSeries[k].tone}`}
            points={points
              .map((d, i) => x(i) + ',' + (165 - (150 * (Number(d[k]) - min)) / (max - min || 1)))
              .join(' ')}
            strokeDasharray={trendSeries[k].dash}
            strokeWidth="2.5"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {points.map((d, i) => (
          <rect
            key={d.date}
            x={(i * 600) / points.length}
            width={600 / points.length}
            height="180"
            fill={day === d ? 'currentColor' : 'transparent'}
            opacity=".13"
            onPointerEnter={() => choose(d.date)}
            onClick={() => choose(d.date)}
          />
        ))}
      </svg>
      <input
        aria-label={ru.onDate}
        aria-valuetext={formatDay(day.date)}
        type="range"
        min={0}
        max={points.length - 1}
        value={points.indexOf(day)}
        onChange={(e) => choose(points[+e.target.value]!.date)}
      />
      <button
        className="plain trend-day"
        onClick={() => go({ date: day.date })}
        aria-label={`${analyticsRu.reportOpenDay}: ${formatDay(day.date)}`}
      >
        <span>{formatDay(day.date)}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
          <path
            d="m9 6 6 6-6 6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {visible.map((k) => (
        <div key={k} className="cal-line trend-values">
          <span className="series-name">
            <span className={`series-marker chart-${trendSeries[k].tone}`} aria-hidden="true">
              {showNumber(k)}
            </span>
            {ru.calMetrics[k]}
          </span>
          <strong>{rubles(day[k])}</strong>
        </div>
      ))}
    </section>
  );
}
function Categories({ lines, data, drill }: { lines: Line[]; data: Data; drill: Drill }) {
  const categories = data.portfolios.flatMap((p) => p.categories);
  function groups(tags: boolean) {
    const map = new Map<string, Bucket>();
    for (const r of lines.filter(spending)) {
      const parts = tags
        ? r.tags.map((name) => ({ name, amount: r.fact }))
        : r.categories.map((c) => ({
            name: categories.find((v) => v.id === c.categoryId)?.name ?? ru.noCategory,
            amount: c.amount,
          }));
      for (const { name, amount } of parts) {
        if (!BigInt(amount)) continue;
        const row = map.get(name) ?? { name, value: 0n, lines: [] as Line[] };
        row.value += BigInt(amount) * sign(r);
        row.lines.push(r);
        map.set(name, row);
      }
    }
    return [...map.values()].sort((a, b) => Number(b.value - a.value));
  }
  return (
    <>
      <small>{analyticsRu.reportNetHint}</small>
      <div className="report-grid">
        <Ring label={analyticsRu.reportCats} items={groups(false)} drill={drill} />
        <Ring label={analyticsRu.reportTags} items={groups(true)} drill={drill} />
      </div>
    </>
  );
}
function monthTitle(key: string) {
  const value = new Date(key + '-01T12:00:00Z')
    .toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .replace(/\s*г\.$/, '');
  return value.charAt(0).toUpperCase() + value.slice(1);
}
function Bars({ report, plan, drill }: { report: Report; plan: boolean; drill: Drill }) {
  const periods = plan
    ? [...Object.keys(ru.opTypes)]
    : [...new Set(report.timeline.map((d) => d.date.slice(0, 7)))];
  const items = periods.map((k) => {
    const lines = report.lines.filter(
      (r) =>
        (r.kind === 'INCOME' || spending(r)) &&
        (plan
          ? k === 'INCOME'
            ? r.kind === 'INCOME'
            : spending(r)
          : r.payments.some((p) => p.date.startsWith(k))),
    );
    const values = plan
      ? (['plan', 'remaining', 'fact'] as const).map(
          (f) => [analyticsRu.compare[f], lines.reduce((n, r) => n + BigInt(r[f]) * sign(r), 0n)] as const,
        )
      : [true, false].map(
          (income) =>
            [
              income ? ru.figures.income : ru.figures.expense,
              lines
                .filter((r) => (r.kind === 'INCOME') === income)
                .reduce(
                  (n, r) =>
                    n +
                    r.payments
                      .filter((p) => p.date.startsWith(k))
                      .reduce((sum, p) => sum + BigInt(p.amount) * sign(r), 0n),
                  0n,
                ),
            ] as const,
        );
    return {
      label: plan ? (k === 'INCOME' ? ru.figures.income : ru.figures.expense) : monthTitle(k),
      values,
      lines,
    };
  });
  const max = Math.max(1, ...items.flatMap((item) => item.values.map(([, v]) => Math.abs(Number(v)))));
  return (
    <section className="sheet bars-section">
      {!items.length && <p>{analyticsRu.reportNone}</p>}
      {items.map(({ label, lines, values }) => (
        <button className="plain bar-set" key={label} onClick={() => drill(label, lines)}>
          <span className="bar-title">{label}</span>
          {values.map(([key, v], i) => (
            <span key={key} className="bar-value">
              <span className="cal-line">
                <span>{key}</span>
                <strong>{money(v)}</strong>
              </span>
              <i
                className={`bar-fill chart-${(plan ? i : i * 2) + 1}`}
                style={{ width: (Math.abs(Number(v)) * 100) / max + '%' }}
                aria-hidden="true"
              />
            </span>
          ))}
        </button>
      ))}
    </section>
  );
}

function Goal({ data }: { data: Data }) {
  const [value, set] = useState(''),
    [curve, show] = useState<{ date: string; close: string }[]>(),
    [failed, fail] = useState(false);
  const start = today();
  const scope = workspaceScope(data).selected;
  const scopeKey = scope.map((portfolio) => portfolio.id).join(',');
  useEffect(() => {
    let active = true;
    fail(false);
    if (!scope.length) {
      show([]);
      return () => {
        active = false;
      };
    }
    const input = {
      metric: 'net',
      months: 36,
      start: start.slice(0, 7) + '-01',
      today: start,
    };
    const load =
      scope.length === 1
        ? portfolioClient.forecast({ ...input, portfolio: scope[0]!.id })
        : portfolioClient.forecast({ ...input, portfolios: scope.map((portfolio) => portfolio.id) });
    load
      .then((d) => {
        if (active) show(d);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [start, data, scopeKey]);
  let target: bigint | undefined;
  try {
    target = BigInt(kopecks(value));
  } catch {
    /* Ввод суммы не закончен. */
  }
  const hit = curve?.find((d) => d.date >= start && target !== undefined && BigInt(d.close) >= target);
  return (
    <section className="sheet goal-section">
      <label className="goal-field">
        {analyticsRu.capitalTarget}
        <MoneyInput value={value} onValueChange={set} />
      </label>
      {value && (
        <p className="goal-result" role={failed ? 'alert' : 'status'}>
          {target === undefined
            ? ru.invalidMoney
            : hit
              ? analyticsRu.reportWhen + ' · ' + formatDay(hit.date)
              : failed
                ? ru.connectionError
                : curve
                  ? analyticsRu.targetHint
                  : ru.wait}
        </p>
      )}
      <small>{analyticsRu.reportCapitalHint}</small>
    </section>
  );
}
export function Analytics({
  data,
  date,
  go,
  mode,
  onModeChange,
  workingPeriod,
  applyWorkingPeriod,
  resetWorkingPeriod,
}: {
  data: Data;
  date: string;
  go: (j: Jump) => void;
  mode: keyof typeof ru.reports;
  onModeChange: (mode: keyof typeof ru.reports) => void;
  workingPeriod: PeriodRange | null;
  applyWorkingPeriod: (period: PeriodRange) => void;
  resetWorkingPeriod: () => void;
}) {
  const period = workingPeriod ?? singleMonth(date);
  const from = period.from;
  const to = period.to;
  const scope = workspaceScope(data).selected;
  const scopeKey = scope.map((portfolio) => portfolio.id).join(',');
  const [filter, limit] = useState<keyof typeof analyticsRu.reportFilters>('all');
  const [report, set] = useState<Report>(),
    [error, fail] = useState(''),
    [detail, show] = useState<{ name: string; lines: Line[] }>();
  const current = today();
  useEffect(() => {
    set(undefined);
  }, [from, to]);
  useEffect(() => {
    let active = true;
    if (!from || !to || from > to) {
      fail(analyticsRu.reportHint);
      return;
    }
    fail('');
    if (!scope.length) {
      set(undefined);
      return () => {
        active = false;
      };
    }
    const input = { from, to, today: current };
    const load =
      scope.length === 1
        ? portfolioClient.analytics({ ...input, portfolio: scope[0]!.id })
        : portfolioClient.analytics({ ...input, portfolios: scope.map((portfolio) => portfolio.id) });
    load
      .then((d) => {
        if (active) set(d);
      })
      .catch((e: unknown) => {
        if (active)
          fail(e instanceof Error && e.message === ru.badData ? analyticsRu.reportHint : ru.connectionError);
      });
    return () => {
      active = false;
    };
  }, [from, to, current, data, scopeKey]);
  const drill: Drill = (name, lines) => show({ name, lines });
  const stats = report?.stats,
    lines = report?.lines ?? [],
    assets = report?.assets ?? [];
  const related = (a: Asset) =>
    lines.filter((r) => r.payments.some((p) => p.accountId === a.id) || r.accountId === a.id);
  const buckets = (debt: boolean) =>
    assets
      .filter((a) =>
        debt ? ['LOAN', 'CREDIT'].includes(a.base) && BigInt(a.balance) < 0n : BigInt(a.balance) > 0n,
      )
      .map((a) => ({ name: a.name, value: BigInt(a.balance) * (debt ? -1n : 1n), lines: related(a) }));
  const facts = lines.filter((l) => l.payments.length);
  const breakdown = {
    income: facts.filter((r) => r.kind === 'INCOME'),
    expense: facts.filter(spending),
    adjustments: facts.filter((r) => r.kind.startsWith('ADJUST')),
    cost: facts.filter((r) => r.transfer !== 'TRANSFER' && (r.kind === 'FEE' || r.kind === 'INTEREST')),
    service: facts.filter(
      (r) =>
        r.transfer !== 'TRANSFER' &&
        ((r.kind === 'TRANSFER_OUT' && (r.transfer === 'REPAY' || r.transfer === 'LOAN_PAYMENT')) ||
          r.kind === 'FEE' ||
          r.kind === 'INTEREST'),
    ),
  };
  const creditAssets = assets.filter((a) => a.base === 'CREDIT');
  return (
    <div className="reports">
      <section className="sheet report-controls" aria-label={analyticsRu.reportControls}>
        <label className="report-control">
          <span className="report-control-label">{analyticsRu.reportSection}</span>
          <select
            aria-label={analyticsRu.reportMode}
            value={mode}
            onChange={(e) => onModeChange(e.target.value as typeof mode)}
          >
            {Object.entries(ru.reports).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="report-control analytics-period">
          <span className="report-control-label" aria-hidden="true">
            {analyticsRu.reportPeriod}
          </span>
          <PeriodPicker
            value={period}
            onApply={applyWorkingPeriod}
            onReset={resetWorkingPeriod}
            canReset={workingPeriod !== null}
            ariaLabel={ru.period}
            maxMonths={MAX_MONTHS}
          />
        </div>
      </section>
      {!scope.length ? (
        <p role="status" className="report-state empty-selection">
          {dashboardRu.noSelection}
        </p>
      ) : error ? (
        <p role="alert" className="report-state error">
          {error}
        </p>
      ) : !report || !stats ? (
        <p role="status" className="report-state">
          {ru.wait}
        </p>
      ) : (
        <>
          {mode === 'summary' && (
            <>
              <div className="report-grid">
                {(Object.keys(ru.figures) as (keyof typeof ru.figures)[]).map((k) => {
                  const v = stats[k];
                  return (
                    <button
                      key={k}
                      className="plain figure"
                      onClick={() =>
                        drill(ru.figures[k], k in breakdown ? breakdown[k as keyof typeof breakdown] : facts)
                      }
                    >
                      {ru.figures[k]}
                      <strong>
                        {v === null
                          ? '—'
                          : k === 'rate' || k === 'load'
                            ? decimal(v)
                            : k === 'runway'
                              ? decimal(v, '')
                              : rubles(v)}
                      </strong>
                    </button>
                  );
                })}
              </div>
              <small>{analyticsRu.reportAverages}</small>
              <InsightDetails report={insights(data, period, date, go)} />
              <Bars report={report} plan={false} drill={drill} />
            </>
          )}
          {mode === 'monthly' && <Bars report={report} plan={false} drill={drill} />}
          {mode === 'categories' && <Categories data={data} lines={lines} drill={drill} />}
          {mode === 'plan' && (
            <>
              <Bars report={report} plan drill={drill} />
              <section className="sheet plan-section">
                <select
                  aria-label={analyticsRu.reportAll}
                  value={filter}
                  onChange={(e) => limit(e.target.value as typeof filter)}
                >
                  {Object.entries(analyticsRu.reportFilters).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <Lines
                  rows={lines.filter(
                    (r) =>
                      filter === 'all' ||
                      (filter === 'late' ? r.overdue : filter === 'cancelled' ? r.cancelled : !r.initial),
                  )}
                  data={data}
                />
              </section>
            </>
          )}
          {(mode === 'capital' || mode === 'forecast') && (
            <Trend key={mode} forecast={mode === 'forecast'} points={report.timeline} go={go} />
          )}
          {mode === 'capital' && <Ring label={analyticsRu.reportAssets} items={buckets(false)} drill={drill} />}
          {mode === 'forecast' && <Goal data={data} />}
          {mode === 'credit' && (
            <>
              <Ring label={analyticsRu.reportDebt} items={buckets(true)} drill={drill} />
              <section className="sheet credit-section">
                <h2>{analyticsRu.reportUse}</h2>
                {!creditAssets.length && <p>{analyticsRu.reportNone}</p>}
                {creditAssets.map((a) => {
                  const name = accountLabel(a);
                  return (
                    <button key={a.id} className="plain credit-row" onClick={() => drill(a.name, related(a))}>
                      <span>
                        {name} · {rubles(a.balance)} · {analyticsRu.reportLimit} {rubles(a.limit)}
                      </span>
                      <progress
                        value={Math.max(0, -Number(a.balance))}
                        max={Number(a.limit) || 1}
                        aria-label={`${analyticsRu.reportUse}: ${name}`}
                      />
                    </button>
                  );
                })}
                <button
                  className="plain credit-row credit-stat"
                  onClick={() => drill(ru.figures.load, breakdown.service)}
                >
                  {ru.figures.load} · {decimal(stats.load)}
                </button>
                <button
                  className="plain credit-row credit-stat"
                  onClick={() => drill(ru.figures.cost, breakdown.cost)}
                >
                  {ru.figures.cost} · {rubles(stats.cost)}
                </button>
              </section>
            </>
          )}
        </>
      )}
      {detail && (
        <Dialog close={() => show(undefined)} size="md" mobile="sheet" title={detail.name}>
          <Lines rows={detail.lines} data={data} />
        </Dialog>
      )}
    </div>
  );
}
