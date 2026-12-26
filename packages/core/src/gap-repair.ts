import {
  ZERO,
  add,
  feeAmount,
  flagsAt,
  kopeks,
  ledger,
  max,
  neg,
  operationId,
  plusDays,
  progress,
  project,
  sub,
  toDateOnly,
  type AccountId,
  type DateOnly,
  type Envelope,
  type Kopeks,
  type LedgerAccount,
  type Operation,
  type OperationId,
} from './index.js';

export type GapRepairAccount = LedgerAccount & {
  portfolioId?: string;
  name?: string;
};

export type GapRepairOperation = Operation & {
  portfolioId?: string;
  name?: string;
  creditKey?: string | null;
  seriesId?: string | null;
  transfer?: string | null;
  suspended?: boolean;
  mandatory?: boolean;
};

export type GapRepairFee = {
  accountId?: AccountId | null;
  fixed?: Kopeks;
  basisPoints?: Kopeks;
};

export type GapRepairInput = {
  accounts: readonly GapRepairAccount[];
  operations: readonly GapRepairOperation[];
  today: DateOnly;
  through: DateOnly;
  minimum?: Kopeks;
  envelopes?: readonly Envelope[];
  fee?: GapRepairFee;
};

export type GapKind = 'ACCOUNT_SHORTFALL' | 'BELOW_MINIMUM' | 'PORTFOLIO_GAP';

export type GapIssueCode = 'MISSING_ACCOUNT' | 'UNKNOWN_ACCOUNT' | 'ARCHIVED_ACCOUNT' | 'UNAVAILABLE_ACCOUNT';

export type GapIssue = {
  code: GapIssueCode;
  operationId: OperationId;
  accountId: AccountId | null;
  name: string;
  date: DateOnly;
};

export type GapProblem = {
  kind: GapKind;
  operationId: OperationId | null;
  accountId: AccountId | null;
  date: DateOnly;
  amount: Kopeks;
  freeAfter: Kopeks;
};

export type GapDeficitKind = 'PORTFOLIO' | 'ACCOUNT' | 'BELOW_MINIMUM';

export type GapDeficit = {
  kind: GapDeficitKind;
  date: DateOnly;
  operationId: OperationId | null;
  accountId: AccountId | null;
  amount: Kopeks;
};

export type GapOptionReason =
  | 'PORTFOLIO_DEFICIT'
  | 'BELOW_MINIMUM_UNCHANGED'
  | 'NEW_DEFICIT'
  | 'DEFICIT_PRESERVED'
  | 'NO_OTHER_ACCOUNT'
  | 'NO_FLEXIBLE_CHANGE'
  | 'MANDATORY_OR_DEPENDENT'
  | 'NO_VERIFIED_CHANGE'
  | 'INCOMPLETE_DATA'
  | 'UNRESOLVED';

export type GapChange =
  | {
      type: 'TRANSFER';
      fromAccountId: AccountId;
      toAccountId: AccountId;
      amount: Kopeks;
      fee: Kopeks;
      feeAccountId: AccountId | null;
      date: DateOnly;
      position: bigint;
    }
  | {
      type: 'MOVE';
      operationId: OperationId;
      operationIds: OperationId[];
      from: DateOnly;
      to: DateOnly;
      scope: 'SINGLE' | 'GROUP';
    }
  | {
      type: 'REDUCE';
      operationId: OperationId;
      previousAmount: Kopeks;
      amount: Kopeks;
      date: DateOnly;
    }
  | {
      type: 'REORDER';
      operationId: OperationId;
      otherId: OperationId;
      date: DateOnly;
      position: bigint;
      otherPosition: bigint;
    };

export type GapAccountComparison = {
  accountId: AccountId;
  low: Kopeks;
  baselineLow: Kopeks;
  delta: Kopeks;
};

export type GapComparison = {
  freeLow: Kopeks;
  freeLowDate: DateOnly;
  freeLowDelta: Kopeks;
  accountLows: GapAccountComparison[];
  newDeficits: GapDeficit[];
  remainingGap: Kopeks;
  deficitDelta: Kopeks;
  recoveryDate: DateOnly | null;
  baselineRecoveryDate: DateOnly | null;
};

export type GapOption = {
  id: string;
  type: GapChange['type'];
  change: GapChange;
  resolvesProblem: boolean;
  recommended: boolean;
  reasons: GapOptionReason[];
  comparison: GapComparison;
};

export type GapPlanMetrics = {
  freeLow: Kopeks;
  freeLowDate: DateOnly;
  remainingGap: Kopeks;
  deficits: GapDeficit[];
  recoveryDate: DateOnly | null;
};

