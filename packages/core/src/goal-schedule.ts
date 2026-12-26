import {
  ZERO,
  abs,
  add,
  daysBetween,
  neg,
  sub,
  toDateOnly,
  type AccountId,
  type DateOnly,
  type Kopeks,
  type OperationId,
} from './domain.js';
import { flagsAt, ledger, totals, type LedgerAccount, type Operation } from './index.js';
import { envelopeState, type Envelope } from './envelopes.js';

export type GoalScheduleStatus = 'REACHED' | 'OK' | 'SHORTFALL' | 'INVALID';
export type GoalScheduleReason =
  | 'INVALID_RANGE'
  | 'INVALID_TARGET'
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_CREDIT'
  | 'ACCOUNT_NOT_DEBIT'
  | 'ACCOUNT_ARCHIVED'
  | 'ACCOUNT_NOT_OPENED'
  | 'SAME_ACCOUNT'
  | 'DESTINATION_NOT_SAVINGS'
  | 'INVALID_ANCHOR'
  | 'HORIZON_LIMITED';

export type GoalScheduleBlockerKind = 'PORTFOLIO_GAP' | 'ACCOUNT_SHORTFALL' | 'BELOW_MINIMUM';

export type GoalScheduleBlocker = {
  kind: GoalScheduleBlockerKind;
  date: DateOnly;
  amount: Kopeks;
  operationId: OperationId | null;
  contribution: boolean;
};

export type GoalScheduleLimiting = {
  operationId: OperationId;
  date: DateOnly;
  amount: Kopeks;
  kind: Operation['kind'];
};

export type GoalScheduleContribution = {
  date: DateOnly;
  amount: Kopeks;
  status: 'OK' | 'PROBLEM';
  balanceAfter: Kopeks;
  freeAfter: Kopeks;
  remainingAfter: Kopeks;
  blockers: GoalScheduleBlocker[];
  limiting: GoalScheduleLimiting | null;
  laterDate: DateOnly | null;
  reducedAmount: Kopeks | null;
  slot: number;
  afterOperationId: OperationId | null;
  beforeOperationId: OperationId | null;
};

export type GoalScheduleAnchor =
  { kind: 'DAY_OF_MONTH'; day: number } | { kind: 'AFTER_INCOME'; operationId?: OperationId | null | undefined };

export type GoalSchedulePlanned = {
  date: DateOnly;
  amount: Kopeks;
};

export type GoalScheduleInput = {
  accounts: readonly LedgerAccount[];
  operations: readonly Operation[];
  envelopes?: readonly Envelope[];
  today: DateOnly;
  horizon: DateOnly;
  targetAmount: Kopeks;
  targetDate: DateOnly;
  saved: Kopeks;
  sourceAccountId: AccountId;
  destinationAccountId: AccountId;
  minimum: Kopeks;
  anchor: GoalScheduleAnchor;
  plannedContributions?: readonly GoalSchedulePlanned[];
};

export type GoalScheduleResult = {
  status: GoalScheduleStatus;
  complete: boolean;
  reason: GoalScheduleReason | null;
  today: DateOnly;
  horizon: DateOnly;
  targetDate: DateOnly;
  targetAmount: Kopeks;
  saved: Kopeks;
  planned: Kopeks;
  remaining: Kopeks;
  contributions: GoalScheduleContribution[];
  shortfall: Kopeks;
  achievableDate: DateOnly | null;
  horizonLimited: boolean;
  blockers: GoalScheduleBlocker[];
  limiting: GoalScheduleLimiting | null;
};

const DEBIT_BASES = new Set(['CASH', 'DEBIT', 'SAVINGS', 'DEPOSIT', 'OTHER']);
const BLOCKER_ORDER: readonly GoalScheduleBlockerKind[] = ['PORTFOLIO_GAP', 'ACCOUNT_SHORTFALL', 'BELOW_MINIMUM'];

function result(
  input: GoalScheduleInput,
  status: GoalScheduleStatus,
  reason: GoalScheduleReason | null,
  fields: Partial<GoalScheduleResult> = {},
): GoalScheduleResult {
  return {
    status,
    complete: status !== 'INVALID',
    reason,
    today: input.today,
    horizon: input.horizon,
    targetDate: input.targetDate,
    targetAmount: input.targetAmount,
    saved: input.saved,
    planned: ZERO,
    remaining: ZERO,
    contributions: [],
    shortfall: ZERO,
    achievableDate: status === 'REACHED' ? input.today : null,
    horizonLimited: false,
    blockers: [],
    limiting: null,
    ...fields,
  };
}

