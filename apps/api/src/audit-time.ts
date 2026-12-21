const DAY_MS = 86_400_000;

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timezone: string) {
  let formatter = partsFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      era: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    partsFormatters.set(timezone, formatter);
  }
  return formatter;
}

function zonedParts(date: Date, timezone: string): ZonedParts {
  const values: Record<string, number> = {};
  let era = 'AD';
  for (const part of partsFormatter(timezone).formatToParts(date)) {
    if (part.type === 'era') era = part.value;
    if (
      part.type === 'year' ||
      part.type === 'month' ||
      part.type === 'day' ||
      part.type === 'hour' ||
      part.type === 'minute' ||
      part.type === 'second'
    ) {
      values[part.type] = Number(part.value);
    }
  }
  // Intl без эры отдаёт год 1 и для 1 г. н. э., и для 1 г. до н. э.; приводим к астрономическому году.
  const year = era === 'BC' ? 1 - values.year! : values.year!;
  return {
    year,
    month: values.month!,
    day: values.day!,
    hour: values.hour!,
    minute: values.minute!,
    second: values.second!,
  };
}

/** Нормализует сохранённый часовой пояс пользователя; при пустом или неизвестном значении — UTC. */
export function auditTimezone(value: string | null | undefined): string {
  if (typeof value !== 'string') return 'UTC';
  const timezone = value.trim();
  if (!timezone || timezone.length > 64 || !/^[A-Za-z0-9_+./-]+$/.test(timezone)) return 'UTC';
  try {
    partsFormatter(timezone).format(new Date(0));
    return timezone;
  } catch {
    return 'UTC';
  }
}

function utcTimestamp(year: number, month: number, day: number, hour = 0, minute = 0, second = 0) {
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  value.setUTCHours(hour, minute, second, 0);
  return value.getTime();
}

function utcMidnight(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError('Invalid date: ' + date);
  const value = utcTimestamp(Number(match[1]), Number(match[2]), Number(match[3]));
  if (!Number.isFinite(value) || new Date(value).toISOString().slice(0, 10) !== date) {
    throw new RangeError('Invalid date: ' + date);
  }
  return value;
}

/** Календарная дата YYYY-MM-DD в указанном часовом поясе. */
export function localDateIn(date: Date, timezone: string): string {
  const parts = zonedParts(date, timezone);
  return [
    String(parts.year).padStart(4, '0'),
    String(parts.month).padStart(2, '0'),
    String(parts.day).padStart(2, '0'),
  ].join('-');
}

/** Следующая календарная дата для строки YYYY-MM-DD. */
export function nextDateOnly(date: string): string {
  return new Date(utcMidnight(date) + DAY_MS).toISOString().slice(0, 10);
}

function timezoneOffsetMs(date: Date, timezone: string) {
  const parts = zonedParts(date, timezone);
  const asUtc = utcTimestamp(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function localDayStart(target: number, timezone: string): Date {
  const offsets = [
    timezoneOffsetMs(new Date(target - 2 * DAY_MS), timezone),
    timezoneOffsetMs(new Date(target), timezone),
    timezoneOffsetMs(new Date(target + 2 * DAY_MS), timezone),
  ];
  const candidates = [...new Set(offsets)].map((offset) => target - offset).sort((a, b) => a - b);
  for (const candidate of candidates) {
    const parts = zonedParts(new Date(candidate), timezone);
    const local = utcTimestamp(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
    if (local >= target) return new Date(candidate);
  }
  return new Date(target - timezoneOffsetMs(new Date(target), timezone));
}

/**
 * Момент UTC, соответствующий началу локальных суток YYYY-MM-DD в часовом поясе.
 * Учитывает DST, отрицательные смещения и пропуск полуночи при переводе часов:
 * в таком случае возвращается первый существующий момент этих локальных суток.
 */
export function startOfLocalDay(date: string, timezone: string): Date {
  return localDayStart(utcMidnight(date), timezone);
}

/** Момент UTC, соответствующий началу следующего дня после YYYY-MM-DD в часовом поясе. */
export function startOfNextLocalDay(date: string, timezone: string): Date {
  return localDayStart(utcMidnight(date) + DAY_MS, timezone);
}

/** Диапазон дат (в часовом поясе) по минимальному и максимальному моменту событий. */
export function auditRangeFromBounds(
  min: Date | null | undefined,
  max: Date | null | undefined,
  timezone: string,
): { from: string; to: string } | null {
  if (!min || !max) return null;
  return { from: localDateIn(min, timezone), to: localDateIn(max, timezone) };
}