export type GapRepairResult = {
  problem: GapProblem | null;
  incomplete: boolean;
  issues: GapIssue[];
  baseline: GapPlanMetrics;
  options: GapOption[];
  explanation: GapOptionReason | null;
  token: string;
};

export type GapFocus = { operationId?: OperationId | null; date?: DateOnly | null };

type ProjectionDay = ReturnType<typeof project>[number];
type LedgerRow = ReturnType<typeof ledger>['rows'][number];
type Simulation = {
  freeDays: ProjectionDay[];
  freeLow: Kopeks;
  freeLowDate: DateOnly;
  remainingGap: Kopeks;
  deficits: GapDeficit[];
  accountDays: Map<string, ProjectionDay[]>;
};

function monthStart(date: DateOnly): DateOnly {
  return toDateOnly(date.slice(0, 7) + '-01');
}

function monthsCovering(start: DateOnly, through: DateOnly) {
  const [year, month] = start.split('-').map(Number) as [number, number, number];
  const [endYear, endMonth] = through.split('-').map(Number) as [number, number, number];
  return Math.max(1, (endYear - year) * 12 + (endMonth - month) + 1);
}

function projectDays(
  input: GapRepairInput,
  operations: readonly GapRepairOperation[],
  metric: string,
): ProjectionDay[] {
  const start = monthStart(input.today);
  return project(
    [...input.accounts],
    [...operations],
    start,
    monthsCovering(start, input.through),
    input.today,
    metric,
    input.envelopes ?? [],
  ).filter((day) => day.date >= input.today && day.date <= input.through);
}

function ledgerRows(input: GapRepairInput, operations: readonly GapRepairOperation[]) {
  return ledger([...input.accounts], [...operations], input.today, input.today, input.envelopes ?? []).rows;
}

function minimumOf(input: GapRepairInput) {
  return input.minimum ?? ZERO;
}

function effectiveDate(op: GapRepairOperation, today: DateOnly): DateOnly {
  return op.due < today ? today : op.due;
}

function findIssues(input: GapRepairInput): GapIssue[] {
  const accounts = new Map(input.accounts.map((account) => [account.id as string, account]));
  const issues: GapIssue[] = [];
  for (const op of input.operations) {
    if (op.closed || op.cancelled || op.suspended) continue;
    if (progress(op).outstanding <= ZERO) continue;
    const date = effectiveDate(op, input.today);
    if (date > input.through) continue;
    if (!op.accountId) {
      issues.push({
        code: 'MISSING_ACCOUNT',
        operationId: op.id,
        accountId: null,
        name: op.name ?? '',
        date,
      });
      continue;
    }
    const account = accounts.get(op.accountId);
    if (!account) {
      issues.push({
        code: 'UNKNOWN_ACCOUNT',
        operationId: op.id,
        accountId: op.accountId,
        name: op.name ?? '',
        date,
      });
      continue;
    }
    if (account.archivedOn && account.archivedOn <= date) {
      issues.push({
        code: 'ARCHIVED_ACCOUNT',
        operationId: op.id,
        accountId: op.accountId,
        name: op.name ?? '',
        date,
      });
      continue;
    }
    if (account.opening > date) {
      issues.push({
        code: 'UNAVAILABLE_ACCOUNT',
        operationId: op.id,
        accountId: op.accountId,
        name: op.name ?? '',
        date,
      });
    }
  }
  return issues;
}

function classifyRow(
  row: LedgerRow,
  operation: OperationId | null,
  accountId: AccountId | null,
  minimum: Kopeks,
): GapProblem | null {
  if (!row.included) return null;
  const date = toDateOnly(row.at);
  if (row.free < ZERO) {
    return {
      kind: 'PORTFOLIO_GAP',
      operationId: operation,
      accountId,
      date,
      amount: neg(row.free),
      freeAfter: row.free,
    };
  }
  const shortfall = accountId
    ? (row.shortfalls.find((item) => item.accountId === accountId) ?? row.shortfalls[0])
    : row.shortfalls[0];
  if (shortfall) {
    return {
      kind: 'ACCOUNT_SHORTFALL',
      operationId: operation,
      accountId: shortfall.accountId,
      date,
      amount: shortfall.amount,
      freeAfter: row.free,
    };
  }
  if (row.free < minimum) {
    return {
      kind: 'BELOW_MINIMUM',
      operationId: operation,
      accountId,
      date,
      amount: sub(minimum, row.free),
      freeAfter: row.free,
    };
  }
  return null;
}

function problemFromRow(row: LedgerRow, minimum: Kopeks): GapProblem | null {
  return classifyRow(row, row.id, row.accountId, minimum);
}

