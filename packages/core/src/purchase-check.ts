import {
  ZERO,
  abs,
  add,
  daysBetween,
  neg,
  operationId,
  plusDays,
  sub,
  type AccountId,
  type DateOnly,
  type Kopeks,
  type OperationId,
} from './domain.js';
import {
  ledger,
  progress,
  signed,
  totals,
  type Base,
  type LedgerAccount,
  type Operation,
  type OperationKind,
} from './index.js';
import { envelopeState, type Envelope } from './envelopes.js';

export type PurchaseCheckStatus = 'OK' | 'BLOCKED' | 'INCOMPLETE' | 'INVALID';
export type PurchaseCheckReason =
  | 'INVALID_RANGE'
  | 'INVALID_PRICE'
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_CREDIT'
  | 'ACCOUNT_NOT_DEBIT'
  | 'ACCOUNT_ARCHIVED'
  | 'ACCOUNT_NOT_OPENED'
  | 'INCOMPLETE'
  | 'NO_SUITABLE_DATE';
export type PurchaseBlockerKind = 'PORTFOLIO_GAP' | 'ACCOUNT_SHORTFALL' | 'BELOW_MINIMUM';
export type PurchaseIssueReason =
  'MISSING_ACCOUNT' | 'UNKNOWN_ACCOUNT' | 'ARCHIVED_ACCOUNT' | 'MISSING_PAYMENT_ACCOUNT';

export type PurchaseCondition = {
  operationId: OperationId;
  kind: OperationKind;
  date: DateOnly;
};

export type PurchaseBlocker = {
  kind: PurchaseBlockerKind;
  date: DateOnly;
  amount: Kopeks;
  operationId: OperationId | null;
  purchase: boolean;
};

export type PurchaseIssue = {
  operationId: OperationId;
  reason: PurchaseIssueReason;
};

export type PurchaseLimiting = {
  operationId: OperationId;
  date: DateOnly;
  amount: Kopeks;
  kind: OperationKind;
};

export type PurchaseEvaluation = {
  date: DateOnly;
  slot: number;
  beforeOperationId: OperationId | null;
  afterOperationId: OperationId | null;
  available: boolean;
  balanceAfter: Kopeks;
  low: Kopeks;
  lowDate: DateOnly;
  accountLow: Kopeks;
  accountLowDate: DateOnly;
  blockers: PurchaseBlocker[];
  condition: PurchaseCondition | null;
  limiting: PurchaseLimiting | null;
};

export type PurchaseCheckResult = {
  status: PurchaseCheckStatus;
  complete: boolean;
  price: Kopeks;
  accountId: AccountId;
  categoryId: string | null;
  today: DateOnly;
  through: DateOnly;
  minimum: Kopeks;
  reason: PurchaseCheckReason | null;
  issues: PurchaseIssue[];
  nearest: PurchaseEvaluation | null;
  requested: PurchaseEvaluation | null;
  earlier: PurchaseEvaluation | null;
  blockers: PurchaseBlocker[];
  limiting: PurchaseLimiting | null;
  condition: PurchaseCondition | null;
};

export type PurchaseCheckInput = {
  accounts: readonly LedgerAccount[];
  operations: readonly Operation[];
  envelopes?: readonly Envelope[];
  today: DateOnly;
  through: DateOnly;
  minimum: Kopeks;
  price: Kopeks;
  accountId: AccountId;
  categoryId?: string | null;
  date?: DateOnly;
  before?: OperationId | undefined;
};

const DEBIT_BASES: ReadonlySet<Base> = new Set(['CASH', 'DEBIT', 'SAVINGS', 'DEPOSIT', 'OTHER']);
const INFLOW_KINDS: ReadonlySet<OperationKind> = new Set(['INCOME', 'TRANSFER_IN', 'REFUND', 'ADJUST_UP']);
const BLOCKER_ORDER: readonly PurchaseBlockerKind[] = ['PORTFOLIO_GAP', 'ACCOUNT_SHORTFALL', 'BELOW_MINIMUM'];
const SYNTHETIC_PURCHASE_ID = operationId('__purchase_check__');

