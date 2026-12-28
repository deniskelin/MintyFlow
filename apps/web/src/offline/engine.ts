import { ru } from '../ru';
import { commandForAction, commandForKind } from './commands';
import type {
  OfflineCommandContext,
  OfflineCommandEditPatch,
  OfflineCommandRequest,
  OfflineSnapshot,
  OutboxAction,
  OutboxCommand,
  ParsedOfflineCommand,
} from './types';

export { baseRevisionsFor, findPriorCommand } from './dependencies';

export function parseOfflineCommand(
  context: OfflineCommandContext,
  request: OfflineCommandRequest,
  endpoint: string,
): ParsedOfflineCommand {
  if ('operationId' in request) {
    const portfolio = context.snapshot.portfolios.find((p) => p.id === request.portfolioId);
    const operation = portfolio?.operations.find((op) => op.id === request.operationId);
    if (
      operation?.accountId &&
      portfolio?.types.some((t) =>
        t.accounts.some((a) => a.id === operation.accountId && a.currency && a.currency !== 'RUB'),
      )
    )
      throw new Error(ru.offlineReadOnly);
  }
  const command = commandForKind(request.kind);
  if (!command) throw new Error(ru.offlineReadOnly);
  const parsed = command.parse(context, request);
  return { action: command.action, endpoint, ...parsed };
}

export function labelForAction(action: OutboxAction, body: Record<string, unknown>, sourceName = '') {
  return commandForAction(action)?.label(body, sourceName) ?? '';
}

function applyOptimisticCommand(snapshot: OfflineSnapshot, command: OutboxCommand) {
  const portfolio = snapshot.portfolios.find((item) => item.id === command.portfolioId) ?? snapshot.portfolios[0];
  if (!portfolio) return;
  commandForAction(command.action)?.optimistic({ snapshot, command, portfolio });
}

export function projectOfflineSnapshot(base: OfflineSnapshot, outbox: OutboxCommand[]) {
  const snapshot = JSON.parse(JSON.stringify(base)) as OfflineSnapshot;
  const commands = [...outbox]
    .filter((command) => command.status === 'pending' || command.status === 'sending')
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const command of commands) applyOptimisticCommand(snapshot, command);
  return snapshot;
}

export function commandCanRebase(command: OutboxCommand) {
  const definition = commandForAction(command.action);
  return definition?.canRebase ? definition.canRebase(command) : command.body.loanRevision === undefined;
}

export function isCommandConflict(command: OutboxCommand, status: number) {
  const definition = commandForAction(command.action);
  return definition?.isConflict
    ? definition.isConflict(command, status)
    : status === 409 || (command.body.loanRevision !== undefined && [403, 404].includes(status));
}

export function commandConflictMessage(command: OutboxCommand) {
  return (
    commandForAction(command.action)?.conflictMessage?.(command) ??
    (command.body.loanRevision !== undefined ? ru.offlineLoanConflict : ru.opConflict)
  );
}

export function commandStillPermitted(command: OutboxCommand, snapshot: OfflineSnapshot, available: Set<string>) {
  return commandForAction(command.action)?.stillPermitted?.(command, snapshot, available) ?? true;
}

export function applyCommandEdit(
  action: OutboxAction,
  body: Record<string, unknown>,
  patch: OfflineCommandEditPatch,
) {
  const definition = commandForAction(action);
  if (definition?.applyEdit) return definition.applyEdit(body, patch);
  const next = { ...body };
  if (patch.amount !== undefined) next.amount = patch.amount;
  if (patch.date !== undefined) next.date = patch.date;
  return next;
}

export function commandServerState(
  command: OutboxCommand,
  snapshot: OfflineSnapshot,
  describeOperation: (operationId: string) => string,
) {
  return commandForAction(command.action)?.describeServerState?.(command, snapshot, describeOperation);
}
