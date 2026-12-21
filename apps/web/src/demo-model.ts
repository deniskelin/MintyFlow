import {
  accountId,
  kopeks,
  ledger,
  operationId,
  parseDateOnly,
  ZERO,
  type LedgerAccount,
  type Operation,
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

export function family(): DemoEntry[] {
  return [
    { name: t.mortgage, kind: 'EXPENSE', due: parseDateOnly('2026-12-10'), amount: kopeks(4500000n) },
    { name: t.firstSalary, kind: 'INCOME', due: parseDateOnly('2026-12-15'), amount: kopeks(9500000n) },
    { name: t.card, kind: 'EXPENSE', due: parseDateOnly('2026-12-18'), amount: kopeks(1200000n) },
    { name: t.secondSalary, kind: 'INCOME', due: parseDateOnly('2026-12-25'), amount: kopeks(8000000n) },
  ];
}

export function demoForecast(entries: DemoEntry[]) {
  const operations = entries.map((entry, index) => ({
    ...entry,
    id: operationId(String(index)),
    position: BigInt(index),
    closed: false,
    payments: [],
    accountId: cash.id,
  }));
  const { rows } = ledger([cash], operations, start);
  const lowest = rows.reduce((low, row) => (row.free < low.free ? row : low), { free: cash.balance, date: start });
  return { opening: cash.balance, rows, lowest, closing: rows.at(-1)?.free ?? cash.balance };
}
