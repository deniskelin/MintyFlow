import type { calendarRu } from './calendar-ru';

export type View = keyof typeof calendarRu.calViews;

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const weekday = (s: string) => (new Date(s).getUTCDay() + 6) % 7;
export const plus = (date: string, n: number) => iso(new Date(Date.parse(date) + n * 86400000));
export const monday = (s: string) => plus(s, -weekday(s));
export function shift(date: string, view: View, n: number) {
  if (view === 'week' || view === 'day') return plus(date, n * (view === 'week' ? 7 : 1));
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + n * (view === 'year' ? 12 : 1), 1);
  return iso(d);
}
export const compact = (s: string) =>
  new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 })
    .format(Number(s) / 100)
    .replace('-', '−')
    .replace(' тыс.', 'к')
    .replace(' млн', 'м');