function pad(value: number, length: number) {
  return String(value).padStart(length, '0');
}

function extractDay(date: DateOnly) {
  return Number(date.slice(8, 10));
}

function monthlyDates(day: number, from: DateOnly, to: DateOnly) {
  const [startYear = 0, startMonth = 1] = from.split('-').map(Number);
  const dates: DateOnly[] = [];
  let year = startYear;
  let month = startMonth;
  for (let guard = 0; guard < 1200; guard++) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const date = toDateOnly(`${pad(year, 4)}-${pad(month, 2)}-${pad(Math.min(day, lastDay), 2)}`);
    if (date > to) break;
    if (date >= from) dates.push(date);
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return dates;
}

type ResolvedAnchor = {
  day: number;
  first: DateOnly;
  operationId: OperationId | null;
  afterIncome: boolean;
};

function resolveAnchor(input: GoalScheduleInput, operations: readonly Operation[]): ResolvedAnchor | null {
  const { anchor, today } = input;
  if (anchor.kind === 'DAY_OF_MONTH') {
    if (!Number.isInteger(anchor.day) || anchor.day < 1 || anchor.day > 31) return null;
    return { day: anchor.day, first: today, operationId: null, afterIncome: false };
  }
  let income: Operation | undefined;
  if (anchor.operationId) {
    income = operations.find(
      (operation) =>
        operation.id === anchor.operationId &&
        operation.kind === 'INCOME' &&
        !operation.cancelled &&
        operation.due >= today,
    );
  } else {
    income = operations
      .filter((operation) => operation.kind === 'INCOME' && !operation.cancelled && operation.due >= today)
      .sort(
        (a, b) =>
          a.due.localeCompare(b.due) ||
          Number(a.position > b.position) - Number(a.position < b.position) ||
          a.id.localeCompare(b.id),
      )[0];
  }
  if (!income) return null;
  return {
    day: extractDay(income.due),
    first: income.due,
    operationId: income.id,
    afterIncome: true,
  };
}

function activeOn(account: LedgerAccount, date: DateOnly) {
  return account.opening <= date && (!account.archivedOn || date < account.archivedOn);
}

type ContributionSpec = {
  key: string;
  date: DateOnly;
  amount: Kopeks;
  slot: number;
};

type ContributionMetric = { balanceAfter: Kopeks; freeAfter: Kopeks };

type Evaluation = {
  blockers: GoalScheduleBlocker[];
  limiting: GoalScheduleLimiting | null;
  metrics: Map<string, ContributionMetric>;
};

type BaseRow = ReturnType<typeof ledger>['rows'][number];