function result(
  input: PurchaseCheckInput,
  status: PurchaseCheckStatus,
  reason: PurchaseCheckReason | null,
  fields: Partial<PurchaseCheckResult> = {},
): PurchaseCheckResult {
  return {
    status,
    complete: status !== 'INCOMPLETE',
    price: input.price,
    accountId: input.accountId,
    categoryId: input.categoryId ?? null,
    today: input.today,
    through: input.through,
    minimum: input.minimum,
    reason,
    issues: [],
    nearest: null,
    requested: null,
    earlier: null,
    blockers: [],
    limiting: null,
    condition: null,
    ...fields,
  };
}

function collectIssues(
  accounts: readonly LedgerAccount[],
  operations: readonly Operation[],
  today: DateOnly,
  through: DateOnly,
): PurchaseIssue[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const issues = new Map<string, PurchaseIssue>();
  const add = (operationId: OperationId, reason: PurchaseIssueReason) => {
    const key = operationId + ':' + reason;
    if (!issues.has(key)) issues.set(key, { operationId, reason });
  };
  for (const operation of operations) {
    for (const payment of operation.payments) {
      if (payment.date > through) continue;
      if (!payment.accountId) {
        add(operation.id, 'MISSING_PAYMENT_ACCOUNT');
        continue;
      }
      const account = byId.get(payment.accountId);
      if (!account) {
        add(operation.id, 'UNKNOWN_ACCOUNT');
        continue;
      }
      if (account.archivedOn && payment.date >= account.archivedOn) add(operation.id, 'ARCHIVED_ACCOUNT');
    }
    const { outstanding } = progress(operation);
    if (!outstanding) continue;
    const at = operation.due < today ? today : operation.due;
    if (at > through) continue;
    if (!operation.accountId) {
      const positive = signed(operation.kind, outstanding) > ZERO;
      if (operation.due < today && positive && !operation.group) continue;
      add(operation.id, 'MISSING_ACCOUNT');
      continue;
    }
    const account = byId.get(operation.accountId);
    if (!account) {
      add(operation.id, 'UNKNOWN_ACCOUNT');
      continue;
    }
    if (account.archivedOn && at >= account.archivedOn) add(operation.id, 'ARCHIVED_ACCOUNT');
  }
  return [...issues.values()];
}

