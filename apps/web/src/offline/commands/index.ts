import type { OfflineCommandRequest, OutboxAction } from '../types';
import { operationCancelCommand } from './operation-cancel';
import { operationConfirmCommand } from './operation-confirm';
import { operationCreateCommand } from './operation-create';
import { operationRefundCommand } from './operation-refund';
import { transferConfirmCommand } from './transfer-confirm';
import { transferCreateCommand } from './transfer-create';
import type { OfflineCommandDefinition } from './types';

export const offlineCommands: readonly OfflineCommandDefinition[] = [
  operationCreateCommand,
  operationConfirmCommand,
  operationCancelCommand,
  operationRefundCommand,
  transferCreateCommand,
  transferConfirmCommand,
];

const byKind = new Map<OfflineCommandRequest['kind'], OfflineCommandDefinition>(
  offlineCommands.map((command) => [command.kind, command] as const),
);
const byAction = new Map<OutboxAction, OfflineCommandDefinition>(
  offlineCommands.map((command) => [command.action, command] as const),
);

export function commandForKind(kind: OfflineCommandRequest['kind']) {
  return byKind.get(kind);
}

export function commandForAction(action: OutboxAction) {
  return byAction.get(action);
}

export {
  operationCancelCommand,
  operationConfirmCommand,
  operationCreateCommand,
  operationRefundCommand,
  transferConfirmCommand,
  transferCreateCommand,
};
