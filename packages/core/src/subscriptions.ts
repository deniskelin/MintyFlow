import { kopeks, plusDays, toDateOnly, type DateOnly, type Kopeks } from './domain.js';

export const subscriptionActions = ['CREATE', 'UPDATE', 'LINK'] as const;
export type SubscriptionAction = (typeof subscriptionActions)[number];

export const subscriptionReasons = [
  'monthly',
  'same-account',
  'similar-description',
  'price-change',
  'end-of-month',
  'weekend-shift',
  'existing-series',
] as const;
export type SubscriptionReason = (typeof subscriptionReasons)[number];

export type SubscriptionWeekend = 'KEEP' | 'NEXT' | 'PREVIOUS';

export type SubscriptionAccountInfo = {
  id: string;
  name: string;
  archived?: boolean;
};

export type SubscriptionCategoryInfo = {
  id: string;
  name: string;
};

export type SubscriptionSeriesInfo = {
  id: string;
  portfolioId: string;
  name: string;
  kind: string;
  amount: Kopeks;
  accountId: string | null;
  categoryId: string | null;
  paused: boolean;
};

export type SubscriptionExpense = {
  id: string;
  paymentId: string;
  portfolioId: string;
  accountId: string | null;
  categoryId: string | null;
  name: string;
  comment?: string;
  amount: Kopeks;
  date: DateOnly;
  kind: string;
  group?: string | null;
  transfer?: string | null;
  sourceId?: string | null;
  creditKey?: string | null;
};

export type SubscriptionSource = {
  operationId: string;
  paymentId: string;
  date: DateOnly;
  amount: Kopeks;
  accountId: string;
  name: string;
};

export type SubscriptionSchedule = {
  unit: 'MONTH' | 'END';
  start: DateOnly;
  day: number | null;
  weekend: SubscriptionWeekend;
};

export type SubscriptionSuggestion = {
  key: string;
  action: SubscriptionAction;
  name: string;
  accountId: string;
  accountName: string;
  categoryId: string | null;
  categoryName: string | null;
  sources: SubscriptionSource[];
  nextDate: DateOnly;
  previousPrice: Kopeks;
  currentPrice: Kopeks;
  priceChange: Kopeks;
  yearlyEstimate: Kopeks;
  confidence: number;
  reasons: SubscriptionReason[];
  schedule: SubscriptionSchedule;
  existingSeriesId: string | null;
  existingSeriesAmount: Kopeks | null;
  existingSeriesPaused: boolean;
};

export type DetectSubscriptionsInput = {
  portfolioId: string;
  expenses: readonly SubscriptionExpense[];
  accounts: readonly SubscriptionAccountInfo[];
  categories: readonly SubscriptionCategoryInfo[];
  series: readonly SubscriptionSeriesInfo[];
  today?: DateOnly;
};

type Pattern = { endOfMonth: boolean; day: number; weekend: SubscriptionWeekend };

const MIN_GAP_DAYS = 24;
const MAX_GAP_DAYS = 36;
const MAX_SPREAD_PERCENT = 135;

export function normalizeVendor(value: string) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