function firstProblem(
  input: GapRepairInput,
  operations: readonly GapRepairOperation[],
  minimum: Kopeks,
): GapProblem | null {
  const days = projectDays(input, operations, 'free');
  const first = days[0];
  if (first) {
    if (first.freeOpen < ZERO) {
      return {
        kind: 'PORTFOLIO_GAP',
        operationId: null,
        accountId: null,
        date: first.date,
        amount: neg(first.freeOpen),
        freeAfter: first.freeOpen,
      };
    }
    if (first.freeOpen < minimum) {
      return {
        kind: 'BELOW_MINIMUM',
        operationId: null,
        accountId: null,
        date: first.date,
        amount: sub(minimum, first.freeOpen),
        freeAfter: first.freeOpen,
      };
    }
  }
  for (const row of ledgerRows(input, operations)) {
    if (!row.included || row.at < input.today || row.at > input.through) continue;
    const problem = problemFromRow(row, minimum);
    if (problem) return problem;
  }
  return null;
}

function findProblemRow(rows: readonly LedgerRow[], operationId: OperationId) {
  const matching = rows.filter(
    (item) => item.id === operationId || item.parts.some((part) => part.id === operationId),
  );
  return (
    matching.find((item) => !item.actual && item.included) ?? matching.find((item) => item.included) ?? matching[0]
  );
}

function sanitizeOperations(input: GapRepairInput): GapRepairOperation[] {
  const known = new Set(input.accounts.map((account) => account.id as string));
  return input.operations.map((op) =>
    op.accountId && !known.has(op.accountId as string) ? { ...op, accountId: null } : op,
  );
}

function focusedProblem(
  input: GapRepairInput,
  operations: readonly GapRepairOperation[],
  focus: GapFocus | undefined,
  minimum: Kopeks,
): GapProblem | null {
  if (focus?.operationId) {
    const op = operations.find((item) => item.id === focus.operationId);
    if (!op) return null;
    const row = findProblemRow(ledgerRows(input, operations), focus.operationId);
    if (!row || !row.included || row.at < input.today || row.at > input.through) return null;
    return classifyRow(row, op.id, op.accountId, minimum);
  }
  if (focus?.date) {
    const day = projectDays(input, operations, 'free').find((item) => item.date === focus.date);
    if (day) {
      if (day.freeOpen < ZERO) {
        return {
          kind: 'PORTFOLIO_GAP',
          operationId: null,
          accountId: null,
          date: day.date,
          amount: neg(day.freeOpen),
          freeAfter: day.freeOpen,
        };
      }
      if (day.freeOpen < minimum) {
        return {
          kind: 'BELOW_MINIMUM',
          operationId: null,
          accountId: null,
          date: day.date,
          amount: sub(minimum, day.freeOpen),
          freeAfter: day.freeOpen,
        };
      }
    }
    for (const row of ledgerRows(input, operations)) {
      if (!row.included || row.at !== focus.date) continue;
      const problem = problemFromRow(row, minimum);
      if (problem) return problem;
    }
    return null;
  }
  return firstProblem(input, operations, minimum);
}

function visibleDeficitOperationId(id: OperationId | null | undefined): OperationId | null {
  if (!id || String(id).startsWith('__gap_transfer__')) return null;
  return id;
}

function deficitKey(deficit: GapDeficit) {
  return [deficit.kind, deficit.date, deficit.operationId ?? '', deficit.accountId ?? ''].join('|');
}

function collectDeficits(
  input: GapRepairInput,
  operations: readonly GapRepairOperation[],
  freeDays: readonly ProjectionDay[],
  minimum: Kopeks,
): GapDeficit[] {
  const deficits: GapDeficit[] = [];
  for (const day of freeDays) {
    if (day.freeOpen < ZERO) {
      deficits.push({
        kind: 'PORTFOLIO',
        date: day.date,
        operationId: null,
        accountId: null,
        amount: neg(day.freeOpen),
      });
    } else if (day.freeOpen < minimum) {
      deficits.push({
        kind: 'BELOW_MINIMUM',
        date: day.date,
        operationId: null,
        accountId: null,
        amount: sub(minimum, day.freeOpen),
      });
    }
    for (const step of day.steps) {
      if (step.free < ZERO) {
        deficits.push({
          kind: 'PORTFOLIO',
          date: day.date,
          operationId: visibleDeficitOperationId(step.id),
          accountId: null,
          amount: neg(step.free),
        });
      } else if (step.free < minimum) {
        deficits.push({
          kind: 'BELOW_MINIMUM',
          date: day.date,
          operationId: visibleDeficitOperationId(step.id),
          accountId: null,
          amount: sub(minimum, step.free),
        });
      }
    }
  }
  for (const row of ledgerRows(input, operations)) {
    if (!row.included || row.at < input.today || row.at > input.through) continue;
    for (const shortfall of row.shortfalls) {
      deficits.push({
        kind: 'ACCOUNT',
        date: toDateOnly(row.at),
        operationId: visibleDeficitOperationId(row.id),
        accountId: shortfall.accountId,
        amount: shortfall.amount,
      });
    }
  }
  return deficits;
}

