import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ru } from './ru';
import { today as currentDate } from './timezone';
import {
  MAX_MONTHS,
  addDays,
  addMonths,
  canonicalRange,
  clampHorizon,
  daysInMonth,
  firstWeekday,
  formatDayLong,
  formatDmy,
  formatMonth,
  formatMonthTitle,
  formatPeriod,
  isFullMonths,
  isIsoDate,
  monthEnd,
  monthSpan,
  monthStart,
  parsePeriodText,
  presetRange,
  resolvePeriod,
  yearRange,
  type PeriodMode,
  type PeriodRange,
  type PresetKey,
} from './period';
import './date-picker.css';

const appToday = () => currentDate();

type Align = 'left' | 'right';
type PickerPos = { top?: number; bottom?: number; left: number; width: number; maxHeight: number };

function CalendarIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" strokeLinecap="round" />
    </svg>
  );
}

function usePicker(open: boolean, setOpen: (open: boolean) => void, align: Align) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const [pos, setPos] = useState<PickerPos>();

  useLayoutEffect(() => {
    if (!open || window.innerWidth <= 720) {
      setPos(undefined);
      return;
    }
    let frame = 0;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 12;
      const gap = 6;
      const width = Math.min(376, window.innerWidth - 24);
      let left = align === 'right' ? rect.right - width : rect.left;
      left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
      const above = Math.max(0, rect.top - gap - margin);
      const below = Math.max(0, window.innerHeight - rect.bottom - gap - margin);
      const desired = Math.min(Math.max(popRef.current?.scrollHeight ?? 0, 220), 640);
      const viewportHeight = Math.max(120, window.innerHeight - margin * 2);
      if (Math.max(above, below) < 180) {
        setPos({ top: margin, left, width, maxHeight: viewportHeight });
        return;
      }
      if (below < desired && above > below) {
        setPos({
          bottom: window.innerHeight - rect.top + gap,
          left,
          width,
          maxHeight: Math.max(120, Math.min(640, above, viewportHeight)),
        });
      } else {
        setPos({
          top: rect.bottom + gap,
          left,
          width,
          maxHeight: Math.max(120, Math.min(640, below, viewportHeight)),
        });
      }
    };
    place();
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) {
      if (wasOpen.current) triggerRef.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    const onPointer = (event: PointerEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    const frame = requestAnimationFrame(() => {
      const first =
        popRef.current?.querySelector<HTMLElement>('[data-autofocus]') ??
        popRef.current?.querySelector<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled)',
        );
      first?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  const onPopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [
      ...(popRef.current?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]') ??
        []),
    ].filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return { wrapRef, triggerRef, popRef, pos, onPopoverKeyDown };
}

function usePickerPopover({
  children,
  label,
  align,
  open,
  setOpen,
  title,
  footer,
  className = '',
  onKeyDown,
}: {
  children: ReactNode;
  label: string;
  align?: Align;
  open: boolean;
  setOpen: (open: boolean) => void;
  title?: ReactNode;
  footer?: ReactNode;
  className?: string;
  onKeyDown?: ((event: KeyboardEvent<HTMLDivElement>) => void) | undefined;
}) {
  const { wrapRef, triggerRef, popRef, pos, onPopoverKeyDown } = usePicker(open, setOpen, align ?? 'left');
  return {
    wrapRef,
    triggerRef,
    popover: open ? (
      <>
        <button
          type="button"
          className="picker-scrim"
          aria-label={ru.close}
          tabIndex={-1}
          onClick={() => setOpen(false)}
        />
        <div
          ref={popRef}
          className={'picker-popover ' + className}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          style={
            pos
              ? { top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }
              : undefined
          }
          onKeyDown={(event) => {
            onPopoverKeyDown(event);
            onKeyDown?.(event);
          }}
        >
          <div className="picker-head">
            <strong>{title ?? label}</strong>
            <button
              type="button"
              className="plain picker-close"
              aria-label={ru.close}
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          <div className="picker-body">{children}</div>
          {footer}
        </div>
      </>
    ) : null,
  };
}

/* ------------------------------------------------------------------ */
/* Calendar grid (used by single day, date range and custom day)       */
/* ------------------------------------------------------------------ */

type CalendarDaysProps = {
  month: string;
  onMonthChange: (month: string) => void;
  from?: string | undefined;
  to?: string | undefined;
  highlight?: { from: string; to: string } | undefined;
  disabled?: ((date: string) => boolean) | undefined;
  onPick: (date: string) => void;
  onHover?: ((date: string | null) => void) | undefined;
  min?: string | undefined;
  max?: string | undefined;
  focusDate?: string | undefined;
};

