import { useRef, useState } from 'react';
import type { Day } from './calendar';
import { compact, shift } from './calendar-utils';
import './calendar.css';
import { rubles } from './finance';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import { HorizonPicker } from './date-picker';
import { ChartTooltip, chartDayIndex } from './chart-tooltip';

const dayLabel = (date: string) =>
  new Date(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function ClosingChart({
  days,
  date,
  length,
  onLengthChange,
  select,
  bare = false,
}: {
  days: Day[];
  date: string;
  length: number;
  onLengthChange: (months: number) => void;
  select: (date: string) => void;
  bare?: boolean;
}) {
  const [chosen, choose] = useState('');
  const [tip, showTip] = useState(false);
  const plotRef = useRef<HTMLDivElement>(null);
  if (!days.length) return null;
  const until = shift(days[0]!.date, 'month', length);
  const period = days.filter((d) => d.date < until);
  const last = period.length - 1;
  const current =
    period.find((d) => d.date === chosen) ??
    period.find((d) => d.date >= date && BigInt(d.low) < 0n) ??
    period[last]!;
  const currentIndex = period.indexOf(current);
  const low = Math.min(0, ...period.map((d) => Number(d.low)));
  const high = Math.max(0, ...period.map((d) => Number(d.close)));
  const x = (i: number) => ((i + 0.5) * 100) / period.length;
  const y = (n: string) => 94 - (88 * (Number(n) - low)) / (high - low || 1);
  const ticks = [...new Set([low, high])];
  if (y('0') > 21 && y('0') < 79) ticks.push(0);
  const steps = period.map((d, i) => 'V' + y(d.close) + ' H' + ((i + 1) * 100) / period.length).join(' ');
  const caption = [
    dayLabel(current.date),
    ru.intradayLow + ' ' + rubles(current.low),
    ru.evening + ' ' + rubles(current.close),
  ];
  const dayAt = (clientX: number, element: Element) => {
    const box = element.getBoundingClientRect();
    return period[chartDayIndex(clientX, box, period.length)];
  };
  const follow = (e: React.PointerEvent<HTMLInputElement>) => {
    if (e.pointerType === 'touch') return;
    const day = dayAt(e.clientX, e.currentTarget);
    if (!day) return;
    choose(day.date);
    showTip(true);
  };
  const body = (
    <>
      <div className="cal-line">
        <HorizonPicker
          value={length}
          date={date}
          onChange={(months) => {
            onLengthChange(months);
            choose('');
          }}
          ariaLabel={ru.period}
        />
      </div>
      <div className="closing-plot" ref={plotRef}>
        {ticks.map((n) => (
          <small className="tick" key={n} style={{ top: y(String(n)) + '%' }}>
            {compact(String(n))}
          </small>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path
            d={'M0 ' + y('0') + ' H100'}
            stroke="currentColor"
            opacity=".45"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={'M0 ' + y(period[0]!.close) + ' ' + steps}
            stroke="var(--accent)"
            strokeWidth="2.5"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
          {period.map(
            (d, i) =>
              BigInt(d.low) < 0n && (
                <path
                  key={d.date}
                  d={'M' + x(i) + ' ' + y(d.close) + ' V' + y(d.low)}
                  stroke="var(--danger)"
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              ),
          )}
        </svg>
        {period.map(
          (d, i) => BigInt(d.low) < 0n && <i key={d.date} style={{ left: x(i) + '%', top: y(d.low) + '%' }} />,
        )}
        <span style={{ left: x(currentIndex) + '%' }} />
        <input
          type="range"
          min="0"
          max={last}
          value={currentIndex}
          aria-label={dashboardRu.calDays}
          aria-valuetext={caption.join(' · ')}
          onChange={(e) => choose(period[Number(e.target.value)]!.date)}
          onClick={(e) => {
            const day = dayAt(e.clientX, e.currentTarget);
            if (day) select(day.date);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            select(current.date);
          }}
          onPointerEnter={follow}
          onPointerMove={follow}
          onPointerLeave={() => showTip(false)}
          onFocus={() => showTip(true)}
          onBlur={() => showTip(false)}
        />
      </div>
      {tip && (
        <ChartTooltip plot={plotRef} x={x(currentIndex)}>
          <strong>{dayLabel(current.date)}</strong>
          <span className="chart-tooltip-row">
            <span>{ru.intradayLow}</span>
            <b>{rubles(current.low)}</b>
          </span>
          <span className="chart-tooltip-row">
            <span>{ru.evening}</span>
            <b>{rubles(current.close)}</b>
          </span>
        </ChartTooltip>
      )}
      <div className="cal-line closing-dates">
        {[0, Math.floor(last / 2), last].map((i) => (
          <small key={i}>{dayLabel(period[i]!.date)}</small>
        ))}
      </div>
      <small>{dashboardRu.chartKey}</small>
    </>
  );
  if (bare) return <div className="cal-chart closing-chart">{body}</div>;
  return (
    <details className="cal-box cal-chart closing-chart" open>
      <summary>{dashboardRu.closingChart}</summary>
      {body}
    </details>
  );
}