function accountDaysOf(input: GapRepairInput, operations: readonly GapRepairOperation[], id: string) {
  return projectDays(input, operations, id);
}

function lowestValue(days: readonly { low: Kopeks }[]): Kopeks {
  let low = days[0]!.low;
  for (const day of days) if (day.low < low) low = day.low;
  return low;
}

function simulate(
  input: GapRepairInput,
  operations: readonly GapRepairOperation[],
  accountIds: readonly string[],
  minimum: Kopeks,
): Simulation {
  const freeDays = projectDays(input, operations, 'free');
  let freeLowDay: ProjectionDay | undefined;
  for (const day of freeDays) if (!freeLowDay || day.freeLow < freeLowDay.freeLow) freeLowDay = day;
  const freeLow = freeLowDay!.freeLow;
  const accountDays = new Map<string, ProjectionDay[]>();
  for (const id of new Set(accountIds)) {
    if (input.accounts.some((account) => account.id === id)) {
      accountDays.set(id, accountDaysOf(input, operations, id));
    }
  }
  return {
    freeDays,
    freeLow,
    freeLowDate: freeLowDay!.date,
    remainingGap: freeLow < ZERO ? neg(freeLow) : ZERO,
    deficits: collectDeficits(input, operations, freeDays, minimum),
    accountDays,
  };
}

function recoveryFromSeries(
  days: readonly ProjectionDay[],
  fromDate: DateOnly,
  threshold: Kopeks,
  opening: (day: ProjectionDay) => string | bigint,
  step: (step: ProjectionDay['steps'][number]) => string | bigint,
): DateOnly | null {
  for (const day of days) {
    if (day.date < fromDate) continue;
    let seen = false;
    const values: (string | bigint)[] = [opening(day), ...day.steps.map(step)];
    for (const value of values) {
      if (BigInt(value) < threshold) seen = true;
      else if (seen) return day.date;
    }
    if (!seen) return day.date;
  }
  return null;
}

function recoveryDate(
  sim: Simulation,
  problem: GapProblem,
  minimum: Kopeks,
  fromDate = problem.date,
): DateOnly | null {
  if (problem.kind === 'ACCOUNT_SHORTFALL' && problem.accountId) {
    const days = sim.accountDays.get(problem.accountId)!;
    return recoveryFromSeries(
      days,
      fromDate,
      ZERO,
      (day) => day.open,
      (step) => step.balance,
    );
  }
  const threshold = problem.kind === 'BELOW_MINIMUM' ? max(minimum, ZERO) : ZERO;
  return recoveryFromSeries(
    sim.freeDays,
    fromDate,
    threshold,
    (day) => day.freeOpen,
    (step) => step.free,
  );
}

function newDeficitsBetween(baseline: readonly GapDeficit[], option: readonly GapDeficit[]) {
  const base = new Set(baseline.map(deficitKey));
  return option.filter((deficit) => !base.has(deficitKey(deficit)));
}

function accountsInChange(change: GapChange, operations: readonly GapRepairOperation[]): string[] {
  if (change.type === 'TRANSFER') {
    const ids = [change.fromAccountId as string, change.toAccountId as string];
    if (change.feeAccountId) ids.push(change.feeAccountId);
    return ids;
  }
  if (change.type === 'REDUCE') {
    const op = operations.find((item) => item.id === change.operationId);
    return op?.accountId ? [op.accountId] : [];
  }
  if (change.type === 'MOVE') {
    const ids = new Set<string>();
    for (const id of change.operationIds) {
      const op = operations.find((item) => item.id === id);
      if (op?.accountId) ids.add(op.accountId);
    }
    return [...ids];
  }
  const ids = new Set<string>();
  for (const id of [change.operationId, change.otherId]) {
    const op = operations.find((item) => item.id === id);
    if (op?.accountId) ids.add(op.accountId);
  }
  return [...ids];
}

type BaselineContext = {
  input: GapRepairInput;
  operations: readonly GapRepairOperation[];
  simulation: Simulation;
  problem: GapProblem;
  minimum: Kopeks;
  accountLows: Map<string, Kopeks>;
};

function baselineAccountLow(context: BaselineContext, id: string) {
  let low = context.accountLows.get(id);
  if (low === undefined) {
    low = lowestValue(accountDaysOf(context.input, context.operations, id));
    context.accountLows.set(id, low);
  }
  return low;
}

