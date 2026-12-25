import { ru } from '../../ru';
import { baseRevisionsFor, findPriorCommand } from '../dependencies';
import { commandLabel, formatCommandDate } from '../labels';
import { nextPosition } from '../optimistic';
import {
  accountExists,
  allowedPortfolio,
  findOperation,
  formatAmount,
  isUuid,
  offlineToday,
  stringValue,
  validateAmount,
  validateDate,
} from '../shared';
import { defineOfflineCommand } from './types';

function refundLabel(body: Record<string, unknown>, sourceName = '') {
  return commandLabel(body, () =>
    ['Возврат', sourceName, formatAmount(body.amount), formatCommandDate(body)].filter(Boolean).join(' · '),
  );
}

export const operationRefundCommand = defineOfflineCommand<'operation.refund'>({
  kind: 'operation.refund',
  action: 'refund',
  parse({ snapshot, base, outbox, newId }, request) {
    const body = { ...request.input };
    const portfolioId = request.portfolioId;
    const operationId = request.operationId;
    const portfolio = allowedPortfolio(snapshot, portfolioId);
    const operation = findOperation(snapshot, portfolioId, operationId);
    if (!operation) throw new Error(ru.offlineQueueInvalid);
    validateDate(body.date);
    validateAmount(body.amount);
    if (operation.kind !== 'EXPENSE') throw new Error(ru.offlineQueueInvalid);
    if (typeof body.id !== 'string' || !isUuid(body.id)) body.id = newId();
    if (typeof body.accountId === 'string' && body.accountId && !accountExists(portfolio, body.accountId))
      throw new Error(ru.offlineQueueInvalid);
    const targetIds = [operationId, String(body.id)];
    const prior = findPriorCommand(outbox, targetIds, undefined);
    const baseRevisions = prior ? undefined : baseRevisionsFor(base, [operationId], undefined);
    return {
      portfolioId,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds,
      summary: refundLabel(body, operation.name),
      dependsOn: prior ? [prior.id] : [],
      result: { id: body.id },
    };
  },
  optimistic({ command, portfolio }) {
    const body = command.body;
    const date = stringValue(body.date, offlineToday());
    const amount = stringValue(body.amount, '0');
    const operations = portfolio.operations;
    const source = operations.find((item) => item.id === command.targetIds[0]);
    if (!source) return;
    const id = stringValue(body.id, command.id);
    if (operations.some((item) => item.id === id)) return;
    if (body.cancelRemainder === true) {
      source.cancelled = true;
      source.exception = !!source.seriesId;
    }
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind: 'REFUND',
      name: source.name,
      comment: '',
      categoryId: source.categoryId ?? null,
      accountId: stringValue(body.accountId) || null,
      planned: date,
      due: date,
      amount,
      position: nextPosition(operations),
      revision: 0,
      closed: false,
      cancelled: false,
      sourceId: source.id,
      tags: source.tags ?? [],
      payments: [],
      splits: [],
    });
  },
  label: refundLabel,
});
