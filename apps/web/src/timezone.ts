let timezone = 'Europe/Moscow';

export const timezones = [
  'Europe/Kaliningrad',
  'Europe/Moscow',
  'Europe/Samara',
  'Asia/Yekaterinburg',
  'Asia/Omsk',
  'Asia/Novosibirsk',
  'Asia/Krasnoyarsk',
  'Asia/Irkutsk',
  'Asia/Yakutsk',
  'Asia/Vladivostok',
  'Asia/Magadan',
  'Asia/Kamchatka',
  'UTC',
] as const;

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