export function goalSchedule(input: GoalScheduleInput): GoalScheduleResult {
  if (input.horizon < input.today) return result(input, 'INVALID', 'INVALID_RANGE');
  if (input.targetAmount <= ZERO) return result(input, 'INVALID', 'INVALID_TARGET');
  if (input.sourceAccountId === input.destinationAccountId) return result(input, 'INVALID', 'SAME_ACCOUNT');
  const source = input.accounts.find((account) => account.id === input.sourceAccountId);
  const destination = input.accounts.find((account) => account.id === input.destinationAccountId);
  if (!source || !destination) return result(input, 'INVALID', 'ACCOUNT_NOT_FOUND');
  if (source.base === 'CREDIT') return result(input, 'INVALID', 'ACCOUNT_CREDIT');
  if (!DEBIT_BASES.has(source.base) || !DEBIT_BASES.has(destination.base))
    return result(input, 'INVALID', 'ACCOUNT_NOT_DEBIT');
  if (
    (source.archivedOn && source.archivedOn <= input.today) ||
    (destination.archivedOn && destination.archivedOn <= input.today)
  )
    return result(input, 'INVALID', 'ACCOUNT_ARCHIVED');
  if (source.opening > input.today || destination.opening > input.today)
    return result(input, 'INVALID', 'ACCOUNT_NOT_OPENED');
  const resolvedAnchor = resolveAnchor(input, input.operations);
  if (!resolvedAnchor) return result(input, 'INVALID', 'INVALID_ANCHOR');
  const anchor = resolvedAnchor;
  if (!flagsAt(destination.base, destination.typeRules, destination.rules, input.today).savings)
    return result(input, 'INVALID', 'DESTINATION_NOT_SAVINGS');

  const planned = (input.plannedContributions ?? [])
    .filter((item) => item.date <= input.targetDate)
    .reduce((total, item) => add(total, item.amount), ZERO);
  const remaining = sub(sub(input.targetAmount, input.saved), planned);
  if (input.saved >= input.targetAmount || remaining <= ZERO) {
    return result(input, input.saved >= input.targetAmount ? 'REACHED' : 'OK', null, {
      planned,
      remaining: ZERO,
      shortfall: ZERO,
      achievableDate: input.today,
    });
  }

  const allDates = monthlyDates(anchor.day, anchor.first, input.horizon).filter(
    (date) => date >= input.today && activeOn(source, date) && activeOn(destination, date),
  );
  const baseDates = allDates.filter((date) => date <= input.targetDate);
  const extraDates = allDates.filter((date) => date > input.targetDate);

  const base = ledger([...input.accounts], [...input.operations], input.today, input.today);
  const allFutureRows = base.rows.filter(
    (row) => row.included && row.at <= input.horizon && (!row.actual || row.date > input.today),
  );
  const rowsByDate = new Map<string, BaseRow[]>();
  for (const row of allFutureRows) {
    const list = rowsByDate.get(row.at);
    if (list) list.push(row);
    else rowsByDate.set(row.at, [row]);
  }
  const actualRows = base.rows.filter((row) => row.actual && row.date <= input.today);
  const envelopes = input.envelopes ?? [];
  const dates: DateOnly[] = [];
  const span = daysBetween(input.today, input.horizon);
  for (let offset = 0; offset <= span; offset++) {
    dates.push(toDateOnly(new Date(Date.parse(input.today) + offset * 86400000).toISOString().slice(0, 10)));
  }

  function slotFor(date: DateOnly): number {
    const rows = rowsByDate.get(date) ?? [];
    if (anchor.afterIncome) {
      let index = anchor.operationId
        ? rows.findIndex((row) => row.id === anchor.operationId && row.kind === 'INCOME')
        : -1;
      if (index < 0) {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i]!.kind === 'INCOME') {
            index = i;
            break;
          }
        }
      }
      if (index >= 0) return index + 1;
    }
    return rows.length;
  }

  function slotInfo(date: DateOnly, slot: number) {
    const rows = rowsByDate.get(date) ?? [];
    const before = rows[slot];
    const after = slot > 0 ? rows[slot - 1] : undefined;
    return {
      afterOperationId: after ? after.id : null,
      beforeOperationId: before ? before.id : null,
    };
  }

  function evaluate(specs: readonly ContributionSpec[]): Evaluation {
    const balances = new Map(base.accounts.map((account) => [account.id, { ...account }]));
    const envelope = envelopeState(envelopes, input.operations);
    for (const row of actualRows) envelope.apply(row);
    let unassigned = ZERO;
    const metrics = new Map<string, ContributionMetric>();
    let minFree:
      | { operationId: OperationId; date: DateOnly; amount: Kopeks; kind: Operation['kind']; value: Kopeks }
      | undefined;
    let minAccount:
      | { operationId: OperationId; date: DateOnly; amount: Kopeks; kind: Operation['kind']; value: Kopeks }
      | undefined;
    const found = new Map<
      GoalScheduleBlockerKind,
      { blocker: GoalScheduleBlocker; limiting: GoalScheduleLimiting | null }
    >();
    const byDate = new Map<string, Map<number, ContributionSpec[]>>();
    for (const spec of specs) {
      let slots = byDate.get(spec.date);
      if (!slots) {
        slots = new Map();
        byDate.set(spec.date, slots);
      }
      const list = slots.get(spec.slot);
      if (list) list.push(spec);
      else slots.set(spec.slot, [spec]);
    }

    function record(
      kind: GoalScheduleBlockerKind,
      date: DateOnly,
      amount: Kopeks,
      contribution: boolean,
      row: BaseRow | null,
    ) {
      if (found.has(kind)) return;
      const sourceValue = kind === 'ACCOUNT_SHORTFALL' ? minAccount : minFree;
      found.set(kind, {
        blocker: {
          kind,
          date,
          amount,
          operationId: row ? row.id : null,
          contribution,
        },
        limiting: sourceValue
          ? {
              operationId: sourceValue.operationId,
              date: sourceValue.date,
              amount: sourceValue.amount,
              kind: sourceValue.kind,
            }
          : null,
      });
    }

    function observe(date: DateOnly, row: BaseRow | null, contribution: boolean, key?: string) {
      const free = sub(add(totals([...balances.values()], date).free, unassigned), envelope.reserveAt(date));
      const accountBalance = balances.get(input.sourceAccountId)!.balance;
      if (row) {
        const info = { operationId: row.id, date, amount: abs(row.delta), kind: row.kind };
        if (!minFree || free < minFree.value) minFree = { ...info, value: free };
        if (!minAccount || accountBalance < minAccount.value) minAccount = { ...info, value: accountBalance };
      }
      if (free < ZERO) record('PORTFOLIO_GAP', date, neg(free), contribution, row);
      else if (accountBalance < ZERO) record('ACCOUNT_SHORTFALL', date, neg(accountBalance), contribution, row);
      else if (free < input.minimum) record('BELOW_MINIMUM', date, sub(input.minimum, free), contribution, row);
      if (key) metrics.set(key, { balanceAfter: accountBalance, freeAfter: free });
    }

    for (const date of dates) {
      const rows = rowsByDate.get(date) ?? [];
      const insertions = byDate.get(date);
      observe(date, null, false);
      for (let index = 0; index <= rows.length; index++) {
        const pending = insertions?.get(index);
        if (pending) {
          for (const spec of pending) {
            const sourceBalance = balances.get(input.sourceAccountId)!;
            const destinationBalance = balances.get(input.destinationAccountId)!;
            sourceBalance.balance = sub(sourceBalance.balance, spec.amount);
            destinationBalance.balance = add(destinationBalance.balance, spec.amount);
            observe(date, null, true, spec.key);
          }
        }
        if (index === rows.length) break;
        const row = rows[index]!;
        for (const part of row.parts) {
          if (part.accountId) {
            const target = balances.get(part.accountId)!;
            target.balance = add(target.balance, part.delta);
          } else unassigned = add(unassigned, part.delta);
        }
        envelope.apply(row);
        observe(date, row, false);
      }
    }
    const blockers: GoalScheduleBlocker[] = [];
    let limiting: GoalScheduleLimiting | null = null;
    for (const kind of BLOCKER_ORDER) {
      const item = found.get(kind);
      if (!item) continue;
      if (!blockers.length) limiting = item.limiting;
      blockers.push(item.blocker);
    }
    return { blockers, limiting, metrics };
  }

  const count = baseDates.length;
  const baseAmount = count > 0 ? BigInt(remaining) / BigInt(count) : 0n;
  const extra = count > 0 ? BigInt(remaining) % BigInt(count) : 0n;
  const items: { date: DateOnly; amount: Kopeks }[] = [];
  for (const [index, date] of baseDates.entries()) {
    const amount = (baseAmount + (BigInt(index) < extra ? 1n : 0n)) as Kopeks;
    if (amount > ZERO) items.push({ date, amount });
  }

  const accepted: ContributionSpec[] = [];
  const contributions: GoalScheduleContribution[] = [];
  const failed: { contribution: GoalScheduleContribution; spec: ContributionSpec }[] = [];
  let acceptedTotal = ZERO;

  for (const [index, item] of items.entries()) {
    const spec: ContributionSpec = {
      key: String(index),
      date: item.date,
      amount: item.amount,
      slot: slotFor(item.date),
    };
    const evaluation = evaluate([...accepted, spec]);
    const metric = evaluation.metrics.get(spec.key)!;
    const info = slotInfo(spec.date, spec.slot);
    const ok = evaluation.blockers.length === 0;
    if (ok) acceptedTotal = add(acceptedTotal, spec.amount);
    const remainingAfter = sub(sub(sub(input.targetAmount, input.saved), planned), acceptedTotal);
    const contribution: GoalScheduleContribution = {
      date: spec.date,
      amount: spec.amount,
      status: ok ? 'OK' : 'PROBLEM',
      balanceAfter: metric.balanceAfter,
      freeAfter: metric.freeAfter,
      remainingAfter: remainingAfter > ZERO ? remainingAfter : ZERO,
      blockers: evaluation.blockers,
      limiting: evaluation.limiting,
      laterDate: null,
      reducedAmount: null,
      slot: spec.slot,
      ...info,
    };
    if (ok) accepted.push(spec);
    else failed.push({ contribution, spec });
    contributions.push(contribution);
  }

  for (const entry of failed) {
    const { contribution, spec } = entry;
    for (const date of extraDates) {
      const candidate: ContributionSpec = {
        key: 'later',
        date,
        amount: spec.amount,
        slot: slotFor(date),
      };
      if (evaluate([...accepted, candidate]).blockers.length === 0) {
        contribution.laterDate = date;
        break;
      }
    }
    const zero: ContributionSpec = { key: 'reduce', date: spec.date, amount: ZERO, slot: spec.slot };
    if (evaluate([...accepted, zero]).blockers.length === 0) {
      let low = 0n;
      let high = BigInt(spec.amount);
      while (low + 1n < high) {
        const middle = (low + high) / 2n;
        const probe: ContributionSpec = {
          key: 'reduce',
          date: spec.date,
          amount: middle as Kopeks,
          slot: spec.slot,
        };
        if (evaluate([...accepted, probe]).blockers.length === 0) low = middle;
        else high = middle;
      }
      if (low > 0n) contribution.reducedAmount = low as Kopeks;
    }
  }

  const acceptedWithinTarget = contributions
    .filter((item) => item.status === 'OK' && item.date <= input.targetDate)
    .reduce((total, item) => add(total, item.amount), ZERO);
  const shortfallRaw = sub(sub(sub(input.targetAmount, input.saved), planned), acceptedWithinTarget);
  const shortfall = shortfallRaw > ZERO ? shortfallRaw : ZERO;
  let achievableDate: DateOnly | null = null;
  let horizonLimited = false;
  if (shortfall === ZERO) {
    const future = contributions.filter((item) => item.status === 'OK').map((item) => item.date);
    const plannedDates = (input.plannedContributions ?? [])
      .filter((item) => item.date <= input.targetDate)
      .map((item) => item.date);
    const latest = [...future, ...plannedDates].sort().at(-1);
    achievableDate = latest ?? input.today;
  } else {
    let needed = shortfall;
    const extraAccepted = [...accepted];
    for (const date of extraDates) {
      const slot = slotFor(date);
      const full: ContributionSpec = { key: 'extra', date, amount: needed, slot };
      if (evaluate([...extraAccepted, full]).blockers.length === 0) {
        extraAccepted.push(full);
        achievableDate = date;
        break;
      }
      const zero: ContributionSpec = { key: 'extra', date, amount: ZERO, slot };
      if (evaluate([...extraAccepted, zero]).blockers.length !== 0) continue;
      let low = 0n;
      let high = BigInt(needed);
      while (low + 1n < high) {
        const middle = (low + high) / 2n;
        const probe: ContributionSpec = { key: 'extra', date, amount: middle as Kopeks, slot };
        if (evaluate([...extraAccepted, probe]).blockers.length === 0) low = middle;
        else high = middle;
      }
      if (low > 0n) {
        extraAccepted.push({ key: 'extra', date, amount: low as Kopeks, slot });
        needed = sub(needed, low as Kopeks);
      }
    }
    if (achievableDate === null) horizonLimited = true;
  }

  const firstFailed = failed[0]?.contribution;
  return result(input, shortfall === ZERO ? 'OK' : 'SHORTFALL', horizonLimited ? 'HORIZON_LIMITED' : null, {
    planned,
    remaining: remaining > ZERO ? remaining : ZERO,
    contributions,
    shortfall,
    achievableDate,
    horizonLimited,
    blockers: firstFailed?.blockers ?? [],
    limiting: firstFailed?.limiting ?? null,
  });
}