function buildOption(
  context: BaselineContext,
  type: GapOption['type'],
  id: string,
  change: GapChange,
  operations: readonly GapRepairOperation[],
  extraReasons: readonly GapOptionReason[] = [],
): GapOption {
  const { input, problem, minimum, simulation: baselineSimulation } = context;
  const involved = accountsInChange(change, operations);
  const accountIds = problem.accountId ? [...involved, problem.accountId as string] : involved;
  const optionSimulation = simulate(input, operations, accountIds, minimum);
  const optionProblem = focusedProblem(input, operations, { operationId: problem.operationId }, minimum);
  const newDeficits = newDeficitsBetween(baselineSimulation.deficits, optionSimulation.deficits);
  const accountLows: GapAccountComparison[] = [...new Set(involved)].sort().map((id) => {
    const low = lowestValue(optionSimulation.accountDays.get(id)!);
    const baselineLow = baselineAccountLow(context, id);
    return {
      accountId: id as AccountId,
      low,
      baselineLow,
      delta: sub(low, baselineLow),
    };
  });
  const reasons = new Set<GapOptionReason>(extraReasons);
  if (newDeficits.length) reasons.add('NEW_DEFICIT');
  if (optionProblem) {
    if (optionProblem.kind === 'PORTFOLIO_GAP') {
      reasons.add('PORTFOLIO_DEFICIT');
      if (
        baselineSimulation.remainingGap > ZERO &&
        optionSimulation.remainingGap >= baselineSimulation.remainingGap
      )
        reasons.add('DEFICIT_PRESERVED');
    } else if (optionProblem.kind === 'BELOW_MINIMUM') {
      if (problem.kind === 'BELOW_MINIMUM') reasons.add('BELOW_MINIMUM_UNCHANGED');
      else reasons.add('UNRESOLVED');
    } else reasons.add('UNRESOLVED');
  }
  const resolvesProblem = optionProblem === null && newDeficits.length === 0;
  const focusInOption = problem.operationId ? operations.find((op) => op.id === problem.operationId) : undefined;
  const recoveryFrom =
    optionProblem?.date ?? (focusInOption ? effectiveDate(focusInOption, input.today) : problem.date);
  return {
    id,
    type,
    change,
    resolvesProblem,
    recommended: resolvesProblem,
    reasons: [...reasons],
    comparison: {
      freeLow: optionSimulation.freeLow,
      freeLowDate: optionSimulation.freeLowDate,
      freeLowDelta: sub(optionSimulation.freeLow, baselineSimulation.freeLow),
      accountLows,
      newDeficits,
      remainingGap: optionSimulation.remainingGap,
      deficitDelta: sub(optionSimulation.remainingGap, baselineSimulation.remainingGap),
      recoveryDate: recoveryDate(optionSimulation, problem, minimum, recoveryFrom),
      baselineRecoveryDate: recoveryDate(baselineSimulation, problem, minimum),
    },
  };
}

function eligibleTransferAccount(account: GapRepairAccount, date: DateOnly) {
  if (account.base !== 'DEBIT' && account.base !== 'CASH') return false;
  if (account.opening > date) return false;
  if (account.archivedOn && account.archivedOn <= date) return false;
  return flagsAt(account.base, account.typeRules, account.rules, date).free;
}

function samePortfolio(a: { portfolioId?: string }, b: { portfolioId?: string }) {
  return !a.portfolioId || !b.portfolioId || a.portfolioId === b.portfolioId;
}

function syntheticTransfer(
  source: GapRepairAccount,
  target: GapRepairAccount,
  amount: Kopeks,
  fee: Kopeks,
  feeAccount: AccountId | null,
  date: DateOnly,
  position: bigint,
  group: string,
): GapRepairOperation[] {
  const base: Omit<GapRepairOperation, 'id' | 'kind' | 'accountId' | 'amount'> = {
    position,
    group,
    due: date,
    closed: false,
    cancelled: false,
    payments: [],
  };
  const legs: GapRepairOperation[] = [
    { ...base, id: operationId(group + ':out'), kind: 'TRANSFER_OUT', accountId: source.id, amount },
    { ...base, id: operationId(group + ':in'), kind: 'TRANSFER_IN', accountId: target.id, amount },
  ];
  if (fee > ZERO && feeAccount) {
    legs.push({
      ...base,
      id: operationId(group + ':fee'),
      kind: 'FEE',
      accountId: feeAccount,
      amount: fee,
    });
  }
  return legs;
}

