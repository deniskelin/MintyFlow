import type {
  OfflineCommandContext,
  OfflineCommandEditPatch,
  OfflineCommandRequest,
  OfflinePortfolio,
  OfflineSnapshot,
  OutboxAction,
  OutboxCommand,
  ParsedOfflineCommand,
} from '../types';

export type OfflineCommandParseResult = Omit<ParsedOfflineCommand, 'action' | 'endpoint'>;

export type OfflineCommandOptimisticContext = {
  snapshot: OfflineSnapshot;
  command: OutboxCommand;
  portfolio: OfflinePortfolio;
};

export type CommandDefinitionShape<K extends OfflineCommandRequest['kind']> = {
  kind: K;
  action: OutboxAction;
  parse(
    context: OfflineCommandContext,
    request: Extract<OfflineCommandRequest, { kind: K }>,
  ): OfflineCommandParseResult;
  optimistic(context: OfflineCommandOptimisticContext): void;
  label(body: Record<string, unknown>, sourceName?: string): string;
  applyEdit?(body: Record<string, unknown>, patch: OfflineCommandEditPatch): Record<string, unknown>;
  canRebase?(command: OutboxCommand): boolean;
  isConflict?(command: OutboxCommand, status: number): boolean;
  conflictMessage?(command: OutboxCommand): string;
  stillPermitted?(command: OutboxCommand, snapshot: OfflineSnapshot, available: Set<string>): boolean;
  describeServerState?(
    command: OutboxCommand,
    snapshot: OfflineSnapshot,
    describeOperation: (operationId: string) => string,
  ): string | undefined;
};

export type OfflineCommandDefinition = CommandDefinitionShape<OfflineCommandRequest['kind']>;

export function defineOfflineCommand<K extends OfflineCommandRequest['kind']>(
  definition: CommandDefinitionShape<K>,
): OfflineCommandDefinition {
  return definition;
}
