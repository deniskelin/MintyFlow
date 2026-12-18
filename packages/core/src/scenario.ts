import { kopeks, ZERO, type AccountId, type DateOnly, type Kopeks, type OperationId } from './domain.js';
import type { Operation } from './index.js';

export type ScenarioOverlay =
  | {
      type: 'ADD';
      id: OperationId;
      kind: 'INCOME' | 'EXPENSE';
      amount: Kopeks;
      date: DateOnly;
      accountId: AccountId | null;
    }
  | { type: 'EDIT'; operationId: OperationId; amount?: Kopeks; date?: DateOnly }
  | { type: 'CANCEL'; operationId: OperationId };

function editable(op: Operation) {
  return !op.closed && !op.cancelled && !op.group && (op.kind === 'INCOME' || op.kind === 'EXPENSE');
}

function paidOf(op: Operation) {
  let paid = ZERO;
  for (const payment of op.payments) paid = kopeks(paid + payment.amount);
  return paid;
}

/**
 * Накладывает сценарные изменения на операции портфеля, не меняя исходный массив.
 * Фактические подтверждения сохраняются: отмена убирает только открытый остаток,
 * а изменение суммы задаёт новый ожидаемый остаток поверх уже оплаченного.
 */
export function applyScenario(
  operations: readonly Operation[],
  changes: readonly ScenarioOverlay[],
  today: DateOnly,
): Operation[] {
  const cancels = new Set<OperationId>();
  const edits = new Map<OperationId, Extract<ScenarioOverlay, { type: 'EDIT' }>>();
  for (const change of changes) {
    if (change.type === 'CANCEL') {
      cancels.add(change.operationId);
      edits.delete(change.operationId);
    } else if (change.type === 'EDIT' && !cancels.has(change.operationId)) {
      edits.set(change.operationId, change);
    }
  }
  const existing = operations.map((op) => {
    if (cancels.has(op.id)) {
      if (!editable(op)) return op;
      return { ...op, cancelled: true };
    }
    const edit = edits.get(op.id);
    if (!edit || !editable(op)) return op;
    const amount = edit.amount === undefined ? op.amount : kopeks(paidOf(op) + edit.amount);
    return { ...op, amount, due: edit.date ?? op.due };
  });
  const seen = new Set<OperationId>();
  let position = operations.reduce((max, op) => (op.position > max ? op.position : max), 0n) + 1n;
  const added: Operation[] = [];
  for (const change of changes) {
    if (change.type !== 'ADD' || seen.has(change.id) || change.date < today) continue;
    seen.add(change.id);
    added.push({
      id: change.id,
      position: position++,
      kind: change.kind,
      group: null,
      cancelled: false,
      due: change.date,
      amount: change.amount,
      accountId: change.accountId,
      closed: false,
      payments: [],
    });
  }
  return [...existing, ...added];
}