function transferOptions(context: BaselineContext): GapOption[] {
  const { input, problem } = context;
  const focusOp = problem.operationId ? input.operations.find((op) => op.id === problem.operationId) : undefined;
  if (!focusOp?.accountId) return [];
  const target = input.accounts.find((account) => account.id === focusOp.accountId);
  if (!target) return [];
  const problemRow = findProblemRow(ledgerRows(input, context.operations), focusOp.id)!;
  const shortfall = problemRow.shortfalls.find((item) => item.accountId === target.id);
  if (!shortfall || shortfall.amount <= ZERO) return [];

  const feeFixed = input.fee?.fixed ?? ZERO;
  const feeBps = input.fee?.basisPoints ?? ZERO;
  const explicitFeeAccount = input.fee?.accountId ?? null;
  const earlier = problem.date > input.today ? plusDays(problem.date, -1) : null;
  const earlierSources = earlier
    ? input.accounts.filter(
        (account) =>
          account.id !== target.id &&
          samePortfolio(account, target) &&
          eligibleTransferAccount(account, earlier) &&
          eligibleTransferAccount(target, earlier),
      )
    : [];
  const date = earlier && earlierSources.length ? earlier : problem.date;
  const position =
    date === problem.date
      ? focusOp.position - 1n
      : input.operations.reduce((highest, op) => (op.position > highest ? op.position : highest), 0n) + 1n;

  if (!eligibleTransferAccount(target, date)) return [];
  const feeAccountId = explicitFeeAccount ?? null;
  const feeAccount = feeAccountId ? input.accounts.find((account) => account.id === feeAccountId) : null;
  if (
    feeAccountId &&
    (!feeAccount || !eligibleTransferAccount(feeAccount, date) || !samePortfolio(feeAccount, target))
  )
    return [];

  const options: GapOption[] = [];
  for (const source of input.accounts) {
    if (source.id === target.id || !samePortfolio(source, target) || !eligibleTransferAccount(source, date))
      continue;
    const needed = shortfall.amount;
    let amount = needed;
    const feeOnTarget = feeAccountId !== null && feeAccountId === target.id;
    if (feeOnTarget) {
      let low = needed;
      let high = kopeks(add(needed, add(feeFixed, kopeks(1n))));
      let iterations = 0;
      while (sub(high, feeAmount(high, feeFixed, feeBps)) < needed && iterations < 64) {
        high = kopeks(add(high, high) + 1n);
        iterations++;
      }
      while (low < high) {
        const mid = kopeks((low + high) / 2n);
        if (sub(mid, feeAmount(mid, feeFixed, feeBps)) >= needed) high = mid;
        else low = kopeks(mid + 1n);
      }
      if (sub(low, feeAmount(low, feeFixed, feeBps)) < needed) continue;
      amount = low;
    }
    const fee = feeAmount(amount, feeFixed, feeBps);
    const feeAccountUsed: AccountId | null = fee > ZERO ? (feeAccountId ?? source.id) : null;
    const group = '__gap_transfer__';
    const legs = syntheticTransfer(source, target, amount, fee, feeAccountUsed, date, position, group);
    const operations = [...context.operations, ...legs];
    const change: GapChange = {
      type: 'TRANSFER',
      fromAccountId: source.id,
      toAccountId: target.id,
      amount,
      fee,
      feeAccountId: feeAccountUsed,
      date,
      position,
    };
    options.push(
      buildOption(
        context,
        'TRANSFER',
        'transfer:' + source.id + ':' + target.id + ':' + amount + ':' + date,
        change,
        operations,
      ),
    );
  }
  return options;
}

function isFlexibleExpense(op: GapRepairOperation) {
  if (op.kind !== 'EXPENSE') return false;
  if (op.closed || op.cancelled || op.suspended || op.mandatory) return false;
  if (op.group || op.creditKey || op.sourceId) return false;
  return progress(op).outstanding > ZERO;
}

