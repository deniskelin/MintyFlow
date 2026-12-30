import { creditAlertValues, notificationCardKey, type NotificationCard } from '@mintyflow/contracts';

export const planSignalTypes = [
  'incomeExpected',
  'incomeLate',
  'amountChanged',
  'dueChanged',
  'planCancelled',
  'seriesEnding',
  'weekendShift',
  'cashGapRecovered',
  'paymentShortfall',
  'lowBalance',
  'negativeBalance',
  'lowFree',
  'credit',
  'creditUsage',
  'creditMinimumChanged',
  'creditStatement',
  'creditInterest',
  'creditPayoffSoon',
  'creditPaid',
] as const;
export type PlanSignalType = (typeof planSignalTypes)[number];
export type CreditReason = (typeof creditAlertValues)[number];
export type PlanFilter = {
  excludedAccountIds?: readonly string[];
  categoryIds?: readonly string[];
  currency?: string;
  minAmount?: bigint;
  maxAmount?: bigint;
};
export type PlanRule = PlanFilter & {
  daysBefore?: number;
  delayDays?: number;
  minDifference?: bigint;
  excludeOwn?: boolean;
  daysAhead?: number;
  threshold?: bigint;
  usagePercent?: number;
  reminders?: readonly { daysBefore: number; time: string }[];
  repeatDays?: number;
};
export type PlanRules = Partial<Record<PlanSignalType, PlanRule>> & {
  creditReasons?: Partial<Record<CreditReason, boolean>>;
};
export type PlanSource = {
  accountId: string | null;
  currency: string;
  amount: bigint;
  categoryIds?: readonly string[];
};
export function matchesPlanFilter(rule: PlanFilter, source: PlanSource) {
  if (source.accountId && rule.excludedAccountIds?.includes(source.accountId)) return false;
  if (rule.categoryIds?.length && !source.categoryIds?.some((id) => rule.categoryIds?.includes(id))) return false;
  if (rule.currency && rule.currency !== source.currency) return false;
  // Суммы без указания валюты относятся только к базовой валюте портфеля.
  if (
    (rule.minAmount !== undefined || rule.maxAmount !== undefined) &&
    source.currency !== (rule.currency ?? 'RUB')
  )
    return false;
  return (
    (rule.minAmount === undefined || source.amount >= rule.minAmount) &&
    (rule.maxAmount === undefined || source.amount <= rule.maxAmount)
  );
}

function days(day: string, date: string) {
  return (Date.parse(date) - Date.parse(day)) / 86400000;
}
export function planReminder(rule: PlanRule, due: string, day: string, time: string, lastDay?: string) {
  const left = days(day, due);
  const repeat = rule.repeatDays ?? 1;
  if (lastDay && (repeat <= 0 || days(lastDay, day) < repeat)) return;
  if (rule.reminders?.length) {
    const reached = rule.reminders.filter(
      (r) =>
        r.daysBefore >= 0 && r.daysBefore <= (rule.daysBefore ?? 14) && r.daysBefore === left && r.time <= time,
    );
    if (!reached.length) return;
  } else if (left > (rule.daysBefore ?? 2)) return;
  return day;
}

export type PlanItem = PlanSource & {
  id: string;
  due: string;
  income: boolean;
  cancelled: boolean;
  remaining: bigint;
  seriesId: string | null;
  last: boolean;
  shiftedFrom: string | null;
  shortfall?: bigint;
};
export type PlanChange = {
  id: string;
  operationId: string;
  own: boolean;
  previousAmount?: bigint;
  previousDue?: string;
  cancelled?: boolean;
};
export type CreditSource = {
  accountId: string;
  limit: bigint;
  debt: bigint;
  minimum: bigint;
  interest: bigint;
  statement: string | null;
  bill: { due: string; remaining: bigint } | null;
  alerts: readonly string[];
};
export type PlanData = {
  portfolioId: string;
  day: string;
  version: number;
  cursor: string;
  items: readonly PlanItem[];
  changes: readonly PlanChange[];
  balances: readonly (PlanSource & { date: string })[];
  free: readonly { date: string; amount: bigint }[];
  credits: readonly CreditSource[];
};
export type PlanState = {
  cursor: string;
  gap: { horizon: number; episode: string } | null;
  credits: Record<string, { minimum: string; hadDebt: boolean; statement: string | null }>;
};
export type PlanSignal = {
  type: PlanSignalType;
  cardKey: string;
  importance: NotificationCard['importance'];
  operationId: string | null;
  accountId: string | null;
  reason: CreditReason | null;
  remaining: bigint | null;
  balance: bigint | null;
  date: string | null;
  assigned: false;
  currency: string;
  seriesId: string | null;
  previousDate: string | null;
  previousAmount: bigint | null;
};
type Active = Pick<PlanSignal, 'cardKey' | 'accountId' | 'operationId'> & { type: string; reason: string | null };
type Detail = Partial<
  Pick<
    PlanSignal,
    'reason' | 'importance' | 'previousDate' | 'previousAmount' | 'operationId' | 'seriesId' | 'remaining'
  >