export function purchaseCheck(input: PurchaseCheckInput): PurchaseCheckResult {
  if (
    input.through < input.today ||
    (input.date !== undefined && (input.date < input.today || input.date > input.through))
  )
    return result(input, 'INVALID', 'INVALID_RANGE');
  if (input.price <= ZERO) return result(input, 'INVALID', 'INVALID_PRICE');

  const selected = input.accounts.find((account) => account.id === input.accountId);
  if (!selected) return result(input, 'INVALID', 'ACCOUNT_NOT_FOUND');
  if (selected.base === 'CREDIT') return result(input, 'INVALID', 'ACCOUNT_CREDIT');
  if (!DEBIT_BASES.has(selected.base)) return result(input, 'INVALID', 'ACCOUNT_NOT_DEBIT');
  if (selected.archivedOn && selected.archivedOn <= input.today)
    return result(input, 'INVALID', 'ACCOUNT_ARCHIVED');
  if (selected.opening > input.through) return result(input, 'INVALID', 'ACCOUNT_NOT_OPENED');
  const chosen = selected;

  const issues = collectIssues(input.accounts, input.operations, input.today, input.through);
  if (issues.length) return result(input, 'INCOMPLETE', 'INCOMPLETE', { issues });

  const { accounts, operations, today, through, minimum, price, accountId } = input;
  const categoryId = input.categoryId ?? null;
  const envelopes = input.envelopes ?? [];
  const base = ledger([...accounts], [...operations], today, today);
  const allFutureRows = base.rows.filter(
    (row) => row.included && row.at <= through && (!row.actual || row.date > today),
  );
  const stopAt =
    input.before === undefined ? -1 : allFutureRows.findIndex((row) => row.id === input.before && !row.actual);
  const futureRows = stopAt >= 0 ? allFutureRows.slice(0, stopAt) : allFutureRows;
  const actualRows = base.rows.filter((row) => row.actual && row.date <= today);
  const rowsByDate = new Map<string, typeof futureRows>();
  for (const row of futureRows) {
    const list = rowsByDate.get(row.at);
    if (list) list.push(row);
    else rowsByDate.set(row.at, [row]);
  }
  const dates: DateOnly[] = [];
  const span = daysBetween(today, through);
  for (let offset = 0; offset <= span; offset++) dates.push(plusDays(today, offset));

  const purchaseOperation: Operation = {
    id: SYNTHETIC_PURCHASE_ID,
    position: 0n,
    kind: 'EXPENSE',
    due: today,
    amount: price,
    accountId,
    closed: false,
    payments: [],
    categoryId,
    splits: [],
  };
  const envelopeOperations = [...operations, purchaseOperation];

  type Row = (typeof futureRows)[number];
  type LimitingValue = {
    operationId: OperationId;
    date: DateOnly;
    amount: Kopeks;
    kind: OperationKind;
    value: Kopeks;
  };
  type FoundBlocker = { blocker: PurchaseBlocker; limiting: PurchaseLimiting | null };

  function activeOn(date: DateOnly) {
    return chosen.opening <= date && (!chosen.archivedOn || date < chosen.archivedOn);
  }

  function evaluate(targetDate: DateOnly, slot: number): PurchaseEvaluation {
    const balances = new Map(base.accounts.map((account) => [account.id, { ...account }]));
    const envelope = envelopeState(envelopes, envelopeOperations);
    for (const row of actualRows) envelope.apply(row);
    let afterPurchase = false;
    let low: Kopeks | undefined;
    let lowDate = targetDate;
    let accountLow: Kopeks | undefined;
    let accountLowDate = targetDate;
    let balanceAfter = ZERO;
    let minFree: LimitingValue | undefined;
    let minAccount: LimitingValue | undefined;
    const found = new Map<PurchaseBlockerKind, FoundBlocker>();

    function record(kind: PurchaseBlockerKind, date: DateOnly, amount: Kopeks, purchase: boolean, row: Row | null) {
      if (found.has(kind)) return;
      const source = kind === 'ACCOUNT_SHORTFALL' ? minAccount : minFree;
      found.set(kind, {
        blocker: { kind, date, amount, operationId: row ? row.id : null, purchase },
        limiting: source
          ? { operationId: source.operationId, date: source.date, amount: source.amount, kind: source.kind }
          : null,
      });
    }

    function observe(date: DateOnly, row: Row | null, purchase: boolean) {
      const free = sub(totals([...balances.values()], date).free, envelope.reserveAt(date));
      const accountBalance = balances.get(accountId)!.balance;
      if (row) {
        const info = { operationId: row.id, date, amount: abs(row.delta), kind: row.kind };
        if (!minFree || free < minFree.value) minFree = { ...info, value: free };
        if (!minAccount || accountBalance < minAccount.value) minAccount = { ...info, value: accountBalance };
      }
      if (free < ZERO) record('PORTFOLIO_GAP', date, neg(free), purchase, row);
      else if (accountBalance < ZERO) record('ACCOUNT_SHORTFALL', date, neg(accountBalance), purchase, row);
      else if (free < minimum) record('BELOW_MINIMUM', date, sub(minimum, free), purchase, row);
      if (purchase) {
        balanceAfter = accountBalance;
        afterPurchase = true;
      }
      if (afterPurchase) {
        if (!low || free < low) {
          low = free;
          lowDate = date;
        }
        if (!accountLow || accountBalance < accountLow) {
          accountLow = accountBalance;
          accountLowDate = date;
        }
      }
    }

    function applyParts(row: Row) {
      for (const part of row.parts) {
        const target = balances.get(part.accountId!)!;
        target.balance = add(target.balance, part.delta);
      }
      envelope.apply(row);
    }

    function applyPurchase(date: DateOnly) {
      const target = balances.get(accountId)!;
      target.balance = sub(target.balance, price);
      envelope.apply({ id: SYNTHETIC_PURCHASE_ID, at: date, expense: price, included: true });
    }

    for (const date of dates) {
      const rows = rowsByDate.get(date) ?? [];
      const insertAt = date === targetDate ? slot : -1;
      observe(date, null, false);
      for (let index = 0; index <= rows.length; index++) {
        if (index === insertAt) {
          applyPurchase(date);
          observe(date, null, true);
        }
        const row = rows[index];
        if (!row) continue;
        applyParts(row);
        observe(date, row, false);
      }
    }

    const blockers: PurchaseBlocker[] = [];
    let limiting: PurchaseLimiting | null = null;
    for (const kind of BLOCKER_ORDER) {
      const item = found.get(kind);
      if (!item) continue;
      if (!blockers.length) limiting = item.limiting;
      blockers.push(item.blocker);
    }
    const rows = rowsByDate.get(targetDate) ?? [];
    const previous = slot > 0 ? rows[slot - 1] : undefined;
    const before = rows[slot];
    return {
      date: targetDate,
      slot,
      beforeOperationId: before ? before.id : null,
      afterOperationId: previous ? previous.id : null,
      available: blockers.length === 0,
      balanceAfter,
      low: low!,
      lowDate,
      accountLow: accountLow!,
      accountLowDate,
      blockers,
      condition:
        previous && previous.delta > ZERO && INFLOW_KINDS.has(previous.kind)
          ? { operationId: previous.id, kind: previous.kind, date: targetDate }
          : null,
      limiting,
    };
  }

  let nearest: PurchaseEvaluation | null = null;
  for (const date of dates) {
    if (!activeOn(date)) continue;
    const rows = rowsByDate.get(date) ?? [];
    for (let slot = 0; slot <= rows.length; slot++) {
      const evaluation = evaluate(date, slot);
      if (evaluation.available) {
        nearest = evaluation;
        break;
      }
    }
    if (nearest) break;
  }

  let requested: PurchaseEvaluation | null = null;
  if (input.date !== undefined && activeOn(input.date)) {
    const rows = rowsByDate.get(input.date) ?? [];
    let best: PurchaseEvaluation | null = null;
    for (let slot = 0; slot <= rows.length; slot++) {
      const evaluation = evaluate(input.date, slot);
      if (evaluation.available) {
        best = evaluation;
        break;
      }
      if (!best || evaluation.low > best.low) best = evaluation;
    }
    requested = best;
  }

  let earlier: PurchaseEvaluation | null = null;
  if (nearest && nearest.date > today) {
    const previousDate = plusDays(nearest.date, -1);
    if (activeOn(previousDate)) {
      const rows = rowsByDate.get(previousDate) ?? [];
      earlier = evaluate(previousDate, rows.length);
    }
  }

  if (nearest) {
    return result(input, 'OK', null, {
      nearest,
      requested,
      earlier,
      blockers: earlier ? earlier.blockers : [],
      limiting: earlier ? earlier.limiting : null,
      condition: nearest.condition,
    });
  }

  const lastDate = chosen.archivedOn && chosen.archivedOn <= through ? plusDays(chosen.archivedOn, -1) : through;
  const lastRows = rowsByDate.get(lastDate) ?? [];
  const last = evaluate(lastDate, lastRows.length);
  return result(input, 'BLOCKED', 'NO_SUITABLE_DATE', {
    requested,
    blockers: last.blockers,
    limiting: last.limiting,
  });
}