function flexibleOptions(context: BaselineContext): {
  options: GapOption[];
  hadFlexible: boolean;
  hadBlocked: boolean;
} {
  const { input, problem, minimum, operations } = context;
  const options: GapOption[] = [];
  const threshold = max(minimum, ZERO);
  const byThreshold = threshold > problem.freeAfter ? sub(threshold, problem.freeAfter) : ZERO;
  const needed = max(problem.amount, byThreshold);
  let hadFlexible = false;
  let hadBlocked = false;
  for (const op of input.operations) {
    if (op.kind !== 'EXPENSE' || op.closed || op.cancelled || op.suspended) continue;
    if (progress(op).outstanding <= ZERO) continue;
    const date = effectiveDate(op, input.today);
    if (date > problem.date) continue;
    if (isFlexibleExpense(op)) hadFlexible = true;
    else if (!op.group && !op.creditKey && !op.sourceId) hadBlocked = true;
  }

  const flexible = input.operations.filter(
    (op) => isFlexibleExpense(op) && effectiveDate(op, input.today) <= problem.date,
  );

  // Уменьшение суммы гибкого расхода.
  for (const op of flexible) {
    if (op.seriesId && op.payments.length) continue;
    const { paid } = progress(op);
    let nextAmount = sub(op.amount, needed);
    if (nextAmount < paid) nextAmount = paid;
    if (nextAmount <= ZERO || nextAmount >= op.amount) continue;
    const updated = operations.map((item) => (item.id === op.id ? { ...item, amount: nextAmount } : item));
    const change: GapChange = {
      type: 'REDUCE',
      operationId: op.id,
      previousAmount: op.amount,
      amount: nextAmount,
      date: op.due,
    };
    const option = buildOption(context, 'REDUCE', 'reduce:' + op.id + ':' + nextAmount, change, updated);
    if (option.resolvesProblem) options.push(option);
  }

  // Перенос гибкого расхода на более позднюю допустимую дату.
  for (const op of flexible) {
    if (op.seriesId && op.payments.length) continue;
    const start = plusDays(problem.date, 1);
    if (start > input.through) continue;
    const end = plusDays(start, 30) < input.through ? plusDays(start, 30) : input.through;
    const dates: DateOnly[] = [];
    for (let date = start; date <= end; date = plusDays(date, 1)) dates.push(date);
    if (end < input.through) dates.push(input.through);
    for (const date of dates) {
      const updated = operations.map((item) => (item.id === op.id ? { ...item, due: date } : item));
      const change: GapChange = {
        type: 'MOVE',
        operationId: op.id,
        operationIds: [op.id],
        from: op.due,
        to: date,
        scope: 'SINGLE',
      };
      const option = buildOption(context, 'MOVE', 'move:' + op.id + ':' + date, change, updated);
      if (option.resolvesProblem) {
        options.push(option);
        break;
      }
    }
  }

  // Смена порядка внутри дня для гибкого расхода, вызвавшего проблему.
  const focusOp = problem.operationId ? input.operations.find((op) => op.id === problem.operationId) : undefined;
  if (
    focusOp &&
    isFlexibleExpense(focusOp) &&
    !focusOp.payments.length &&
    !focusOp.seriesId &&
    effectiveDate(focusOp, input.today) === problem.date
  ) {
    const sameDay = input.operations.filter(
      (op) =>
        op.id !== focusOp.id &&
        !op.closed &&
        !op.cancelled &&
        !op.suspended &&
        !op.group &&
        !op.creditKey &&
        !op.sourceId &&
        !op.mandatory &&
        !op.payments.length &&
        effectiveDate(op, input.today) === problem.date &&
        op.position !== focusOp.position,
    );
    for (const other of sameDay) {
      const updated = operations.map((item) => {
        if (item.id === focusOp.id) return { ...item, position: other.position };
        if (item.id === other.id) return { ...item, position: focusOp.position };
        return item;
      });
      const change: GapChange = {
        type: 'REORDER',
        operationId: focusOp.id,
        otherId: other.id,
        date: focusOp.due,
        position: other.position,
        otherPosition: focusOp.position,
      };
      const option = buildOption(context, 'REORDER', 'reorder:' + focusOp.id + ':' + other.id, change, updated);
      if (option.resolvesProblem) options.push(option);
    }
  }
  return { options, hadFlexible, hadBlocked };
}

