import {
  accountId,
  kopeks,
  operationId,
  progress,
  toDateOnly,
  type AccountId,
  type Base,
  type CreditMode,
  type LedgerAccount,
  type Operation,
  type OperationId,
  type OperationKind,
  type Rule,
} from '@mintyflow/core';

type DbRule = {
  since: string;
  free: boolean | null;
  savings: boolean | null;
  net: boolean | null;
  creditMode?: CreditMode;
};

type DbAccount = {
  id: string;
  archivedOn: string | null;
  opening: string;
  balance: bigint;
  limit: bigint;
  overdueIncome: boolean;
  overdueExpense: boolean;
  rules: DbRule[];
};

type DbPayment = {
  accountId: string | null;
  date: string;
  amount: bigint;
  batch?: string | null;
};

type DbOperation = {
  id: string;
  position: bigint;
  kind: OperationKind;
  group?: string | null;
  cancelled?: boolean;
  due: string;
  amount: bigint;
  accountId: string | null;
  closed: boolean;
  payments: DbPayment[];
  categoryId?: string | null;
  sourceId?: string | null;
  splits?: { categoryId: string; amount: bigint }[];
};

function coreRule(rule: DbRule): Rule {
  return {
    since: toDateOnly(rule.since),
    free: rule.free,
    savings: rule.savings,
    net: rule.net,
    ...(rule.creditMode ? { creditMode: rule.creditMode } : {}),
  };
}

export function coreRules(rules: DbRule[]) {
  return rules.map(coreRule);
}

export function coreAccount<T extends DbAccount>(account: T, base: Base, typeRules: DbRule[]) {
  const result = {
    ...account,
    id: accountId(account.id),
    base,
    archivedOn: account.archivedOn ? toDateOnly(account.archivedOn) : null,
    opening: toDateOnly(account.opening),
    balance: kopeks(account.balance),
    limit: kopeks(account.limit),
    typeRules: typeRules.map(coreRule),
    rules: account.rules.map(coreRule),
    overdueIncome: account.overdueIncome,
    overdueExpense: account.overdueExpense,
  };
  return result satisfies LedgerAccount;
}

export function coreOperation<T extends DbOperation>(op: T) {
  const result = {
    ...op,
    id: operationId(op.id),
    due: toDateOnly(op.due),
    amount: kopeks(op.amount),
    accountId: op.accountId ? accountId(op.accountId) : null,
    payments: op.payments.map((payment) => ({
      ...payment,
      accountId: payment.accountId ? accountId(payment.accountId) : null,
      date: toDateOnly(payment.date),
      amount: kopeks(payment.amount),
    })),
    categoryId: op.categoryId ?? null,
    sourceId: op.sourceId ?? null,
    splits: (op.splits ?? []).map((split) => ({
      categoryId: split.categoryId,
      amount: kopeks(split.amount),
    })),
  };
  return result satisfies Operation;
}

export function progressOf(op: {
  amount: bigint;
  closed: boolean;
  cancelled?: boolean;
  payments: readonly { amount: bigint }[];
}) {
  return progress({
    amount: kopeks(op.amount),
    closed: op.closed,
    ...(op.cancelled !== undefined ? { cancelled: op.cancelled } : {}),
    payments: op.payments.map((payment) => ({ amount: kopeks(payment.amount) })),
  });
}

export type CoreAccount = ReturnType<typeof coreAccount>;
export type CoreOperation = ReturnType<typeof coreOperation>;
export type { AccountId, OperationId };
