import { ru } from './ru';

let timezone = 'Europe/Moscow';

export type TimezoneGroup = {
  label: string;
  options: { value: string; label: string }[];
};

const russianTimezones = Object.entries(ru.timezoneCities);
const fallbackTimezones = [...russianTimezones.map(([zone]) => zone), 'UTC'];

function supportedTimezones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  try {
    const values = intl.supportedValuesOf?.('timeZone');
    if (values?.length) return values;
  } catch {
    /* Движок без Intl.supportedValuesOf. */
  }
  return fallbackTimezones;
}

function offsetLabel(timeZone: string, now: Date) {
  try {
    const raw = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(now)
      .find((part) => part.type === 'timeZoneName')?.value;
    const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(raw ?? '');
    if (!match) return '';
    if (!match[1]) return 'UTC+00:00';
    return `UTC${match[1]}${(match[2] ?? '').padStart(2, '0')}:${match[3] ?? '00'}`;
  } catch {
    return '';
  }
}

function optionLabel(value: string, name: string, now: Date) {
  const offset = offsetLabel(value, now);
  return offset ? `${name} (${offset})` : name;
}

let cached: { day: string; current: string; groups: TimezoneGroup[] } | undefined;

export function timezoneGroups(current: string): TimezoneGroup[] {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  if (cached?.day === day && cached.current === current) return cached.groups;

  const russianIds = new Set(russianTimezones.map(([zone]) => zone));
  const others = new Set(supportedTimezones().filter((zone) => !russianIds.has(zone)));
  if (current && !russianIds.has(current) && !others.has(current)) others.add(current);

  const groups: TimezoneGroup[] = [
    {
      label: ru.timezoneRussia,
      options: russianTimezones.map(([value, name]) => ({
        value,
        label: optionLabel(value, name, now),
      })),
    },
    {
      label: ru.timezoneOther,
      options: [...others]
        .sort((a, b) => a.localeCompare(b, 'en'))
        .map((value) => ({
          value,
          label: optionLabel(value, value, now),
        })),
    },
  ];
  cached = { day, current, groups };
  return groups;
}

export function setUserTimezone(value: string | null | undefined) {
  if (!value) return;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value }).format(new Date());
    timezone = value;
  } catch {
    /* Некорректный пояс из старого ответа не ломает интерфейс. */
  }
}

export function userTimezone() {
  return timezone;
}

export function today(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function formatDateTime(value: string | Date, options: Intl.DateTimeFormatOptions = {}) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', { timeZone: timezone, ...options });
}
