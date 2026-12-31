import { localDateIn } from './audit-time.js';

export type DigestSchedule = {
  frequency: 'daily' | 'weekly' | 'monthly';
  time: string;
  day?: number | null;
};

const dayMs = 86_400_000;

export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}

function scheduledDate(date: string, { frequency, day }: DigestSchedule, step: number) {
  if (frequency === 'daily') return shiftDate(date, step);
  if (!day || !Number.isInteger(day) || day < 1 || day > (frequency === 'weekly' ? 7 : 31))
    throw new RangeError('Invalid digest day');
  const current = new Date(date);
  if (frequency === 'weekly') {
    const weekday = current.getUTCDay() || 7;
    return shiftDate(date, step * 7 - ((weekday - day + 7) % 7));
  }
  current.setUTCMonth(current.getUTCMonth() + step + 1, 0);
  current.setUTCDate(Math.min(day, current.getUTCDate()));
  return current.toISOString().slice(0, 10);
}

// Смещения по обе стороны перехода дают оба вхождения повторяющейся минуты.
// В разрыве между ними ищем первую существующую минуту после перевода часов.
function instant(date: string, time: string, timezone: string) {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const wall = (ms: number) => {
    const parts = format.formatToParts(ms);
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'));
  };
  const target = Date.parse(date + 'T' + time + 'Z');
  const candidates = [target - dayMs, target + dayMs].map((ms) => target + ms - wall(ms)).sort((a, b) => a - b);
  for (const ms of candidates) if (wall(ms) === target) return new Date(ms);
  let [low, high] = [candidates[0]!, candidates[1]!];
  while (high - low > 60_000) {
    const mid = low + Math.floor((high - low) / 120_000) * 60_000;
    if (wall(mid) < target) low = mid;
    else high = mid;
  }
  return new Date(high);
}

/** Последний наступивший срок. Факты относятся к завершённым местным дням [from, date). */
export function digestInterval(schedule: DigestSchedule, timezone: string, now: Date) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) throw new RangeError('Invalid digest time');
  const today = localDateIn(now, timezone);
  const at = (step: number) => scheduledDate(today, schedule, step);
  const slot = instant(at(0), schedule.time, timezone);
  const step = slot > now ? -1 : 0;
  const date = at(step);
  return {
    from: at(step - 1),
    date,
    scheduledAt: step === 0 ? slot : instant(date, schedule.time, timezone),
    nextAt: step === 0 ? instant(at(1), schedule.time, timezone) : slot,
  };
}

export type DigestInterval = ReturnType<typeof digestInterval>;
