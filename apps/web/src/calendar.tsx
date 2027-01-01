import { useEffect, useRef, useState } from 'react';
import { accountLabel, today, type Account } from './account-shared';
import { rubles, Dialog } from './finance';
import { portfolioClient } from './portfolio-client';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import { ru } from './ru';
import { calendarRu } from './calendar-ru';
import './calendar.css';
import { compact, monday, plus, shift, weekday, type View } from './calendar-utils';
import { DatePicker, HorizonPicker } from './date-picker';
import type { PeriodRange } from './period';
import type { MovePreview, ProjectionDay } from './contracts';
import { payerName } from './payers';
import { Icon } from './ui';
import { GapRepairAction } from './gap-repair';
import { ChartTooltip, chartDayIndex } from './chart-tooltip';

export function CalendarStatus({ actual }: { actual: boolean }) {
  return (
    <span className="cal-status" data-state={actual ? 'actual' : 'planned'}>
      {actual ? (
        <Icon name="check" size={11} strokeWidth={2.4} />
      ) : (
        <span className="cal-status-dot" aria-hidden="true" />
      )}
      {actual ? ru.performed : ru.plannedStatus}
    </span>
  );
}

function SvgIcon({ path, className }: { path: string; className?: string }) {
  return (
    <svg
      className={className ? 'cal-icon ' + className : 'cal-icon'}
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
}

export function ChevronLeftIcon() {
  return <SvgIcon path="M15 18l-6-6 6-6" />;
}
export function ChevronRightIcon() {
  return <SvgIcon path="M9 6l6 6-6 6" />;
}
export function ChevronDownIcon() {
  return <SvgIcon path="M6 9l6 6 6-6" />;
}
export function ArrowUpIcon() {
  return <SvgIcon path="M12 19V5M6 11l6-6 6 6" />;
}

function useMediaQuery(query: string) {
  const [matches, update] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const handle = () => update(media.matches);
    handle();
    media.addEventListener('change', handle);
    return () => media.removeEventListener('change', handle);
  }, [query]);
  return matches;
}

const panelFocusable = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.getClientRects().length > 0 && !element.hasAttribute('hidden'));

export type MoveUndo = { portfolioId: string; id: string; undo: string };
type Step = { id: string; actual: boolean; batch: string | null; balance: string; free: string; change: string };
export type Day = ProjectionDay;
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
  add?: ((date: string) => void) | undefined;
  single?: Portfolio | undefined;
  scope: Portfolio[];
  moved: (undo: MoveUndo) => void;
  months: number;
  canOrder: boolean;
  swap: (a: Entry, b: Entry) => Promise<void>;
  period?: PeriodRange | null | undefined;
  reload?: (() => void) | undefined;
};
const label = (s: string) =>
  new Date(s).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const money = (n: bigint) => rubles(String(n));
