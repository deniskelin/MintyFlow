import { ru } from '../../ru';
import { baseRevisionsFor, findPriorCommand } from '../dependencies';
import { commandLabel } from '../labels';
import { allowedPortfolio, findOperation } from '../shared';
import { defineOfflineCommand } from './types';

function cancelLabel(body: Record<string, unknown>, sourceName = '') {
  return commandLabel(body, () => ['Отмена плана операции', sourceName].filter(Boolean).join(' · '));
}

export const operationCancelCommand = defineOfflineCommand<'operation.cancel'>({
  kind: 'operation.cancel',
  action: 'cancel',
  parse({ snapshot, base, outbox }, request) {
    const body = { ...request.input };
    const portfolioId = request.portfolioId;
    const operationId = request.operationId;
    allowedPortfolio(snapshot, portfolioId);
    const operation = findOperation(snapshot, portfolioId, operationId);
    if (!operation) throw new Error(ru.offlineQueueInvalid);
    if (operation.closed || operation.cancelled || operation.group) throw new Error(ru.offlineQueueInvalid);
    const targetIds = [operationId];
    const prior = findPriorCommand(outbox, targetIds, undefined);
    const baseRevisions = prior ? undefined : baseRevisionsFor(base, [operationId], undefined);
    return {
      portfolioId,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds,
      summary: cancelLabel(body, operation.name),
      dependsOn: prior ? [prior.id] : [],
      result: undefined,
    };
  },
  optimistic({ command, portfolio }) {
    const operation = portfolio.operations.find((item) => item.id === command.targetIds[0]);
    if (operation) {
      operation.cancelled = true;
      operation.exception = !!operation.seriesId;
    }
  },
  label: cancelLabel,
});