>;
export function evaluatePlanSignals(
  data: PlanData,
  rules: PlanRules,
  previous?: PlanState,
  active: readonly Active[] = [],
) {
  const { portfolioId, day } = data;
  const episode = day + '-' + data.version;
  const state: PlanState = { cursor: data.cursor, gap: null, credits: {} };
  const current: PlanSignal[] = [];
  const events: PlanSignal[] = [];
  const old = new Map(
    active.map((card) => [
      JSON.stringify([card.type, card.accountId, card.operationId, card.reason]),
      card.cardKey,
    ]),
  );
  function emit(
    type: PlanSignalType,
    source: PlanSource,
    date: string | null,
    detail: Detail = {},
    eventId?: string,
  ) {
    const { accountId, currency, amount } = source;
    const reason = detail.reason ?? null;
    const operationId = detail.operationId ?? null;
    const rule = rules[type] ?? (reason && rules.creditReasons?.[reason] ? {} : undefined);
    if (!rule || !matchesPlanFilter(rule, source)) return;
    const identity = JSON.stringify([type, accountId, operationId, reason]);
    const key = eventId === undefined ? old.get(identity) : undefined;
    const cardKey =
      key ??
      (reason && accountId
        ? notificationCardKey({ kind: 'credit', portfolioId, accountId, reason, episodeId: episode })
        : JSON.stringify([
            'plan',
            portfolioId,
            type === 'incomeLate' ? 'incomeExpected' : type,
            operationId ? null : accountId,
            operationId,
            eventId ?? (operationId ? null : episode),
          ]));
    const target = eventId === undefined ? current : events;
    const balance = ['lowBalance', 'negativeBalance', 'lowFree', 'cashGapRecovered'].includes(type);
    target.push({
      type,
      cardKey,
      accountId,
      operationId,
      reason,
      assigned: false,
      importance: 'normal',
      remaining: balance ? null : amount,
      balance: balance ? amount : null,
      date,
      currency,
      seriesId: null,
      previousAmount: null,
      previousDate: null,
      ...detail,
    });
  }
  const items = new Map(data.items.map((item) => [item.id, item]));
  for (const item of data.items) {
    const { id, due, remaining, seriesId } = item;
    const detail = { operationId: id, seriesId };
    const left = days(day, due);
    const open = { ...item, amount: remaining };
    if (item.cancelled) continue;
    if (item.last && left >= 0 && left <= (rules.seriesEnding?.daysBefore ?? 2))
      emit('seriesEnding', item, due, detail);
    if (remaining <= 0n) continue;
    if (item.income) {
      if (left >= 0 && left <= (rules.incomeExpected?.daysBefore ?? 2)) emit('incomeExpected', open, due, detail);
      if (left < -(rules.incomeLate?.delayDays ?? 0))
        emit('incomeLate', open, due, { ...detail, importance: 'important' });
    }
    if (item.shiftedFrom && left >= 0 && left <= (rules.weekendShift?.daysBefore ?? 2))
      emit('weekendShift', open, due, { ...detail, previousDate: item.shiftedFrom });
    if (item.shortfall && left <= (rules.paymentShortfall?.daysAhead ?? 7))
      emit('paymentShortfall', { ...item, amount: item.shortfall }, due, { ...detail, importance: 'critical' });
  }
  for (const change of data.changes) {
    if (!previous || BigInt(change.id) <= BigInt(previous.cursor)) continue;
    const item = items.get(change.operationId);
    if (!item) continue;
    const detail = { operationId: item.id, seriesId: item.seriesId };
    const allowed = (code: PlanSignalType) => !change.own || rules[code]?.excludeOwn === false;
    if (item.cancelled) {
      if (change.cancelled && allowed('planCancelled')) emit('planCancelled', item, item.due, detail, change.id);
      continue;
    }
    if (item.remaining <= 0n) continue;
    if (change.previousDue && change.previousDue !== item.due && allowed('dueChanged'))
      emit('dueChanged', item, item.due, { ...detail, previousDate: change.previousDue }, change.id);
    if (change.previousAmount !== undefined && allowed('amountChanged')) {
      const diff = change.previousAmount - item.amount;
      const rule = rules.amountChanged;
      if (
        diff !== 0n &&
        (diff < 0n ? -diff : diff) >= (rule?.minDifference ?? 0n) &&
        (!rule?.minDifference || item.currency === (rule.currency ?? 'RUB'))
      )
        emit('amountChanged', item, item.due, { ...detail, previousAmount: change.previousAmount }, change.id);
    }
  }
  for (const type of ['lowBalance', 'negativeBalance', 'lowFree'] as const) {
    const rule = rules[type];
    if (!rule) continue;
    const seen = new Set<string | null>();
    const sources =
      type === 'lowFree' ? data.free.map((row) => ({ ...row, currency: 'RUB', accountId: null })) : data.balances;
    for (const row of sources) {
      if (seen.has(row.accountId) || days(day, row.date) > (rule.daysAhead ?? 7)) continue;
      const threshold = type === 'negativeBalance' ? 0n : rule.threshold;
      if (
        threshold === undefined ||
        row.amount >= threshold ||
        (type !== 'negativeBalance' && row.currency !== (rule.currency ?? 'RUB'))
      )
        continue;
      if (!matchesPlanFilter(rule, row)) continue;
      seen.add(row.accountId);
      emit(type, row, row.date, { importance: type === 'negativeBalance' ? 'critical' : 'important' });
    }
  }
  const horizon = rules.cashGapRecovered?.daysAhead ?? 7;
  if (rules.cashGapRecovered) {
    const prior = previous?.gap?.horizon === horizon ? previous.gap : null;
    const window = data.free.filter((row) => days(day, row.date) <= horizon);
    if (window.some((row) => row.amount < 0n)) state.gap = prior ?? { horizon, episode };
    else if (prior && window.length === horizon + 1)
      emit(
        'cashGapRecovered',
        { accountId: null, currency: 'RUB', amount: window[0]!.amount },
        day,
        {},
        prior.episode,
      );
  }
  for (const credit of data.credits) {
    const { accountId, debt, minimum, statement, interest, limit, bill } = credit;
    const before = previous?.credits[accountId];
    state.credits[accountId] = { hadDebt: debt > 0n, minimum: String(minimum), statement };
    const source = (amount: bigint) => ({ accountId, currency: 'RUB', amount });
    for (const reason of creditAlertValues) {
      if (!credit.alerts.includes(reason) || rules.creditReasons?.[reason] === false) continue;
      emit('credit', source(bill?.remaining ?? debt), bill?.due ?? null, {
        reason,
        remaining: bill?.remaining ?? null,
        importance: reason === 'OVERDUE' || reason === 'BLOCK' ? 'critical' : 'important',
      });
    }
    if (limit > 0n && debt * 100n >= limit * BigInt(rules.creditUsage?.usagePercent ?? 80))
      emit('creditUsage', source(debt), null, { importance: 'important' });
    if (interest > 0n) emit('creditInterest', source(interest), bill?.due ?? null);
    if (
      bill &&
      debt > 0n &&
      bill.remaining >= debt &&
      bill.due >= day &&
      days(day, bill.due) <= (rules.creditPayoffSoon?.daysBefore ?? 2)
    )
      emit('creditPayoffSoon', source(debt), bill.due);
    if (!before) continue;
    if (before.minimum !== String(minimum))
      emit(
        'creditMinimumChanged',
        source(minimum),
        bill?.due ?? null,
        { previousAmount: BigInt(before.minimum) },
        episode,
      );
    if (statement && statement !== before.statement)
      emit('creditStatement', source(debt), statement.slice(0, 10), {}, statement);
    if (before.hadDebt && debt === 0n) emit('creditPaid', source(0n), day, {}, episode);
  }
  const keys = new Set(current.map((s) => s.cardKey));
  const completed = active
    .filter((c) => planSignalTypes.some((t) => t === c.type) && !keys.has(c.cardKey))
    .map((c) => c.cardKey);
  return { current, events, completed, state };
}
