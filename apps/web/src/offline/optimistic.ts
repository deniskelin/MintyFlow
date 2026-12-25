import type { ReadOperation } from '@mintyflow/core';
import { stringValue } from './shared';

export function nextPosition(operations: ReadOperation[]) {
  let max = 0n;
  for (const operation of operations) {
    try {
      const value = BigInt(operation.position);
      if (value > max) max = value;
    } catch {
      /* Пропускаем некорректную позицию. */
    }
  }
  return String(max + 1n);
}

export function localPayment(
  operationId: string,
  accountId: string,
  date: string,
  amount: string,
  position: number,
) {
  return {
    id: `${operationId}-pay-${position}`,
    operationId,
    accountId,
    date,
    amount,
    batch: null,
  };
}

export function localSplit(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((part): part is Record<string, unknown> => !!part && typeof part === 'object')
    .map((part) => ({ categoryId: stringValue(part.categoryId), amount: stringValue(part.amount) }))
    .filter((part) => part.categoryId && part.amount);
}
