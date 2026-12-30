import { useState } from 'react';
import type { Day } from './calendar';
import { compact, shift } from './calendar-utils';
import './calendar.css';
import { rubles } from './finance';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import { HorizonPicker } from './date-picker';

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
  if (!days.length) return null;
  const until = shift(days[0]!.date, 'month', length);
  const period = days.filter((d) => d.date < until);
  const last = period.length - 1;
  const current =
    period.find((d) => d.date === chosen) ??
    period.find((d) => d.date >= date && BigInt(d.low) < 0n) ??
    period[last]!;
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
  const body = (
    <>
      <div className="cal-line">
        <button type="button" className="plain" onClick={() => select(current.date)}>
          {caption.map((part) => (
            <span key={part}>{part}</span>
          ))}
          <svg
            className="closing-arrow"
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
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
      <div className="closing-plot">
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
        <span style={{ left: x(period.indexOf(current)) + '%' }} />
        <input
          type="range"
          min="0"
          max={last}
          value={period.indexOf(current)}
          aria-label={dashboardRu.calDays}
          aria-valuetext={caption.join(' · ')}
          onChange={(e) => choose(period[Number(e.target.value)]!.date)}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse') return;
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.floor(((e.clientX - box.left) * period.length) / box.width);
            if (period[i]) choose(period[i].date);
          }}
        />
      </div>
      <div className="cal-line">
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
