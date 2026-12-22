import type { Calendar } from './recurrence.js';
import { toDateOnly } from './domain.js';
// Исключения из пятидневки. Источники и границы применения приведены в docs/features/recurring-operations.md.
function year(prefix: string, off: string, working: string[] = []): Calendar[string] {
  return {
    off: off.split(' ').map((d) => toDateOnly(prefix + '-' + d)),
    working: working.map((d) => toDateOnly(prefix + '-' + d)),
  };
}
export const calendarVersion = 1;
export function russianCalendar(version: number): Calendar {
  const calendar: Calendar = {
    2026: year(
      '2026',
      '01-01 01-02 01-03 01-04 01-05 01-06 01-07 01-08 01-09 02-23 03-09 05-01 05-11 06-12 11-04 12-31',
    ),
  };
  if (version >= 1)
    calendar[2027] = year(
      '2027',
      '01-01 01-02 01-03 01-04 01-05 01-06 01-07 01-08 02-22 02-23 03-08 05-03 05-10 06-14 11-04 11-05 12-31',
      ['02-20'],
    );
  return calendar;
}