function parts(date: DateOnly) {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

function lastDay(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isoDate(year: number, month: number, day: number): DateOnly {
  return toDateOnly(
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  );
}

function weekday(date: DateOnly) {
  return new Date(date + 'T00:00:00Z').getUTCDay() || 7;
}

function nominalDate(year: number, month: number, pattern: Pattern): DateOnly {
  const last = lastDay(year, month);
  const day = pattern.endOfMonth ? last : Math.min(pattern.day, last);
  return isoDate(year, month, day);
}

function shiftedDate(date: DateOnly, weekend: SubscriptionWeekend): DateOnly {
  if (weekend === 'KEEP') return date;
  let current = date;
  for (let step = 0; step < 14 && weekday(current) > 5; step += 1) {
    current = plusDays(current, weekend === 'NEXT' ? 1 : -1);
  }
  return current;
}

function nextMonth(year: number, month: number) {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

function previousMonth(year: number, month: number) {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

function gapDays(a: DateOnly, b: DateOnly) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

function inferPattern(events: readonly SubscriptionExpense[]) {
  const months = events.map((event) => parts(event.date));
  let best: { pattern: Pattern; score: number } | undefined;
  const consider = (pattern: Pattern) => {
    let score = 0;
    for (const [index, event] of events.entries()) {
      const { year, month } = months[index]!;
      const matchesSameMonth = shiftedDate(nominalDate(year, month, pattern), pattern.weekend) === event.date;
      const previous = previousMonth(year, month);
      const matchesPreviousMonth =
        pattern.endOfMonth &&
        shiftedDate(nominalDate(previous.year, previous.month, pattern), pattern.weekend) === event.date;
      if (matchesSameMonth || matchesPreviousMonth) score += 1;
    }
    if (!best || better({ pattern, score }, best, events)) best = { pattern, score };
  };
  for (const weekend of ['KEEP', 'NEXT', 'PREVIOUS'] as const) {
    for (let day = 1; day <= 31; day += 1) consider({ endOfMonth: false, day, weekend });
    consider({ endOfMonth: true, day: 31, weekend });
  }
  return best!;
}

function better(
  left: { pattern: Pattern; score: number },
  right: { pattern: Pattern; score: number },
  events: readonly SubscriptionExpense[],
) {
  if (left.score !== right.score) return left.score > right.score;
  const weekendRank = (value: SubscriptionWeekend) => (value === 'KEEP' ? 0 : value === 'NEXT' ? 1 : 2);
  const leftWeekend = weekendRank(left.pattern.weekend);
  const rightWeekend = weekendRank(right.pattern.weekend);
  if (leftWeekend !== rightWeekend) return leftWeekend < rightWeekend;
  if (left.pattern.endOfMonth !== right.pattern.endOfMonth) return left.pattern.endOfMonth;
  const targetDay = Number(events.at(-1)!.date.slice(8, 10));
  return Math.abs(left.pattern.day - targetDay) < Math.abs(right.pattern.day - targetDay);
}

function nextExpected(pattern: Pattern, latest: DateOnly, today: DateOnly | undefined) {
  let { year, month } = parts(latest);
  const threshold = today && today > latest ? today : latest;
  for (let step = 0; step < 2400; step += 1) {
    ({ year, month } = nextMonth(year, month));
    const start = nominalDate(year, month, pattern);
    const actual = shiftedDate(start, pattern.weekend);
    if (actual > threshold) return { start, nextDate: actual };
  }
  throw new RangeError('subscription-date');
}

function eligible(
  event: SubscriptionExpense,
  portfolioId: string,
  accounts: ReadonlyMap<string, SubscriptionAccountInfo>,
) {
  if (event.portfolioId !== portfolioId) return false;
  if (event.kind !== 'EXPENSE') return false;
  if (event.group || event.transfer || event.sourceId || event.creditKey) return false;
  if (!event.accountId || event.amount <= 0n) return false;
  if (accounts.get(event.accountId)?.archived) return false;
  return true;
}

function amountSpreadAccepted(events: readonly SubscriptionExpense[]) {
  let low = events[0]!.amount;
  let high = low;
  for (const event of events) {
    if (event.amount < low) low = event.amount;
    if (event.amount > high) high = event.amount;
  }
  return high * 100n <= low * BigInt(MAX_SPREAD_PERCENT);
}

function priceChange(events: readonly SubscriptionExpense[]) {
  const current = events.at(-1)!.amount;
  let previous = current;
  for (let index = events.length - 2; index >= 0; index -= 1) {
    const value = events[index]!.amount;
    if (value !== current) {
      previous = value;
      break;
    }
  }
  return { previous, current, change: kopeks(current - previous) };
}

export function detectSubscriptions(input: DetectSubscriptionsInput): SubscriptionSuggestion[] {
  const accounts = new Map(input.accounts.map((account) => [account.id, account]));
  const categories = new Map(input.categories.map((category) => [category.id, category]));
  const groups = new Map<string, SubscriptionExpense[]>();
  for (const event of input.expenses) {
    if (!eligible(event, input.portfolioId, accounts)) continue;
    const vendor = normalizeVendor(event.name) || (event.categoryId ? `category:${event.categoryId}` : '');
    if (!vendor) continue;
    const key = `${event.portfolioId}|${event.accountId}|${vendor}`;
    const list = groups.get(key);
    if (list) list.push(event);
    else groups.set(key, [event]);
  }
  const series = [...input.series]
    .filter((item) => item.portfolioId === input.portfolioId && item.kind === 'EXPENSE')
    .sort((a, b) => a.id.localeCompare(b.id));
  const suggestions: SubscriptionSuggestion[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort(
      (a, b) => a.date.localeCompare(b.date) || a.paymentId.localeCompare(b.paymentId),
    );
    const runs: SubscriptionExpense[][] = [];
    let current: SubscriptionExpense[] = [];
    for (const event of sorted) {
      const previous = current.at(-1);
      if (previous) {
        const gap = gapDays(previous.date, event.date);
        if (gap >= MIN_GAP_DAYS && gap <= MAX_GAP_DAYS) {
          current.push(event);
          continue;
        }
        if (current.length >= 3) runs.push(current);
      }
      current = [event];
    }
    if (current.length >= 3) runs.push(current);
    for (const run of runs) {
      if (!amountSpreadAccepted(run)) continue;
      const latest = run.at(-1)!;
      const account = accounts.get(latest.accountId!)!;
      const category = latest.categoryId ? categories.get(latest.categoryId) : undefined;
      const vendor = normalizeVendor(latest.name) || (latest.categoryId ? `category:${latest.categoryId}` : '');
      const { pattern, score } = inferPattern(run);
      const { start, nextDate } = nextExpected(pattern, latest.date, input.today);
      const prices = priceChange(run);
      const matched =
        series.find((item) => normalizeVendor(item.name) === vendor && item.accountId === latest.accountId) ??
        series.find((item) => normalizeVendor(item.name) === vendor && item.accountId === null);
      const action: SubscriptionAction = !matched
        ? 'CREATE'
        : matched.amount === prices.current
          ? 'LINK'
          : 'UPDATE';
      const reasons: SubscriptionReason[] = ['monthly', 'same-account', 'similar-description'];
      if (prices.change !== 0n) reasons.push('price-change');
      if (pattern.endOfMonth) reasons.push('end-of-month');
      if (pattern.weekend !== 'KEEP') reasons.push('weekend-shift');
      if (matched) reasons.push('existing-series');
      let low = run[0]!.amount;
      let high = low;
      for (const event of run) {
        if (event.amount < low) low = event.amount;
        if (event.amount > high) high = event.amount;
      }
      const spreadBonus = high * 100n <= low * 110n ? 10 : 5;
      const confidence = Math.min(
        95,
        45 + Math.floor((score * 30) / run.length) + spreadBonus + Math.min(run.length, 5) * 3,
      );
      const key = [
        input.portfolioId,
        latest.accountId,
        vendor,
        ...run.map((event) => `${event.date}:${event.amount}:${event.id}:${event.paymentId}`),
      ].join('|');
      suggestions.push({
        key,
        action,
        name: latest.name.trim().replace(/\s+/gu, ' ') || category?.name || account.name,
        accountId: account.id,
        accountName: account.name,
        categoryId: latest.categoryId ?? null,
        categoryName: category?.name ?? null,
        sources: run.map((event) => ({
          operationId: event.id,
          paymentId: event.paymentId,
          date: event.date,
          amount: event.amount,
          accountId: event.accountId!,
          name: event.name.trim(),
        })),
        nextDate,
        previousPrice: prices.previous,
        currentPrice: prices.current,
        priceChange: prices.change,
        yearlyEstimate: kopeks(prices.current * 12n),
        confidence,
        reasons,
        schedule: {
          unit: pattern.endOfMonth ? 'END' : 'MONTH',
          start,
          day: pattern.endOfMonth ? null : pattern.day,
          weekend: pattern.weekend,
        },
        existingSeriesId: matched?.id ?? null,
        existingSeriesAmount: matched?.amount ?? null,
        existingSeriesPaused: matched?.paused ?? false,
      });
    }
  }
  return suggestions.sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.key.localeCompare(b.key));
}
