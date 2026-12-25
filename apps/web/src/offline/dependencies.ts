import { groupOperations, stringValue } from './shared';
import type { OfflineSnapshot, OutboxCommand } from './types';

export function baseRevisionsFor(snapshot: OfflineSnapshot, targets: string[], group: string | undefined) {
  const revisions: Record<string, number> = {};
  if (group) {
    for (const item of groupOperations(snapshot, group)) {
      if (typeof item.operation.revision === 'number') revisions[item.operation.id] = item.operation.revision;
    }
    return revisions;
  }
  for (const id of targets) {
    for (const portfolio of snapshot.portfolios) {
      const operation = portfolio.operations.find((item) => item.id === id);
      if (operation && typeof operation.revision === 'number') revisions[id] = operation.revision;
    }
  }
  return revisions;
}

export function findPriorCommand(outbox: OutboxCommand[], targets: string[], group: string | undefined) {
  const targetSet = new Set(targets);
  for (let i = outbox.length - 1; i >= 0; i--) {
    const command = outbox[i];
    if (!command) continue;
    if (group && command.targetGroup === group) return command;
    if (command.targetIds.some((id) => targetSet.has(id))) return command;
    const createdId =
      command.action === 'create' || command.action === 'refund' ? stringValue(command.body.id) : '';
    if (createdId && targetSet.has(createdId)) return command;
    if (command.action === 'transfer-create' && group && command.body.group === group) return command;
  }
  return undefined;
}