const lowDay = (days: Day[]) => days.reduce((a, b) => (BigInt(a.low) < BigInt(b.low) ? a : b));
export function GapHighlight({ day, select }: { day: Day; select: (date: string) => void }) {
  const date = new Date(day.date).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <button className="gap-highlight" onClick={() => select(day.date)}>
      <span>
        {date} · {calendarRu.cashShortage} <strong>{money(-BigInt(day.freeLow))}</strong>
      </span>
      <span className="gap-balances">
        <span>
          {ru.intradayLow} {rubles(day.freeLow)}
        </span>
        <span>
          {ru.evening} {rubles(day.close)}
        </span>
      </span>
      <b>
        {calendarRu.reviewDay} <ChevronRightIcon />
      </b>
    </button>
  );
}
const sum = (days: Day[], key: 'inflow' | 'outflow') => money(days.reduce((n, d) => n + BigInt(d[key]), 0n));
const keyOf = (s: Step | Entry) => s.id + ':' + s.actual + ':' + s.batch;
function Totals({ days }: { days: Day[] }) {
  const gaps = days.filter((d) => BigInt(d.freeLow) < 0n);
  const items = [
    [calendarRu.calStart, rubles(days[0]!.open)],
    [calendarRu.calIn, sum(days, 'inflow')],
    [calendarRu.calOut, sum(days, 'outflow')],
    [ru.intradayLow, rubles(lowDay(days).low)],
    [calendarRu.closing, rubles(days.at(-1)!.close)],
    [calendarRu.calDeficit, String(gaps.length)],
    [calendarRu.calNext, gaps.length ? label(gaps[0]!.date) : '—'],
  ];
  return (
    <details className="cal-box" open>
      <summary>{calendarRu.calReport}</summary>
      {items.map(([k, v]) => (
        <div className="cal-line" key={k}>
          {k}
          <strong>{v}</strong>
        </div>
      ))}
    </details>
  );
}
export function Chart({
  days,
  minimum,
  select,
  initialLength = 1,
}: {
  initialLength?: number;
  days: Day[];
  minimum: bigint;
  select: (d: string) => void;
}) {
  const [length, set] = useState(initialLength),
    [hover, point] = useState('');
  const plotRef = useRef<SVGSVGElement>(null);
  const last = shift(days[0]!.date, 'month', length);
  const shown = days.filter((d) => d.date < last);
  const values = shown.flatMap((d) => [Number(d.open), Number(d.close), ...d.steps.map((s) => Number(s.balance))]);
  const lo = Math.min(Number(minimum), ...values),
    hi = Math.max(Number(minimum), ...values);
  const y = (v: string | bigint) => 132 - (120 * (Number(v) - lo)) / (hi - lo || 1);
  const width = 800 / shown.length;
  const index = shown.findIndex((d) => d.date === today());
  const hoverIndex = shown.findIndex((d) => d.date === hover);
  const hovered = hoverIndex >= 0 ? shown[hoverIndex] : undefined;
  const dayAt = (clientX: number, element: Element) => {
    const box = element.getBoundingClientRect();
    const i = chartDayIndex(clientX, box, shown.length);
    return shown[i];
  };
  const follow = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') return;
    const day = dayAt(e.clientX, e.currentTarget);
    if (day) point(day.date);
  };
  return (
    <details className="cal-box cal-chart" open>
      <summary>{calendarRu.calChart}</summary>
      <div className="cal-line">
        <HorizonPicker
          value={length}
          date={days[0]?.date ?? today()}
          onChange={(months) => {
            set(months);
            point('');
          }}
          ariaLabel={ru.period}
        />
      </div>
      <svg
        ref={plotRef}
        viewBox="0 0 800 144"
        preserveAspectRatio="none"
        onPointerEnter={follow}
        onPointerMove={follow}
        onPointerLeave={() => point('')}
        onClick={(e) => {
          const day = dayAt(e.clientX, e.currentTarget);
          if (day) select(day.date);
        }}
      >
        <path d={'M0 ' + y(minimum) + ' H800'} stroke="currentColor" opacity=".45" strokeDasharray="4 6" />
        {index >= 0 && <path d={'M' + index * width + ' 0 V144'} stroke="currentColor" opacity=".5" />}
        {shown.map((day, i) => {
          const x = i * width,
            points = [day.open, ...day.steps.map((s) => s.balance), day.close];
          return (
            <g key={day.date}>
              <rect
                x={x}
                width={width}
                height="144"
                className={BigInt(day.freeLow) < 0n ? 'cal-chart-gap' : undefined}
                fill={BigInt(day.freeLow) < 0n ? undefined : hover === day.date ? 'currentColor' : 'transparent'}
                opacity=".18"
              />
              {points.slice(1).map((v, j) => (
                <line
                  key={j}
                  x1={x + (j * width) / (points.length - 1)}
                  x2={x + ((j + 1) * width) / (points.length - 1)}
                  y1={y(points[j]!)}
                  y2={y(v)}
                  stroke="var(--accent)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={(day.steps[j]?.actual ?? day.date <= today()) ? undefined : '5 3'}
                />
              ))}
              {BigInt(day.freeLow) < 0n && (
                <circle className="cal-chart-gap" cx={x + width / 2} cy={y(day.low)} r="3" />
              )}
            </g>
          );
        })}
        {hoverIndex >= 0 && (
          <line
            className="cal-chart-cursor"
            x1={(hoverIndex + 0.5) * width}
            x2={(hoverIndex + 0.5) * width}
            y1="0"
            y2="144"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      {hovered && hoverIndex >= 0 && (
        <ChartTooltip plot={plotRef} x={((hoverIndex + 0.5) * 100) / shown.length}>
          <strong>{label(hovered.date)}</strong>
          <span className="chart-tooltip-row">
            <span>{calendarRu.closing}</span>
            <b>{rubles(hovered.close)}</b>
          </span>
          <span className="chart-tooltip-row">
            <span>{ru.intradayLow}</span>
            <b>{rubles(hovered.low)}</b>
          </span>
        </ChartTooltip>
      )}
      <small>
        {calendarRu.calFact} ━ · {calendarRu.calPlan} ┄ · ⚠ {ru.gap}
      </small>
    </details>
  );
}
type MoveResult = MovePreview;
export function moveDialogPortfolios(
  combined: boolean,
  scope: readonly Portfolio[],
): readonly string[] | undefined {
  return combined ? scope.map((portfolio) => portfolio.id) : undefined;
}

function MoveDialog({
  row,
  target,
  calendar,
  close,
  minimum,
}: {
  row: Entry;
  target: string;
  calendar: Props;
  close: () => void;
  minimum: bigint;
}) {
  const [to, setDate] = useState(target),
    [scope, setScope] = useState('ONE'),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const [preview, setPreview] = useState<MoveResult>();
  const { id, date: from, portfolioId } = row;
  const { metric, single } = calendar;
  const start = (to < from ? to : from).slice(0, 7) + '-01';
  const current = today();
  const combined = !single;
  const portfolios = moveDialogPortfolios(combined, calendar.scope);
  const portfolioKey = portfolios?.join(',') ?? '';
  const valid = to.length === 10 && to !== from;
  const months = Math.min(
    36,
    Math.max(calendar.months, Math.ceil(Math.abs(Date.parse(to) - Date.parse(from)) / (28 * 86400000)) + 1),
  );
  const request = {
    id,
    from,
    to,
    scope,
    start,
    today: current,
    metric,
    months,
    combined,
    ...(portfolios ? { portfolios } : {}),
  };
  useEffect(() => {
    let active = true;
    if (valid)
      portfolioClient
        .previewMove(portfolioId, {
          id,
          from,
          to,
          scope,
          start,
          today: current,
          metric,
          months,
          combined,
          ...(portfolios ? { portfolios } : {}),
        })
        .then((p) => {
          if (active) setPreview(p);
        })
        .catch((e: unknown) => {
          if (active) fail(e instanceof Error ? e.message : ru.connectionError);
        });
    return () => {
      active = false;
    };
  }, [valid, portfolioId, id, from, to, scope, start, current, metric, months, combined, portfolioKey]);
  const [month, select] = useState('');
  const selected = month || to.slice(0, 7);
  const days = preview?.days.filter((d) => d.date.startsWith(selected)) ?? [];
  function reset() {
    setPreview(undefined);
    fail('');
    select('');
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <h2>
        {calendarRu.calMove} · {calendar.title(row)}
      </h2>
      <label>
        {calendarRu.calTo}
        <DatePicker
          name="calMove"
          value={to}
          onChange={(next) => {
            if (!next) return;
            reset();
            setDate(next);
          }}
          disabled={busy}
          required
          ariaLabel={calendarRu.calTo}
        />
      </label>
      {row.seriesId && !row.exception && (
        <label>
          {ru.seriesScope}
          <select
            disabled={busy}
            value={scope}
            onChange={(e) => {
              reset();
              setScope(e.target.value);
            }}
          >
            {Object.entries(ru.seriesScopes).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : valid && !preview ? (
        <p role="status">{calendarRu.calWaiting}</p>
      ) : null}
      {preview && (
        <>
          <h3>{calendarRu.calPreview}</h3>
          {preview.late && <p className="cal-risk">⚠ {calendarRu.calLate}</p>}
          {preview.count > 1 && (
            <p>
              {calendarRu.calCount} · {preview.count}
            </p>
          )}
          {preview.draws.map((draw, i) => (
            <p key={i} className={draw.blocked ? 'cal-risk' : ''}>
              {label(draw.date)} ·{' '}
              {draw.blocked ? calendarRu.calBlocked : calendarRu.calDraw + ' ' + rubles(draw.value)}
            </p>
          ))}
          {[from, to].map((date) => {
            const old = calendar.days.find((d) => d.date === date),
              next = preview.days.find((d) => d.date === date);
            return (
              next && (
                <button className="plain cal-line" key={date} onClick={() => select(date.slice(0, 7))}>
                  {label(date)} · {ru.intradayLow} {old && rubles(old.low) + ' → '}
                  {rubles(next.low)} {BigInt(next.freeLow) < 0n ? '⚠' : ''}
                </button>
              )
            );
          })}
          {days.length > 0 ? (
            <>
              <Chart
                days={preview.days.filter((d) => d.date >= selected + '-01')}
                minimum={metric === 'free' ? minimum : 0n}
                select={(date) => select(date.slice(0, 7))}
              />
              <Totals days={days} />
            </>
          ) : (
            <p className="error">{ru.badData}</p>
          )}
        </>
      )}
      <div className="cal-actions">
        <button
          disabled={!preview || !days.length || busy || !!error}
          onClick={async () => {
            if (!preview) return;
            wait(true);
            try {
              const result = await portfolioClient.confirmMove(portfolioId, {
                ...request,
                confirm: preview.token,
              });
              calendar.moved({ portfolioId, id, undo: result.undo });
              close();
            } catch (e) {
              fail((e as Error).message);
              wait(false);
            }
          }}
        >
          {calendarRu.calConfirm}
        </button>
        <button className="plain" disabled={busy} onClick={close}>
          {ru.cancel}
        </button>
      </div>
    </Dialog>
  );
}
export function Calendar(props: Props) {
  const [move, setMove] = useState<{ row: Entry; target: string }>();
  const dragging = useRef<Entry | undefined>(undefined);
  const {
    days,
    selected,
    metric,
    detail,
    view,
    rows,
    title,
    accounts,
    open,
    add,
    pickDay,
    chooseMonth,
    scope,
    period,
    single,
  } = props;
  const [panel, setPanel] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const panelRef = useRef<HTMLElement>(null);
  const month = selected.slice(0, 7);
  const allowedDay = (date: string) => !period || (date >= period.from && date <= period.to);
  const visible = days.filter((d) =>
    view === 'year'
      ? d.date.startsWith(selected.slice(0, 4))
      : view === 'week'
        ? d.date >= monday(selected) && d.date <= plus(monday(selected), 6)
        : view === 'day'
          ? d.date === selected
          : d.date.startsWith(month),
  );
  const activeDays = visible.filter((d) => allowedDay(d.date));
  const minimum = scope.reduce((s, p) => s + BigInt(p.minimum), 0n);
  const entries = new Map(rows.map((r) => [keyOf(r), r]));
  const current = days.find((d) => d.date === selected);
  const panelOpen = panel || view === 'day';
  const mobileSheet = useMediaQuery('(max-width: 1150px)');
  const modal = mobileSheet && panelOpen && view !== 'day';
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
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
  useEffect(() => {
    if (!modal) return;
    const panelElement = panelRef.current;
    if (!panelElement) return;
    const focusable = panelFocusable(panelElement);
    (focusable[0] ?? panelElement).focus({ preventScroll: false });
    return () => {
      window.requestAnimationFrame(() => {
        const target = document.querySelector<HTMLElement>(
          `.cal-cell[data-date="${selectedRef.current}"] .cal-pick`,
        );
        if (target?.isConnected) target.focus({ preventScroll: false });
      });
    };
  }, [modal]);
  if (!current || !visible.length) return null;
  function risk(d: Day) {
    if (BigInt(d.freeLow) < 0n) return 'gap';
    if (d.steps.some((s) => entries.get(keyOf(s))?.shortfalls.length)) return 'short';
    if (BigInt(d.freeLow) < minimum) return 'floor';
    if (d.date < today() && d.steps.every((s) => s.actual)) return 'past';
    return 'ok';
  }
  const messages = { gap: ru.gap, short: ru.calShort, floor: ru.belowMinimum, past: '', ok: '' };
  const repairItem = single ?? (scope.length === 1 ? scope[0] : undefined);
  const name = (s: Step) => {
    const r = entries.get(keyOf(s));
    return r ? title(r) : ru.operation;
  };
  const accountName = (s: Step) =>
    accounts.find((a) => a.id === entries.get(keyOf(s))?.accountId)?.name ?? ru.noAccount;
  const payerOf = (row?: Entry) => {
    if (!row || row.actual) return null;
    return payerName(
      scope.find((portfolio) => portfolio.id === row.portfolioId),
      row.payerId,
    );
  };
  const stop = () => clearTimeout(timer.current);
  const gaps = activeDays.filter((d) => risk(d) === 'gap');
  const highlighted = gaps.find((d) => d.date >= today()) ?? gaps[0];
  const movable = (r?: Entry) =>
    !!r &&
    !r.actual &&
    !r.cancelled &&
    r.paid === '0' &&
    !r.follows &&
    scope.some((p) => p.id === r.portfolioId && !p.archived && p.role !== 'VIEWER');
  const drag = (row?: Entry) =>
    movable(row)
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            dragging.current = row;
            e.dataTransfer.setData('text/plain', row!.id);
          },
          onDragEnd: () => {
            dragging.current = undefined;
          },
        }
      : {};
  function drop(date: string, other?: Entry) {
    const row = dragging.current;
    dragging.current = undefined;
    if (!row) return;
    if (row.date !== date) setMove({ row, target: date });
    else if (
      props.canOrder &&
      other &&
      row.id !== other.id &&
      !other.actual &&
      other.paid === '0' &&
      (!other.follows || other.follows !== row.group)
    )
      void props.swap(row, other);
  }
  const moveButton = (row: Entry) =>
    movable(row) && (
      <button type="button" className="secondary" onClick={() => setMove({ row, target: row.date })}>
        {calendarRu.calMove}
      </button>
    );
  function trapPanelKeys(event: React.KeyboardEvent<HTMLElement>) {
    if (!modal || event.key !== 'Tab') return;
    const element = panelRef.current;
    if (!element) return;
    const focusable = panelFocusable(element);
    if (!focusable.length) {
      event.preventDefault();
      element.focus();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (!element.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
  function stepCause(day: Day) {
    const status = risk(day);
    if (status === 'short')
      return day.steps.find((step) => entries.get(keyOf(step))?.shortfalls.length) ?? day.steps[0];
    const index = day.freeOpen === day.freeLow ? -1 : day.steps.findIndex((step) => step.free === day.freeLow);
    return index >= 0 ? day.steps[index] : day.steps[0];
  }
  const detailPanel = (
    <section
      ref={panelRef}
      className={'cal-box cal-panel' + (panelOpen ? ' expanded' : '')}
      aria-label={label(selected)}
      role={modal ? 'dialog' : undefined}
      aria-modal={modal ? true : undefined}
      tabIndex={modal ? -1 : undefined}
      onKeyDown={trapPanelKeys}
    >
      <div className="cal-line cal-panel-head">
        <h2>{label(selected)}</h2>
        {view !== 'day' && (
          <button
            type="button"
            className="plain dismiss cal-panel-close"
            aria-label={ru.close}
            title={ru.close}
            onClick={() => setPanel(false)}
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <div className="cal-line">
        {calendarRu.calStart}
        <strong>{rubles(current.open)}</strong>
      </div>
      {current.steps.map((s, i) => {
        const row = entries.get(keyOf(s)),
          prev = entries.get(keyOf(current.steps[i - 1] ?? s));
        if (!row) return null;
        const canMoveEarlier =
          props.canOrder &&
          i > 0 &&
          prev &&
          !prev.actual &&
          !row.actual &&
          row.paid === '0' &&
          prev.paid === '0' &&
          (!row.follows || row.follows !== prev.group);
        return (
          <div
            key={i}
            className="cal-event"
            data-state={s.actual ? 'actual' : 'planned'}
            {...drag(row)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              drop(selected, row);
            }}
          >
            <button type="button" className="plain cal-event-main" onClick={() => open(row)}>
              <span className="cal-event-name">
                {name(s)}
                <small>
                  {accountName(s)} · <CalendarStatus actual={s.actual} />
                  {payerOf(row) ? ` · ${calendarRu.calPayer}: ${payerOf(row)}` : ''}
                </small>
              </span>
              <strong className="cal-event-amount">{rubles(row.delta)}</strong>
              <small className="cal-event-balance">
                {calendarRu.closing} · {rubles(s.balance)}
              </small>
            </button>
            <div className="cal-event-actions">
              {moveButton(row)}
              {canMoveEarlier && (
                <button
                  type="button"
                  className="secondary cal-icon-button"
                  aria-label={ru.moveEarlier}
                  title={ru.moveEarlier}
                  onClick={() => props.swap(prev, row)}
                >
                  <ArrowUpIcon />
                </button>
              )}
            </div>
          </div>
        );
      })}
      {!current.steps.length && <p>{calendarRu.calNone}</p>}
      <div className="cal-line">
        {calendarRu.calIn}
        <strong>{rubles(current.inflow)}</strong>
      </div>
      <div className="cal-line">
        {calendarRu.calOut}
        <strong>{rubles(current.outflow)}</strong>
      </div>
      <div className="cal-line">
        {ru.intradayLow}
        <strong>{rubles(current.low)}</strong>
      </div>
      <div className="cal-line">
        {calendarRu.closing}
        <strong>{rubles(current.close)}</strong>
      </div>
      {messages[risk(current)] && (
        <>
          <p className="cal-risk">
            ⚠ {messages[risk(current)]} · {rubles(current.freeLow)}
          </p>
          {repairItem && metric === 'free' && risk(current) !== 'past' && (
            <GapRepairAction
              item={repairItem}
              operationId={stepCause(current)?.id}
              date={selected}
              through={days.at(-1)?.date}
              reload={props.reload}
              className="gap-repair-panel"
            />
          )}
        </>
      )}
      <details>
        <summary>{calendarRu.calBalances}</summary>
        {accounts
          .filter((a) => a.id in current.balances)
          .map((a) => (
            <div key={a.id} className="cal-line">
              {accountLabel(a)}
              <strong>{rubles(current.balances[a.id]!)}</strong>
            </div>
          ))}
      </details>
      {add && (
        <button
          type="button"
          className="cal-panel-add"
          onClick={() => add(selected)}
          aria-label={calendarRu.calAdd}
        >
          <Icon name="plus" size={16} />
          <span>{calendarRu.calAdd}</span>
        </button>
      )}
    </section>
  );
  return (
    <div className={'calendar view-' + view}>
      <div className="cal-body">
        {view === 'month' && metric === 'free' && highlighted && <GapHighlight day={highlighted} select={pick} />}
        {view === 'year' ? (
          <div className="cal-year">
            {Array.from({ length: 12 }, (_, i) => {
              const year = selected.slice(0, 4);
              const key = `${year}-${String(i + 1).padStart(2, '0')}`;
              const monthDays = days.filter((d) => d.date.startsWith(key) && allowedDay(d.date));
              const monthName = new Date(key + '-01T12:00:00Z').toLocaleDateString('ru-RU', {
                month: 'long',
                timeZone: 'UTC',
              });
              if (!monthDays.length)
                return (
                  <button type="button" className="plain muted" key={key} disabled>
                    {monthName}
                    <strong>—</strong>
                    <small>Вне периода</small>
                  </button>
                );
              return (
                <button type="button" className="plain" key={key} onClick={() => chooseMonth(monthDays[0]!.date)}>
                  {monthName}
                  <strong>{rubles(monthDays.at(-1)!.close)}</strong>
                  <small>
                    {ru.intradayLow} · {rubles(lowDay(monthDays).low)}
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
                warning = messages[status],
                allowed = allowedDay(d.date),
                dayDescription = [label(d.date), rubles(d.close), ru.intradayLow + ' ' + rubles(d.low), warning]
                  .filter(Boolean)
                  .join(' · ');
              return (
                <div
                  key={d.date}
                  data-date={d.date}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (allowed) drop(d.date);
                  }}
                  data-risk={status}
                  aria-current={d.date === today() ? 'date' : undefined}
                  className={
                    'cal-cell' + (d.date === selected ? ' selected' : '') + (allowed ? '' : ' period-disabled')
                  }
                  style={{ gridColumnStart: !i && view === 'month' ? weekday(d.date) + 1 : undefined }}
                  onContextMenu={(e) => {
                    if (add && allowed) {
                      e.preventDefault();
                      add(d.date);
                    }
                  }}
                  onDoubleClick={() => allowed && add?.(d.date)}
                  onPointerDown={(e) => {
                    if (allowed && e.pointerType === 'touch' && add)
                      timer.current = window.setTimeout(() => add(d.date), 550);
                  }}
                  onPointerUp={stop}
                  onPointerCancel={stop}
                  onPointerMove={stop}
                >
                  <button
                    type="button"
                    className="plain cal-pick"
                    disabled={!allowed}
                    onClick={() => allowed && pick(d.date)}
                  >
                    <span className="visually-hidden">{dayDescription}</span>
                    <span className="cal-number">
                      <b>{Number(d.date.slice(-2))}</b>
                      {warning && <span title={warning}>⚠</span>}
                    </span>
                    {view === 'day' && (
                      <span className="cal-changes">
                        {detail === 'compact' ? (
                          <>
                            +{rubles(d.inflow)}
                            <br />−{rubles(d.outflow)}
                          </>
                        ) : (
                          d.steps.slice(0, 2).map((s, j) => (
                            <span
                              key={j}
                              data-state={s.actual ? 'actual' : 'planned'}
                              {...drag(entries.get(keyOf(s)))}
                            >
                              {name(s)} · {rubles(s.change)}
                              {detail === 'full' && (
                                <small>
                                  {accountName(s)} · <CalendarStatus actual={s.actual} /> · {rubles(s.balance)}
                                  {payerOf(entries.get(keyOf(s)))
                                    ? ` · ${calendarRu.calPayer}: ${payerOf(entries.get(keyOf(s)))}`
                                    : ''}
                                </small>
                              )}
                            </span>
                          ))
                        )}
                        {d.steps.length > 2 && detail !== 'compact' && (
                          <span>
                            {calendarRu.calMore} {d.steps.length - 2}
                          </span>
                        )}
                      </span>
                    )}
                    <span
                      className="cal-move"
                      data-direction={
                        BigInt(d.close) > BigInt(d.open) ? 'up' : BigInt(d.close) < BigInt(d.open) ? 'down' : ''
                      }
                    >
                      {d.close !== d.open && <span>{money(BigInt(d.close) - BigInt(d.open))}</span>}
                    </span>
                    {status === 'gap' && metric === 'free' && view === 'month' ? (
                      <strong className="day-deficit" title={ru.intradayLow + ' ' + rubles(d.low)}>
                        {compact(d.low)}
                      </strong>
                    ) : (
                      <>
                        {d.low !== d.close && (
                          <span className="cal-low" title={ru.intradayLow + ' ' + rubles(d.low)}>
                            ↓ {compact(d.low)}
                          </span>
                        )}
                        <strong title={rubles(d.close)}>{compact(d.close)}</strong>
                      </>
                    )}
                  </button>
                  {add && allowed && (
                    <button
                      type="button"
                      className="cal-plus secondary"
                      aria-label={calendarRu.calAdd + ' · ' + label(d.date)}
                      title={calendarRu.calAdd}
                      onClick={() => add(d.date)}
                    >
                      <Icon name="plus" size={16} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {view === 'month' && metric === 'free' && gaps.length > 0 && (
          <small className="gap-key">{calendarRu.gapKey}</small>
        )}
        {move && (
          <MoveDialog
            {...move}
            minimum={minimum}
            calendar={props}
            close={() => {
              setMove(undefined);
              setPanel(false);
            }}
          />
        )}
        {view !== 'day' && gaps.length > 0 && (
          <details className="cal-box cal-gaps">
            <summary>
              <span>
                {calendarRu.calGaps} · {gaps.length}
              </span>
              <span className="cal-gaps-toggle" aria-hidden="true">
                <ChevronRightIcon />
              </span>
            </summary>
            <ol className="cal-gap-list">
              {gaps.map((d) => {
                const index = d.freeOpen === d.freeLow ? -1 : d.steps.findIndex((s) => s.free === d.freeLow);
                const cause = d.steps[index];
                const recovered = days.find(
                  (day) =>
                    day.date >= d.date &&
                    day.steps.some((s, i) => (day.date !== d.date || i > index) && BigInt(s.free) >= 0n),
                );
                const step = recovered?.steps.find(
                  (s, i) => (recovered !== d || i > index) && BigInt(s.free) >= 0n,
                );
                const other = accounts.filter(
                  (a) =>
                    a.id !== (cause && entries.get(keyOf(cause))?.accountId) && BigInt(d.balances[a.id] ?? 0) > 0n,
                );
                return (
                  <li key={d.date}>
                    <button
                      type="button"
                      className="cal-gap-row"
                      data-date={d.date}
                      data-amount={d.freeLow}
                      onClick={() => pick(d.date)}
                    >
                      <span className="cal-gap-main">
                        <strong>{label(d.date)}</strong>
                        <small className="cal-gap-warning">
                          <Icon name="warning" size={14} />
                          {ru.gap}
                        </small>
                      </span>
                      <strong className="cal-gap-amount">{rubles(d.freeLow)}</strong>
                      <span className="cal-gap-meta">
                        {cause ? name(cause) : calendarRu.calOpeningGap}
                        {' · '}
                        {recovered && step
                          ? calendarRu.calRecovered + ' · ' + label(recovered.date) + ' · ' + name(step)
                          : calendarRu.calNoRecovery}
                        {other.length > 0 &&
                          ' · ' +
                            calendarRu.calOther +
                            ' · ' +
                            other.map((a) => a.name + ' ' + rubles(d.balances[a.id]!)).join(', ')}
                      </span>
                    </button>
                    {repairItem && (
                      <GapRepairAction
                        item={repairItem}
                        operationId={cause?.id}
                        date={d.date}
                        through={days.at(-1)?.date}
                        reload={props.reload}
                        className="gap-repair-gap"
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          </details>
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
        <Totals days={activeDays} />
      </aside>
    </div>
  );
}
