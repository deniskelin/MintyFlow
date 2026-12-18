import { ZERO, add, kopeks, sub, type DateOnly, type Kopeks, type OperationId } from './domain.js';
import type { Operation } from './index.js';

export type Envelope = {
  id: string;
  categoryId: string;
  from: DateOnly;
  to: DateOnly;
  amount: Kopeks;
};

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
  const byCategory = new Map<string, Envelope[]>();
  for (const envelope of envelopes) {
    const list = byCategory.get(envelope.categoryId);
    if (list) list.push(envelope);
    else byCategory.set(envelope.categoryId, [envelope]);
  }
  const spent = new Map<string, Kopeks>();

  function apply(row: EnvelopeSpendRow) {
    if (!row.included || row.expense === ZERO || !envelopes.length) return;
    for (const share of sharesFor(row, byId)) {
      const matches = byCategory.get(share.categoryId);
      if (!matches) continue;
      for (const envelope of matches) {
        if (row.at < envelope.from || row.at > envelope.to) continue;
        spent.set(envelope.id, kopeks((spent.get(envelope.id) ?? ZERO) + share.amount));
      }
    }
  }

  function reserveAt(date: DateOnly) {
    let reserved = ZERO;
    for (const envelope of envelopes) {
      if (date < envelope.from || date > envelope.to) continue;
      const used = spent.get(envelope.id) ?? ZERO;
      const positive = used > ZERO ? used : ZERO;
      if (positive < envelope.amount) reserved = add(reserved, sub(envelope.amount, positive));
    }
    return reserved;
  }

  return { apply, reserveAt };
}

export type EnvelopeState = ReturnType<typeof envelopeState>;
