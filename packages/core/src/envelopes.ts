import { ZERO, add, kopeks, sub, type DateOnly, type Kopeks, type OperationId } from './domain.js';
import { addCalendarMonths } from './credit.js';
import { monthSpan } from './working-period.js';
import type { Operation } from './index.js';

export type Envelope = {
  id: string;
  categoryId: string;
  deadline?: string | null | undefined;
  rollover?: 'RETURN' | 'CARRY' | 'CAP' | undefined;
  cap?: Kopeks | undefined;
  from: DateOnly;
  to: DateOnly;
  amount: Kopeks;
};

export function monthlyContribution(amount: bigint, start: string, deadline: string) {
  const count = BigInt(monthSpan(start, deadline));
  return kopeks((amount + count - 1n) / count);
}

export type EnvelopeSpendRow = {
  id: OperationId;
  at: DateOnly;
  expense: Kopeks;
  included: boolean;
};

type Share = { categoryId: string; amount: Kopeks };

function allocateShares(total: Kopeks, weights: readonly Kopeks[]): Kopeks[] {
  let sum = 0n;
  for (const weight of weights) sum += weight;
  let cumulative = 0n,
    previous = 0n;
  return weights.map((weight) => {
    cumulative += weight;
    const boundary = (total * cumulative + (total < 0n ? -sum : sum) / 2n) / sum;
    const value = boundary - previous;
    previous = boundary;
    return kopeks(value);
  });
}

function sharesFor(row: EnvelopeSpendRow, operations: ReadonlyMap<string, Operation>): Share[] {
  const operation = operations.get(row.id);
  if (!operation) return [];
  const source = operation.sourceId ? (operations.get(operation.sourceId) ?? operation) : operation;
  const splits = source.splits ?? [];
  if (splits.length) {
    const amounts = allocateShares(
      row.expense,
      splits.map((split) => split.amount),
    );
    return splits.map((split, index) => ({ categoryId: split.categoryId, amount: amounts[index]! }));
  }
  return source.categoryId ? [{ categoryId: source.categoryId, amount: row.expense }] : [];
}

/**
 * Состояние бюджетов-конвертов: накапливает расходы категорий по событиям
 * и считает зарезервированный остаток на любую дату.
 */
export function envelopeState(envelopes: readonly Envelope[], operations: readonly Operation[]) {
  const byId = new Map<string, Operation>(operations.map((operation) => [operation.id, operation]));
  type Month = { key: string; budget?: Envelope; spent: Kopeks };
  const byCategory = new Map<string, Month[]>();
  function slot(months: Month[], key: string) {
    const existing = months.find((month) => month.key === key);
    if (existing) return existing;
    const created: Month = { key, spent: ZERO };
    months.push(created);
    months.sort((a, b) => a.key.localeCompare(b.key));
    return created;
  }
  for (const envelope of envelopes) {
    const months = byCategory.get(envelope.categoryId) ?? [];
    if (envelope.deadline) {
      const count = monthSpan(envelope.from, envelope.deadline);
      const contribution = monthlyContribution(envelope.amount, envelope.from, envelope.deadline);
      let remaining = envelope.amount;
      for (let index = 0; index < count; index++) {
        const key = addCalendarMonths(envelope.from, index).slice(0, 7);
        const amount = remaining < contribution ? remaining : contribution;
        slot(months, key).budget = { ...envelope, amount, rollover: index === count - 1 ? 'RETURN' : 'CARRY' };
        remaining = sub(remaining, amount);
      }
    } else slot(months, envelope.from.slice(0, 7)).budget = envelope;
    byCategory.set(envelope.categoryId, months);
  }
  function apply(row: EnvelopeSpendRow) {
    if (!row.included || row.expense === ZERO || !envelopes.length) return;
    applyShares(row.at, sharesFor(row, byId));
  }
  function applyShares(at: string, shares: Share[]) {
    for (const share of shares) {
      const months = byCategory.get(share.categoryId);
      if (!months || at.slice(0, 7) < months[0]!.key) continue;
      const month = slot(months, at.slice(0, 7));
      month.spent = add(month.spent, share.amount);
    }
  }
  function reserveAt(date: DateOnly, categories?: Map<string, bigint>) {
    let reserved = ZERO;
    const key = date.slice(0, 7);
    for (const [categoryId, months] of byCategory) {
      let carry = ZERO;
      for (const month of months) {
        if (month.key > key) break;
        const budget = month.budget;
        const total = add(carry, budget?.amount ?? ZERO);
        const used = month.spent > ZERO ? month.spent : ZERO;
        carry = used < total ? sub(total, used) : ZERO;
        if (month.key === key) break;
        if (budget) {
          if (!budget.rollover || budget.rollover === 'RETURN') carry = ZERO;
          else if (budget.rollover === 'CAP' && budget.cap !== undefined && carry > budget.cap) carry = budget.cap;
        }
      }
      categories?.set(categoryId, carry);
      reserved = add(reserved, carry);
    }
    return reserved;
  }

  return { apply, applyShares, reserveAt };
}

export type EnvelopeState = ReturnType<typeof envelopeState>;