function CalendarDays({
  month,
  onMonthChange,
  from,
  to,
  highlight,
  disabled,
  onPick,
  onHover,
  min,
  max,
  focusDate,
}: CalendarDaysProps) {
  const isDisabled = (date: string) => !!((min && date < min) || (max && date > max) || disabled?.(date));
  const initial = () => {
    if (focusDate && focusDate.startsWith(month) && !isDisabled(focusDate)) return focusDate;
    if (from && from.startsWith(month) && !isDisabled(from)) return from;
    const days = daysInMonth(month);
    for (let d = 1; d <= days; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      if (!isDisabled(date)) return date;
    }
    return `${month}-01`;
  };
  const [active, setActive] = useState(initial);
  const gridRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(false);

  useEffect(() => {
    if (!active.startsWith(month)) {
      const first = initial();
      setActive(first);
    }
  }, [month]);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${active}"]`)?.focus();
  }, [month, active]);

  const moveFocus = (date: string) => {
    if (isDisabled(date)) return;
    if (date.slice(0, 7) !== month) {
      pendingFocus.current = true;
      setActive(date);
      onMonthChange(date.slice(0, 7));
    } else {
      setActive(date);
      gridRef.current?.querySelector<HTMLElement>(`[data-date="${date}"]`)?.focus();
    }
  };

  const findEnabled = (start: string, step: number, limit = 370) => {
    let date = start;
    for (let i = 0; i < limit; i++) {
      if (!isDisabled(date)) return date;
      date = addDays(date, step);
    }
    return null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const current = target.dataset.date;
    if (!current) return;
    let next: string | null;
    if (event.key === 'ArrowLeft') next = findEnabled(addDays(current, -1), -1);
    else if (event.key === 'ArrowRight') next = findEnabled(addDays(current, 1), 1);
    else if (event.key === 'ArrowUp') next = findEnabled(addDays(current, -7), -7);
    else if (event.key === 'ArrowDown') next = findEnabled(addDays(current, 7), 7);
    else if (event.key === 'Home') next = findEnabled(`${month}-01`, 1);
    else if (event.key === 'End') next = findEnabled(`${month}-${String(daysInMonth(month)).padStart(2, '0')}`, -1);
    else if (event.key === 'PageUp') next = findEnabled(addMonths(current, -1), -1);
    else if (event.key === 'PageDown') next = findEnabled(addMonths(current, 1), 1);
    else return;
    event.preventDefault();
    if (next) moveFocus(next);
  };

  const first = firstWeekday(month);
  const days = daysInMonth(month);
  const cells: Array<string | null> = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ];
  return (
    <>
      <div className="picker-nav">
        <button
          type="button"
          className="plain picker-nav-btn"
          aria-label={ru.pickerPrevYear}
          onClick={() => onMonthChange(addMonths(`${month}-01`, -12).slice(0, 7))}
        >
          «
        </button>
        <button
          type="button"
          className="plain picker-nav-btn"
          aria-label={ru.pickerPrevMonthNav}
          onClick={() => onMonthChange(addMonths(`${month}-01`, -1).slice(0, 7))}
        >
          ‹
        </button>
        <strong className="picker-nav-title" aria-live="polite">
          {formatMonthTitle(`${month}-01`)}
        </strong>
        <button
          type="button"
          className="plain picker-nav-btn"
          aria-label={ru.pickerNextMonthNav}
          onClick={() => onMonthChange(addMonths(`${month}-01`, 1).slice(0, 7))}
        >
          ›
        </button>
        <button
          type="button"
          className="plain picker-nav-btn"
          aria-label={ru.pickerNextYear}
          onClick={() => onMonthChange(addMonths(`${month}-01`, 12).slice(0, 7))}
        >
          »
        </button>
      </div>
      <div className="picker-weekdays" aria-hidden="true">
        {ru.weekdayNames.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div className="picker-days" data-month={month} ref={gridRef} onKeyDown={onKeyDown}>
        {cells.map((date, index) => {
          if (!date) return <span key={'blank-' + index} className="picker-day blank" aria-hidden="true" />;
          const disabledCell = isDisabled(date);
          const selected = !!((from && date === from) || (to && date === to));
          const inRange = !!highlight && date >= highlight.from && date <= highlight.to;
          const classes = [
            'picker-day',
            selected ? 'selected' : '',
            inRange ? 'in-range' : '',
            date === appToday() ? 'today' : '',
            disabledCell ? 'disabled' : '',
            date === active ? 'active' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={date}
              type="button"
              className={classes}
              data-date={date}
              disabled={disabledCell}
              tabIndex={date === active ? 0 : -1}
              aria-pressed={selected || undefined}
              aria-label={formatDayLong(date)}
              data-autofocus={selected || (!from && date === active) ? '' : undefined}
              onClick={() => onPick(date)}
              onMouseEnter={() => onHover?.(date)}
              onFocus={() => onHover?.(date)}
            >
              {Number(date.slice(-2))}
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Single date picker                                                   */
/* ------------------------------------------------------------------ */

export function DatePicker({
  value,
  defaultValue,
  onChange,
  name,
  required,
  disabled,
  min,
  max,
  label,
  ariaLabel,
  align = 'left',
  clearable,
  className = '',
}: {
  value?: string | undefined;
  defaultValue?: string | undefined;
  onChange?: ((date: string) => void) | undefined;
  name?: string | undefined;
  required?: boolean | undefined;
  disabled?: boolean | undefined;
  min?: string | undefined;
  max?: string | undefined;
  label?: string | undefined;
  ariaLabel?: string | undefined;
  align?: Align | undefined;
  clearable?: boolean | undefined;
  className?: string | undefined;
}) {
  const controlled = value !== undefined;
  const [internal, setInternal] = useState(defaultValue ?? '');
  const current = controlled ? value : internal;
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => current?.slice(0, 7) || appToday().slice(0, 7));
  const labelText = ariaLabel ?? label ?? ru.period;
  const text = current ? formatDmy(current) : ru.pickerDate;
  const picker = usePickerPopover({
    children: open ? (
      <DatePickerBody
        current={current}
        min={min}
        max={max}
        viewMonth={viewMonth}
        setViewMonth={setViewMonth}
        onPick={(date) => {
          if (!controlled) setInternal(date);
          onChange?.(date);
          setOpen(false);
        }}
        clearable={clearable}
        onClear={() => {
          if (!controlled) setInternal('');
          onChange?.('');
          setOpen(false);
        }}
      />
    ) : null,
    label: labelText,
    align,
    open,
    setOpen,
    title: labelText,
  });
  const toggle = () => {
    if (disabled) return;
    setViewMonth(current?.slice(0, 7) || appToday().slice(0, 7));
    setOpen(true);
  };
  return (
    <div className={'period-field date-field ' + className} data-date-field={name} ref={picker.wrapRef}>
      {name !== undefined && <input type="hidden" name={name} value={current} />}
      <button
        type="button"
        ref={picker.triggerRef}
        className="period-trigger date-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${labelText}: ${text}${required ? ', ' + ru.dateRequired : ''}`}
        disabled={disabled}
        onClick={toggle}
      >
        <CalendarIcon />
        <span className="period-trigger-text">{text}</span>
      </button>
      {picker.popover}
    </div>
  );
}

function DatePickerBody({
  current,
  min,
  max,
  viewMonth,
  setViewMonth,
  onPick,
  clearable,
  onClear,
}: {
  current: string;
  min?: string | undefined;
  max?: string | undefined;
  viewMonth: string;
  setViewMonth: (month: string) => void;
  onPick: (date: string) => void;
  clearable?: boolean | undefined;
  onClear: () => void;
}) {
  const today = appToday();
  const quick: { key: string; label: string; value: string }[] = [
    { key: 'today', label: ru.pickerToday, value: today },
    { key: 'yesterday', label: ru.pickerYesterday, value: addDays(today, -1) },
    { key: 'tomorrow', label: ru.pickerTomorrow, value: addDays(today, 1) },
  ];
  const allowed = (date: string) => (!min || date >= min) && (!max || date <= max);
  return (
    <>
      <div className="picker-quick">
        {quick.map((item) => (
          <button
            key={item.key}
            type="button"
            className="picker-chip"
            disabled={!allowed(item.value)}
            data-autofocus={current === item.value || (!current && item.key === 'today') ? '' : undefined}
            onClick={() => onPick(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <CalendarDays
        month={viewMonth}
        onMonthChange={setViewMonth}
        from={current}
        to={current}
        min={min}
        max={max}
        focusDate={current || today}
        onPick={onPick}
      />
      {clearable && current && (
        <div className="picker-foot">
          <button type="button" className="plain picker-all-time" onClick={onClear}>
            {ru.pickerClearDate}
          </button>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Single month picker                                                  */
/* ------------------------------------------------------------------ */

export function MonthPicker({
  value,
  onChange,
  label,
  ariaLabel,
  min,
  max,
  disabled,
  required,
  align = 'left',
  className = '',
}: {
  value: string;
  onChange: (month: string) => void;
  label?: string | undefined;
  ariaLabel?: string | undefined;
  min?: string | undefined;
  max?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  align?: Align | undefined;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const current = /^\d{4}-\d{2}$/.test(value) ? value : '';
  const minMonth = min?.slice(0, 7);
  const maxMonth = max?.slice(0, 7);
  const [viewYear, setViewYear] = useState(() => Number((current || appToday()).slice(0, 4)));
  const labelText = ariaLabel ?? label ?? ru.month;
  const display = current ? formatMonthTitle(current + '-01') : ru.pickerMonth;
  const picker = usePickerPopover({
    children: open ? (
      <MonthPickerBody
        value={current}
        viewYear={viewYear}
        setViewYear={setViewYear}
        min={minMonth}
        max={maxMonth}
        onPick={(month) => {
          onChange(month);
          setOpen(false);
        }}
      />
    ) : null,
    label: labelText,
    align,
    open,
    setOpen,
    title: labelText,
  });
  return (
    <div className={'period-field date-field month-field ' + className} ref={picker.wrapRef}>
      <button
        type="button"
        ref={picker.triggerRef}
        className="period-trigger date-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${labelText}: ${display}${required ? ', ' + ru.dateRequired : ''}`}
        disabled={disabled}
        onClick={() => {
          setViewYear(Number((current || appToday()).slice(0, 4)));
          setOpen(true);
        }}
      >
        <CalendarIcon />
        <span className="period-trigger-text">{display}</span>
      </button>
      {picker.popover}
    </div>
  );
}

function MonthPickerBody({
  value,
  viewYear,
  setViewYear,
  min,
  max,
  onPick,
}: {
  value: string;
  viewYear: number;
  setViewYear: (year: number) => void;
  min?: string | undefined;
  max?: string | undefined;
  onPick: (month: string) => void;
}) {
  const today = appToday();
  const todayMonth = today.slice(0, 7);
  const presets = [
    { month: todayMonth, label: ru.presetCurrentMonth },
    { month: addMonths(today, 1).slice(0, 7), label: ru.presetNextMonth },
    { month: addMonths(today, -1).slice(0, 7), label: ru.presetPreviousMonth },
  ];
  const monthRef = useRef<HTMLDivElement>(null);
  const months = Array.from({ length: 12 }, (_, i) => {
    const start = `${viewYear}-${String(i + 1).padStart(2, '0')}-01`;
    const key = start.slice(0, 7);
    return { key, start, disabled: Boolean((min && key < min) || (max && key > max)) };
  });
  const focusKey =
    months.find((month) => month.key === value && !month.disabled)?.key ??
    months.find((month) => month.key === todayMonth && !month.disabled)?.key ??
    months.find((month) => !month.disabled)?.key;
  const prevDisabled = !!min && `${viewYear - 1}-12` < min;
  const nextDisabled = !!max && `${viewYear + 1}-01` > max;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const current = target.dataset.month;
    if (!current) return;
    const index = Number(current.slice(5, 7)) - 1;
    let next: number;
    if (event.key === 'ArrowLeft') next = index - 1;
    else if (event.key === 'ArrowRight') next = index + 1;
    else if (event.key === 'ArrowUp') next = index - 4;
    else if (event.key === 'ArrowDown') next = index + 4;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 11;
    else return;
    event.preventDefault();
    if (next < 0 || next > 11) return;
    monthRef.current
      ?.querySelector<HTMLButtonElement>(`[data-month="${viewYear}-${String(next + 1).padStart(2, '0')}-01"]`)
      ?.focus();
  };
  return (
    <>
      <div className="picker-presets">
        {presets.map(({ month, label }) => (
          <button
            key={month}
            type="button"
            className="picker-chip"
            disabled={Boolean((min && month < min) || (max && month > max))}
            onClick={() => onPick(month)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="picker-nav">
        <button
          type="button"
          className="plain picker-nav-btn"
          aria-label={ru.pickerPrevYear}
          disabled={prevDisabled}
          onClick={() => setViewYear(viewYear - 1)}
        >
          ‹
        </button>
        <strong className="picker-nav-title" aria-live="polite">
          {viewYear}
        </strong>
        <button
          type="button"
          className="plain picker-nav-btn"
          aria-label={ru.pickerNextYear}
          disabled={nextDisabled}
          onClick={() => setViewYear(viewYear + 1)}
        >
          ›
        </button>
      </div>
      <div className="picker-months" data-year={viewYear} ref={monthRef} onKeyDown={onKeyDown}>
        {months.map(({ key, start, disabled }) => (
          <button
            key={key}
            type="button"
            className={['picker-month', key === value ? 'selected' : '', disabled ? 'disabled' : '']
              .filter(Boolean)
              .join(' ')}
            data-month={start}
            disabled={disabled}
            aria-pressed={key === value || undefined}
            aria-label={formatMonthTitle(start)}
            data-autofocus={key === focusKey ? '' : undefined}
            onClick={() => onPick(key)}
          >
            {formatMonth(start, true)}
          </button>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Range period picker                                                  */
/* ------------------------------------------------------------------ */

export function PeriodPicker({
  value,
  onApply,
  onReset,
  canReset,
  showReset = true,
  ariaLabel,
  align = 'left',
  maxMonths,
  allowAllTime,
  allTime,
  allTimeSelected,
  editable,
  placeholder,
  className = '',
}: {
  value: PeriodRange;
  onApply: (value: PeriodRange) => void;
  onReset?: (() => void) | undefined;
  canReset?: boolean | undefined;
  showReset?: boolean | undefined;
  ariaLabel?: string | undefined;
  align?: Align | undefined;
  maxMonths?: number | undefined;
  allowAllTime?: boolean | undefined;
  allTime?: PeriodRange | null | undefined;
  allTimeSelected?: boolean | undefined;
  editable?: boolean | undefined;
  placeholder?: string | undefined;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PeriodRange>(value);
  const [selecting, setSelecting] = useState(false);
  const [hoverValue, setHoverValue] = useState<string | null>(null);
  const [viewYear, setViewYear] = useState(() => Number(value.from.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => value.from.slice(0, 7));
  const [cleared, setCleared] = useState(false);
  const allTimeDisplay = !!(allowAllTime && allTimeSelected);
  const labelText = ariaLabel ?? ru.period;
  const display = allTimeDisplay ? ru.presetAllTime : formatPeriod(value);
  const [text, setText] = useState(display);
  const [textError, setTextError] = useState('');
  useEffect(() => {
    setText(display);
    setTextError('');
  }, [display]);
  const resetView = (range: PeriodRange) => {
    setViewYear(Number(range.from.slice(0, 4)));
    setViewMonth(range.from.slice(0, 7));
  };
  const range = resolvePeriod(draft, maxMonths);
  const canApply = range !== null;
  const applyDraft = () => {
    if (!range) return;
    onApply(range);
    setOpen(false);
  };
  const applyText = () => {
    const parsed = parsePeriodText(text);
    if (!parsed) {
      setTextError(ru.periodInputInvalid);
      return false;
    }
    setTextError('');
    onApply(parsed);
    setOpen(false);
    return true;
  };
  const picker = usePickerPopover({
    children: open ? (
      <PeriodPickerBody
        draft={draft}
        setDraft={setDraft}
        selecting={selecting}
        setSelecting={setSelecting}
        cleared={cleared}
        setCleared={setCleared}
        hoverValue={hoverValue}
        setHoverValue={setHoverValue}
        viewYear={viewYear}
        setViewYear={setViewYear}
        viewMonth={viewMonth}
        setViewMonth={setViewMonth}
        maxMonths={maxMonths}
        onResetView={resetView}
      />
    ) : null,
    label: labelText,
    align,
    open,
    setOpen,
    title: labelText,
    onKeyDown: (event) => {
      if (event.key !== 'Enter' || !canApply) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, .picker-close')) return;
      const picksNew = target.closest(
        '.picker-day:not(.selected), .picker-month:not(.selected), .picker-chip:not([aria-pressed="true"]), .picker-tab[aria-selected="false"], .picker-nav-btn, .picker-whole-year, .picker-all-time:not([aria-pressed="true"])',
      );
      if (picksNew) return;
      event.preventDefault();
      applyDraft();
    },
    footer: open ? (
      <div className="picker-foot">
        {allowAllTime && allTime ? (
          <button
            type="button"
            className="plain picker-all-time"
            aria-pressed={
              allTime && draft.mode === 'dates' && draft.from === allTime.from && draft.to === allTime.to
                ? true
                : undefined
            }
            onClick={() => {
              const next: PeriodRange = { mode: 'dates', from: allTime.from, to: allTime.to };
              setDraft(next);
              setSelecting(false);
              setCleared(false);
              resetView(next);
            }}
          >
            {ru.presetAllTime}
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="picker-apply" disabled={!canApply} onClick={applyDraft}>
          {ru.pickerApply}
        </button>
      </div>
    ) : null,
  });
  return (
    <div
      className={'period-field period-picker ' + (editable ? 'period-editable ' : '') + className}
      ref={picker.wrapRef}
    >
      <div className={'period-control' + (editable ? ' period-control-editable' : '')}>
        {editable ? (
          <>
            <input
              type="text"
              className={'period-input' + (textError ? ' invalid' : '')}
              value={text}
              placeholder={placeholder ?? labelText}
              aria-label={`${labelText}: ${display}`}
              aria-invalid={textError ? true : undefined}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setText(event.target.value);
                setTextError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyText();
                } else if (event.key === 'Escape') {
                  setText(display);
                  setTextError('');
                }
              }}
              onBlur={() => {
                if (text === display) return;
                const parsed = parsePeriodText(text);
                if (!parsed) {
                  setTextError(ru.periodInputInvalid);
                  return;
                }
                setTextError('');
                onApply(parsed);
              }}
            />
            {showReset && canReset && onReset && (
              <button
                type="button"
                className="period-clear"
                aria-label={ru.pickerReset}
                title={ru.pickerReset}
                onClick={(event) => {
                  event.stopPropagation();
                  setText(display);
                  setTextError('');
                  onReset();
                }}
              >
                ×
              </button>
            )}
            <button
              type="button"
              ref={picker.triggerRef}
              className="period-trigger period-icon-trigger"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`${labelText}: ${display}`}
              onClick={() => {
                setText(display);
                setTextError('');
                const next: PeriodRange =
                  allowAllTime && allTimeSelected && allTime
                    ? { mode: 'dates', from: allTime.from, to: allTime.to }
                    : { mode: value.mode, from: value.from, to: value.to };
                setDraft(next);
                setSelecting(false);
                setHoverValue(null);
                setCleared(false);
                resetView(next);
                setOpen(true);
              }}
            >
              <CalendarIcon />
            </button>
            {textError && (
              <small className="period-input-error" role="alert">
                {textError}
              </small>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              ref={picker.triggerRef}
              className="period-trigger"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`${labelText}: ${display}`}
              onClick={() => {
                const next: PeriodRange =
                  allowAllTime && allTimeSelected && allTime
                    ? { mode: 'dates', from: allTime.from, to: allTime.to }
                    : { mode: value.mode, from: value.from, to: value.to };
                setDraft(next);
                setSelecting(false);
                setHoverValue(null);
                setCleared(false);
                resetView(next);
                setOpen(true);
              }}
            >
              <CalendarIcon />
              <span className="period-trigger-text">{display}</span>
            </button>
            {showReset && canReset && onReset && (
              <button
                type="button"
                className="period-clear"
                aria-label={ru.pickerReset}
                title={ru.pickerReset}
                onClick={(event) => {
                  event.stopPropagation();
                  onReset();
                }}
              >
                ×
              </button>
            )}
          </>
        )}
      </div>
      {picker.popover}
    </div>
  );
}

function PeriodPickerBody({
  draft,
  setDraft,
  selecting,
  setSelecting,
  cleared,
  setCleared,
  hoverValue,
  setHoverValue,
  viewYear,
  setViewYear,
  viewMonth,
  setViewMonth,
  maxMonths,
  onResetView,
}: {
  draft: PeriodRange;
  setDraft: (value: PeriodRange) => void;
  selecting: boolean;
  setSelecting: (value: boolean) => void;
  cleared: boolean;
  setCleared: (value: boolean) => void;
  hoverValue: string | null;
  setHoverValue: (value: string | null) => void;
  viewYear: number;
  setViewYear: (year: number) => void;
  viewMonth: string;
  setViewMonth: (month: string) => void;
  maxMonths?: number | undefined;
  onResetView: (value: PeriodRange) => void;
}) {
  const today = appToday();
  const monthRef = useRef<HTMLDivElement>(null);
  const presets: { key: PresetKey; label: string }[] = [
    { key: 'currentMonth', label: ru.presetCurrentMonth },
    { key: 'nextMonth', label: ru.presetNextMonth },
    { key: 'previousMonth', label: ru.presetPreviousMonth },
    { key: 'currentYear', label: ru.presetCurrentYear },
  ];
  const hasSelection = !!draft.from && !!draft.to && isIsoDate(draft.from) && isIsoDate(draft.to);
  const applyPreset = (range: PeriodRange) => {
    setDraft(range);
    setSelecting(false);
    setCleared(false);
    setHoverValue(null);
    onResetView(range);
  };
  const switchMode = (mode: PeriodMode) => {
    if (mode === draft.mode) return;
    setHoverValue(null);
    if (!hasSelection) {
      if (mode === 'dates') setViewMonth(`${viewYear}-${(viewMonth || '-01').slice(5, 7) || '01'}`);
      else setViewYear(Number((viewMonth || `${viewYear}-01`).slice(0, 4)));
      setDraft({ ...draft, mode });
      setCleared(false);
      return;
    }
    if (mode === 'dates') {
      const next: PeriodRange = {
        mode: 'dates',
        from: monthStart(draft.from),
        to: monthEnd(draft.to),
      };
      setDraft(next);
      setSelecting(false);
      setCleared(false);
      onResetView(next);
      return;
    }
    if (isFullMonths(draft.from, draft.to)) {
      const next = canonicalRange('months', draft.from, draft.to);
      setDraft(next);
      setSelecting(false);
      setCleared(false);
      onResetView(next);
    } else {
      setDraft({ mode: 'months', from: '', to: '' });
      setSelecting(false);
      setCleared(true);
      setHoverValue(null);
      setViewYear(Number(viewMonth.slice(0, 4)));
    }
  };

  const preview = (() => {
    if (!hasSelection) return undefined;
    if (!selecting || !hoverValue) return { from: draft.from, to: draft.to };
    return draft.from <= hoverValue ? { from: draft.from, to: hoverValue } : { from: hoverValue, to: draft.from };
  })();

  const limitDisabled = (date: string) =>
    maxMonths !== undefined && selecting && !!draft.from && monthSpan(draft.from, date) > maxMonths;

  const pick = (mode: PeriodMode, date: string) => {
    const completing = !!draft.from && selecting;
    const next = resolvePeriod({ mode, from: completing ? draft.from : date, to: date }, maxMonths);
    if (!next) return;
    setDraft(next);
    setSelecting(!completing);
    setCleared(false);
    setHoverValue(null);
  };

  const onMonthsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const current = target.dataset.month;
    if (!current) return;
    const index = Number(current.slice(5, 7)) - 1;
    let next: number;
    if (event.key === 'ArrowLeft') next = index - 1;
    else if (event.key === 'ArrowRight') next = index + 1;
    else if (event.key === 'ArrowUp') next = index - 4;
    else if (event.key === 'ArrowDown') next = index + 4;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 11;
    else return;
    event.preventDefault();
    if (next < 0 || next > 11) return;
    const button = monthRef.current?.querySelector<HTMLButtonElement>(
      `[data-month="${viewYear}-${String(next + 1).padStart(2, '0')}-01"]`,
    );
    if (button && !button.disabled) button.focus();
  };

  const hint = !hasSelection
    ? cleared
      ? ru.pickerNeedSelection
      : draft.mode === 'months'
        ? ru.pickerHintMonths
        : ru.pickerHintDates
    : selecting
      ? draft.mode === 'months'
        ? ru.pickerHintEndMonths
        : ru.pickerHintEndDates
      : '';

  return (
    <>
      <div className="picker-presets" aria-label={ru.pickerPresets}>
        {presets.map((preset) => {
          const range = presetRange(preset.key, today);
          const active =
            hasSelection && draft.from === range.from && draft.to === range.to && draft.mode === range.mode;
          return (
            <button
              key={preset.key}
              type="button"
              className="picker-chip"
              aria-pressed={active}
              data-autofocus={active ? '' : undefined}
              onClick={() => applyPreset(range)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <div className="picker-tabs" role="tablist" aria-label={ru.pickerModes}>
        {(['months', 'dates'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={draft.mode === mode}
            className="picker-tab"
            onClick={() => switchMode(mode)}
          >
            {mode === 'months' ? ru.pickerMonths : ru.pickerDates}
          </button>
        ))}
      </div>
      {draft.mode === 'months' ? (
        <>
          <div className="picker-nav">
            <button
              type="button"
              className="plain picker-nav-btn"
              aria-label={ru.pickerPrevYear}
              onClick={() => setViewYear(viewYear - 1)}
            >
              ‹
            </button>
            <strong className="picker-nav-title" aria-live="polite">
              {viewYear}
            </strong>
            <button
              type="button"
              className="plain picker-nav-btn"
              aria-label={ru.pickerNextYear}
              onClick={() => setViewYear(viewYear + 1)}
            >
              ›
            </button>
            <button
              type="button"
              className="plain picker-whole-year"
              onClick={() => applyPreset(yearRange(viewYear))}
            >
              {ru.presetWholeYear}
            </button>
          </div>
          <div className="picker-months" data-year={viewYear} ref={monthRef} onKeyDown={onMonthsKeyDown}>
            {Array.from({ length: 12 }, (_, i) => {
              const start = `${viewYear}-${String(i + 1).padStart(2, '0')}-01`;
              const key = start.slice(0, 7);
              const disabledCell = limitDisabled(start);
              const isFrom = hasSelection && key === draft.from.slice(0, 7);
              const isTo = hasSelection && key === draft.to.slice(0, 7);
              const inRange = !!preview && key >= preview.from.slice(0, 7) && key <= preview.to.slice(0, 7);
              const selected = isFrom || isTo;
              const classes = [
                'picker-month',
                selected ? 'selected' : '',
                inRange ? 'in-range' : '',
                disabledCell ? 'disabled' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={key}
                  type="button"
                  className={classes}
                  data-month={start}
                  disabled={disabledCell}
                  aria-pressed={selected || undefined}
                  aria-label={formatMonthTitle(start)}
                  data-autofocus={isFrom ? '' : undefined}
                  onClick={() => pick('months', start)}
                  onMouseEnter={() => selecting && setHoverValue(monthStart(start))}
                  onMouseLeave={() => selecting && setHoverValue(null)}
                  onFocus={() => selecting && setHoverValue(monthStart(start))}
                >
                  {formatMonth(start, true)}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <CalendarDays
          month={viewMonth}
          onMonthChange={setViewMonth}
          from={hasSelection ? draft.from : undefined}
          to={hasSelection ? draft.to : undefined}
          highlight={preview}
          disabled={limitDisabled}
          focusDate={hasSelection ? draft.from : today}
          onPick={(date) => pick('dates', date)}
          onHover={(date) => {
            if (selecting) setHoverValue(date);
          }}
        />
      )}
      {hint && <p className="picker-hint">{hint}</p>}
      {maxMonths !== undefined && (
        <p className="picker-limit">
          {ru.pickerLimit}
          {maxMonths !== MAX_MONTHS ? ` (${maxMonths})` : ''}
        </p>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Horizon picker (1..36 months)                                        */
/* ------------------------------------------------------------------ */

export function HorizonPicker({
  value,
  date,
  onChange,
  ariaLabel,
  align = 'right',
  className = '',
}: {
  value: number;
  date: string;
  onChange: (months: number) => void;
  ariaLabel?: string;
  align?: Align;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => String(clampHorizon(value)));
  const labelText = ariaLabel ?? ru.homeHorizon;
  const parsed = clampHorizon(Number(draft));
  const valid = /^\d+$/.test(draft.trim()) && Number(draft) >= 1 && Number(draft) <= MAX_MONTHS;
  const end = monthEnd(addMonths(monthStart(date), parsed - 1));
  const picker = usePickerPopover({
    children: open ? (
      <>
        <div className="picker-presets">
          {[1, 3, 6, 12].map((n) => (
            <button
              key={n}
              type="button"
              className="picker-chip"
              aria-pressed={Number(draft) === n}
              data-autofocus={Number(draft) === n ? '' : undefined}
              onClick={() => setDraft(String(n))}
            >
              {n} {ru.monthsShort}
            </button>
          ))}
        </div>
        <label className="picker-horizon-field">
          {ru.pickerHorizon}
          <span className="picker-stepper">
            <button
              type="button"
              className="plain"
              aria-label="Меньше"
              disabled={!valid ? false : Number(draft) <= 1}
              onClick={() => setDraft(String(Math.max(1, parsed - 1)))}
            >
              −
            </button>
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              value={draft}
              onChange={(event) => setDraft(event.target.value.replace(/\D/g, '').slice(0, 2))}
              aria-label={ru.pickerHorizon}
            />
            <button
              type="button"
              className="plain"
              aria-label="Больше"
              disabled={!valid ? false : Number(draft) >= MAX_MONTHS}
              onClick={() => setDraft(String(Math.min(MAX_MONTHS, parsed + 1)))}
            >
              +
            </button>
          </span>
        </label>
        <p className="picker-preview">
          {ru.pickerHorizonPreview} {formatDmy(end)} · {formatMonthTitle(monthStart(date))} —{' '}
          {formatMonthTitle(end)}
        </p>
        <p className="picker-hint">{ru.pickerHorizonFrom}</p>
      </>
    ) : null,
    label: labelText,
    align,
    open,
    setOpen,
    title: labelText,
    footer: open ? (
      <div className="picker-foot">
        <span />
        <button
          type="button"
          className="picker-apply"
          disabled={!valid}
          onClick={() => {
            onChange(clampHorizon(Number(draft)));
            setOpen(false);
          }}
        >
          {ru.pickerApply}
        </button>
      </div>
    ) : null,
  });
  return (
    <div className={'period-field horizon-picker ' + className} ref={picker.wrapRef}>
      <button
        type="button"
        ref={picker.triggerRef}
        className="period-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${labelText}: ${value} ${ru.monthsShort}`}
        onClick={() => {
          setDraft(String(clampHorizon(value)));
          setOpen(true);
        }}
      >
        <span className="period-trigger-text">
          {value} {ru.monthsShort}
        </span>
      </button>
      {picker.popover}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Spending horizon picker ("Можно потратить")                         */
/* ------------------------------------------------------------------ */

export type SpendingMode = 'MONTH' | 'THIRTY' | 'SALARY' | 'DATE';
export type SpendingOption = { id: string; date: string; label: string };

export function SpendingHorizonPicker({
  mode,
  custom,
  payId,
  options,
  day,
  ariaLabel,
  onChange,
}: {
  mode: SpendingMode;
  custom: string;
  payId: string;
  options: SpendingOption[];
  day: string;
  ariaLabel?: string;
  onChange: (next: { mode: SpendingMode; custom: string; payId: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftMode, setDraftMode] = useState<SpendingMode>(mode);
  const [draftCustom, setDraftCustom] = useState(custom);
  const [draftPayId, setDraftPayId] = useState(payId);
  const [viewMonth, setViewMonth] = useState(() => (custom || day).slice(0, 7));
  const labelText = ariaLabel ?? ru.horizon;
  const max = monthEnd(addMonths(monthStart(day), MAX_MONTHS - 1));
  const selectedPay = options.find((o) => o.id === payId);
  const through =
    mode === 'MONTH'
      ? monthEnd(day)
      : mode === 'THIRTY'
        ? addDays(day, 29)
        : mode === 'SALARY'
          ? selectedPay?.date
          : custom;
  const display = ru.horizons[mode] + (through ? ' · ' + formatDmy(through) : '');
  const canApply =
    draftMode === 'DATE'
      ? isIsoDate(draftCustom) && draftCustom >= day && draftCustom <= max
      : draftMode === 'SALARY'
        ? !!draftPayId && options.some((o) => o.id === draftPayId)
        : true;
  const picker = usePickerPopover({
    children: open ? (
      <>
        <div className="picker-options">
          {(Object.keys(ru.horizons) as SpendingMode[]).map((key) => (
            <button
              key={key}
              type="button"
              className="picker-option"
              aria-pressed={draftMode === key}
              onClick={() => setDraftMode(key)}
            >
              {ru.horizons[key]}
            </button>
          ))}
        </div>
        {draftMode === 'SALARY' && (
          <div className="picker-salary">
            {options.length > 0 ? (
              <select
                aria-label={ru.nextIncome}
                value={draftPayId}
                onChange={(event) => setDraftPayId(event.target.value)}
              >
                <option value="" disabled>
                  {ru.nextIncome}
                </option>
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <p className="picker-hint">{ru.noSalary}</p>
            )}
          </div>
        )}
        {draftMode === 'DATE' && (
          <>
            <CalendarDays
              month={viewMonth}
              onMonthChange={setViewMonth}
              from={draftCustom}
              to={draftCustom}
              min={day}
              max={max}
              focusDate={draftCustom || day}
              onPick={setDraftCustom}
            />
            <p className="picker-hint">
              {ru.through}: {draftCustom ? formatDmy(draftCustom) : ru.pickerDate}
            </p>
          </>
        )}
        {draftMode !== 'DATE' && draftMode !== 'SALARY' && (
          <p className="picker-hint">
            {ru.through}: {formatDmy(draftMode === 'MONTH' ? monthEnd(day) : addDays(day, 29))}
          </p>
        )}
      </>
    ) : null,
    label: labelText,
    align: 'left',
    open,
    setOpen,
    title: labelText,
    footer: open ? (
      <div className="picker-foot">
        <span />
        <button
          type="button"
          className="picker-apply"
          disabled={!canApply}
          onClick={() => {
            onChange({ mode: draftMode, custom: draftCustom, payId: draftPayId });
            setOpen(false);
          }}
        >
          {ru.pickerApply}
        </button>
      </div>
    ) : null,
  });
  return (
    <div className="period-field spending-picker" ref={picker.wrapRef}>
      <button
        type="button"
        ref={picker.triggerRef}
        className="period-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${labelText}: ${display}`}
        onClick={() => {
          setDraftMode(mode);
          setDraftCustom(custom);
          setDraftPayId(payId);
          setViewMonth((custom || day).slice(0, 7));
          setOpen(true);
        }}
      >
        <CalendarIcon />
        <span className="period-trigger-text">{display}</span>
      </button>
      {picker.popover}
    </div>
  );
}