function linkedGroupIds(operations: readonly GapRepairOperation[], focus: GapRepairOperation): OperationId[] {
  const root = focus.creditKey?.includes(':draw/') ? focus.creditKey.split(':draw/')[1] : (focus.group ?? null);
  if (!root) return [];
  const ids = new Set<string>();
  for (const op of operations) {
    if (op.group === root) ids.add(op.id);
    if (op.creditKey && op.creditKey.endsWith(':draw/' + root)) ids.add(op.id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    const groups = new Set<string>();
    for (const op of operations) if (ids.has(op.id) && op.group) groups.add(op.group);
    for (const op of operations) {
      if (op.group && groups.has(op.group) && !ids.has(op.id)) {
        ids.add(op.id);
        changed = true;
      }
    }
  }
  return [...ids].map((id) => operationId(id)).sort();
}

function linkedMoveOptions(context: BaselineContext): GapOption[] {
  const { input, problem, operations } = context;
  const focusOp = problem.operationId ? input.operations.find((op) => op.id === problem.operationId) : undefined;
  if (!focusOp || (!focusOp.group && !focusOp.creditKey)) return [];
  if (focusOp.due < input.today) return [];
  const ids = linkedGroupIds(input.operations, focusOp);
  if (!ids.length) return [];
  const to = plusDays(focusOp.due, 1);
  if (to > input.through) return [];
  const idSet = new Set(ids as readonly string[]);
  let valid = true;
  const updated = operations.map((op) => {
    if (!idSet.has(op.id)) return op;
    const due = plusDays(op.due, 1);
    if (due > input.through) valid = false;
    return { ...op, due };
  });
  if (!valid) return [];
  const change: GapChange = {
    type: 'MOVE',
    operationId: focusOp.id,
    operationIds: ids,
    from: focusOp.due,
    to,
    scope: 'GROUP',
  };
  return [buildOption(context, 'MOVE', 'move-group:' + focusOp.id + ':' + to, change, updated)];
}

const reasonPriority: GapOptionReason[] = [
  'INCOMPLETE_DATA',
  'PORTFOLIO_DEFICIT',
  'DEFICIT_PRESERVED',
  'NEW_DEFICIT',
  'NO_OTHER_ACCOUNT',
  'BELOW_MINIMUM_UNCHANGED',
  'MANDATORY_OR_DEPENDENT',
  'NO_FLEXIBLE_CHANGE',
  'NO_VERIFIED_CHANGE',
  'UNRESOLVED',
];

function pickExplanation(reasons: Set<GapOptionReason>): GapOptionReason {
  return reasonPriority.find((reason) => reasons.has(reason))!;
}

function stableStringify(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + stableStringify(record[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

function fingerprintText(text: string) {
  let hash = 14695981039346656037n;
  const prime = 1099511628211n;
  const mask = 18446744073709551615n;
  for (let index = 0; index < text.length; index++) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

export function gapRepairToken(input: GapRepairInput): string {
  const accounts = [...input.accounts]
    .map((account) => ({ ...account }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const operations = [...input.operations]
    .map((operation) => ({ ...operation }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const envelopes = [...(input.envelopes ?? [])]
    .map((envelope) => ({ ...envelope }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return fingerprintText(
    stableStringify({
      accounts,
      operations,
      envelopes,
      today: input.today,
      through: input.through,
      minimum: input.minimum ?? ZERO,
      fee: input.fee ?? null,
    }),
  );
}

export function repairGap(input: GapRepairInput, focus?: GapFocus): GapRepairResult {
  const minimum = minimumOf(input);
  const issues = findIssues(input);
  const baseOperations = sanitizeOperations(input);
  const problem = focusedProblem(input, baseOperations, focus, minimum);
  const accountIds = problem?.accountId ? [problem.accountId as string] : [];
  const baseSimulation = simulate(input, baseOperations, accountIds, minimum);
  const baseline: GapPlanMetrics = {
    freeLow: baseSimulation.freeLow,
    freeLowDate: baseSimulation.freeLowDate,
    remainingGap: baseSimulation.remainingGap,
    deficits: baseSimulation.deficits,
    recoveryDate: problem ? recoveryDate(baseSimulation, problem, minimum) : null,
  };
  const token = gapRepairToken(input);
  if (!problem) {
    return {
      problem: null,
      incomplete: issues.length > 0,
      issues,
      baseline,
      options: [],
      explanation: null,
      token,
    };
  }

  const context: BaselineContext = {
    input: { ...input, minimum, operations: baseOperations },
    operations: baseOperations,
    simulation: baseSimulation,
    problem,
    minimum,
    accountLows: new Map(),
  };

  const transfer = transferOptions(context);
  const flexible = flexibleOptions(context);
  const linked = linkedMoveOptions(context);
  const reasonSet = new Set<GapOptionReason>();
  if (issues.length) reasonSet.add('INCOMPLETE_DATA');
  for (const option of [...transfer, ...flexible.options, ...linked]) {
    if (!option.resolvesProblem) for (const reason of option.reasons) reasonSet.add(reason);
  }
  if (!transfer.length) reasonSet.add('NO_OTHER_ACCOUNT');
  if (!flexible.hadFlexible) {
    if (flexible.hadBlocked) reasonSet.add('MANDATORY_OR_DEPENDENT');
    else reasonSet.add('NO_FLEXIBLE_CHANGE');
  } else if (!flexible.options.length) reasonSet.add('NO_VERIFIED_CHANGE');
  if (!transfer.length && !flexible.options.length && !linked.length) reasonSet.add('NO_FLEXIBLE_CHANGE');
  const options = [...transfer, ...flexible.options, ...linked]
    .reduce<GapOption[]>((result, option) => {
      if (!result.some((existing) => existing.id === option.id)) result.push(option);
      return result;
    }, [])
    .sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) ||
        typeRank(a.type) - typeRank(b.type) ||
        a.id.localeCompare(b.id),
    );
  const hasSolution = options.some((option) => option.resolvesProblem);
  return {
    problem,
    incomplete: issues.length > 0,
    issues,
    baseline,
    options,
    explanation: hasSolution ? null : pickExplanation(reasonSet),
    token,
  };
}

function typeRank(type: GapOption['type']) {
  return ['TRANSFER', 'REDUCE', 'MOVE', 'REORDER'].indexOf(type);
}
