import {
  accountId,
  kopeks,
  ledger,
  loanSchedule,
  loanPrepayment,
  type Kopeks,
  type LoanContract,
  operationId,
  parseDateOnly,
  purchaseCheck,
  ZERO,
  type LedgerAccount,
  type Operation,
  type PurchaseCheckResult,
} from '@mintyflow/core';
import { demoText as t } from './demo-ru';

export const start = parseDateOnly('2026-12-01');
export const end = parseDateOnly('2026-12-31');
const cash: LedgerAccount = {
  id: accountId('demo'),
  base: 'CASH',
  opening: start,
  balance: kopeks(6000000n),
  limit: ZERO,
  overdueExpense: true,
  overdueIncome: false,
  rules: [],
  typeRules: [],
};

export type DemoEntry = Pick<Operation, 'due' | 'amount'> & { name: string; kind: 'EXPENSE' | 'INCOME' };

export const purchase: DemoEntry = {
  name: t.purchase,
  kind: 'EXPENSE',
  due: parseDateOnly('2026-12-05'),
  amount: kopeks(2000000n),
};

const contract: LoanContract = {
  method: 'DIFFERENTIAL',
  principal: kopeks(200000000n),
  annual: 900,
  basis: 360,
  start: parseDateOnly('2026-11-30'),
  firstDue: parseDateOnly('2026-12-10'),
  months: 50,
};
const schedule = loanSchedule(contract);
const first = schedule[0]!;
export const mortgage: DemoEntry = { name: t.mortgage, kind: 'EXPENSE', due: first.due, amount: first.payment };

export function compareMortgage(entries: DemoEntry[], extra: Kopeks) {
  // Editing or deleting the scheduled payment detaches it from the sample contract.
  if (!entries.includes(mortgage) || extra <= ZERO || extra > first.balance) return;
  const variants = loanPrepayment(contract, first.due, kopeks(first.principal + extra), schedule);
  const interest = (rows: typeof schedule) => rows.reduce((sum, row) => sum + row.interest, 0n);
  const baseline = interest(schedule);
  function describe(rows: typeof schedule) {
    const cost = first.interest + interest(rows);
    return { next: rows[0]?.payment ?? ZERO, count: rows.length, cost, saving: baseline - cost };
  }
  const amended = entries.map((entry) =>
    entry === mortgage ? { ...entry, amount: variants.extra.payment } : entry,
  );
  return {
    lowest: demoForecast(amended).lowest,
    total: variants.extra.payment,
    before: describe(schedule.slice(1)),
    term: describe(variants.term),
    payment: describe(variants.payment),
  };
}

export function family(): DemoEntry[] {
  return [
    mortgage,
    { name: t.firstSalary, kind: 'INCOME', due: parseDateOnly('2026-12-15'), amount: kopeks(9500000n) },
    { name: t.card, kind: 'EXPENSE', due: parseDateOnly('2026-12-18'), amount: kopeks(1200000n) },
    { name: t.secondSalary, kind: 'INCOME', due: parseDateOnly('2026-12-25'), amount: kopeks(8000000n) },
  ];
}

function demoOperations(entries: DemoEntry[]) {
  return entries.map((entry, index) => ({
    ...entry,
    id: operationId(String(index)),
    position: BigInt(index),
    closed: false,
    payments: [],
    accountId: cash.id,
  }));
}

export function demoForecast(entries: DemoEntry[]) {
  const operations = demoOperations(entries);
  const { rows } = ledger([cash], operations, start);
  const lowest = rows.reduce((low, row) => (row.free < low.free ? row : low), { free: cash.balance, date: start });
  return { opening: cash.balance, rows, lowest, closing: rows.at(-1)?.free ?? cash.balance };
}

export function demoPurchaseCheck(entries: DemoEntry[], price: Kopeks): PurchaseCheckResult {
  return purchaseCheck({
    accounts: [cash],
    operations: demoOperations(entries),
    envelopes: [],
    today: start,
    through: end,
    minimum: ZERO,
    price,
    accountId: cash.id,
    categoryId: null,
  });
}
