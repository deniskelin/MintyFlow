import { ru } from '../../ru';
import { baseRevisionsFor, findPriorCommand } from '../dependencies';
import { commandLabel, formatCommandDate } from '../labels';
import { localPayment } from '../optimistic';
import {
  accountExists,
  allowedPortfolio,
  findOperation,
  formatAmount,
  offlineToday,
  stringValue,
  validateAmount,
  validateDate,
} from '../shared';
import { defineOfflineCommand } from './types';

function confirmLabel(body: Record<string, unknown>, sourceName = '') {
  return commandLabel(body, () =>
    ['Подтверждение операции', sourceName, formatAmount(body.amount), formatCommandDate(body)]
      .filter(Boolean)
      .join(' · '),
  );
}

export const operationConfirmCommand = defineOfflineCommand<'operation.confirm'>({
  kind: 'operation.confirm',
  action: 'confirm',
  parse({ snapshot, base, outbox }, request) {
    const body = { ...request.input };
    const portfolioId = request.portfolioId;
    const operationId = request.operationId;
    const portfolio = allowedPortfolio(snapshot, portfolioId);
    const operation = findOperation(snapshot, portfolioId, operationId);
    if (!operation) throw new Error(ru.offlineQueueInvalid);
    validateDate(body.date);
    validateAmount(body.amount);
    if (operation.closed || operation.cancelled || operation.group) throw new Error(ru.offlineQueueInvalid);
    if (
      body.accountId !== undefined &&
      body.accountId !== '' &&
      typeof body.accountId === 'string' &&
      !accountExists(portfolio, body.accountId)
    )
      throw new Error(ru.offlineQueueInvalid);
    const targetIds = [operationId];
    const prior = findPriorCommand(outbox, targetIds, undefined);
    const baseRevisions = prior ? undefined : baseRevisionsFor(base, [operationId], undefined);
    return {
      portfolioId,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds,
      summary: confirmLabel(body, operation.name),
      dependsOn: prior ? [prior.id] : [],
      result: undefined,
    };
  },
  optimistic({ command, portfolio }) {
    const body = command.body;
    const date = stringValue(body.date, offlineToday());
    const amount = stringValue(body.amount, '0');
    const operations = portfolio.operations;
    const id = command.targetIds[0];
    const operation = operations.find((item) => item.id === id);
    if (!operation) return;
    const accountId = stringValue(body.accountId) || operation.accountId;
    if (!accountId) return;
    const paid = (operation.payments ?? []).reduce((sum, payment) => {
      try {
        return sum + BigInt(String(payment.amount));
      } catch {
        return sum;
      }
    }, 0n);
    const value = (() => {
      try {
        return BigInt(amount);
      } catch {
        return 0n;
      }
    })();
    const outstanding =
      operation.closed || operation.cancelled || paid >= BigInt(operation.amount)
        ? 0n
        : BigInt(operation.amount) - paid;
    const choice = stringValue(body.remainder, 'FINISH');
    const closed = value >= outstanding || choice === 'FINISH';
    const due = !closed && choice === 'MOVE' ? stringValue(body.nextDate, operation.due) : operation.due;
    operation.closed = closed;
    operation.due = due;
    operation.payments = [
      ...(operation.payments ?? []),
      localPayment(operation.id, accountId, date, amount, (operation.payments?.length ?? 0) + 1),
    ];
  },
  label: confirmLabel,
});
