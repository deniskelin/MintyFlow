import type { LoanPlanView, LoanRow, Portfolio } from '@mintyflow/contracts';
import type { ReadOperation, ReadType } from '@mintyflow/core';

export type OfflinePortfolio = Omit<
  Portfolio,
  'types' | 'accounts' | 'rows' | 'totals' | 'cancelledTransfers' | 'credits'
> & {
  types: ReadType[];
  operations: ReadOperation[];
  credits: unknown[];
  loanPlans?: Record<
    string,
    Pick<LoanPlanView, 'terms' | 'sourceId' | 'revision'> & {
      rows: (LoanRow & { group: string; prepaymentSource?: string })[];
    }
  >;
};

export type OfflineSnapshot = {
  userId: string;
  version: string;
  today: string;
  onboarded: boolean;
  allSelected: boolean;
  selection: string[];
  trash: { id: string; name: string; purgeAt: string }[];
  portfolios: OfflinePortfolio[];
};

export type OutboxAction = 'create' | 'confirm' | 'cancel' | 'refund' | 'transfer-create' | 'transfer-confirm';
export type OutboxStatus = 'pending' | 'sending' | 'conflict' | 'error' | 'blocked';
export type OutboxCommand = {
  id: string;
  userId: string;
  createdAt: number;
  action: OutboxAction;
  portfolioId: string;
  endpoint: string;
  body: Record<string, unknown>;
  summary: string;
  targetIds: string[];
  targetGroup?: string | undefined;
  dependsOn: string[];
  status: OutboxStatus;
  error?: string | undefined;
  conflict?: unknown;
  attempts: number;
};

export type OfflineCommandRequest =
  | { kind: 'operation.create'; portfolioId: string; input: Record<string, unknown> }
  | { kind: 'operation.confirm'; portfolioId: string; operationId: string; input: Record<string, unknown> }
  | { kind: 'operation.cancel'; portfolioId: string; operationId: string; input: Record<string, unknown> }
  | { kind: 'operation.refund'; portfolioId: string; operationId: string; input: Record<string, unknown> }
  | { kind: 'transfer.create'; input: Record<string, unknown> }
  | { kind: 'transfer.confirm'; groupId: string; input: Record<string, unknown> };

export type ParsedOfflineCommand = {
  action: OutboxAction;
  portfolioId: string;
  endpoint: string;
  body: Record<string, unknown>;
  targetIds: string[];
  targetGroup?: string | undefined;
  summary: string;
  dependsOn: string[];
  result: unknown;
};

export type OfflineCommandContext = {
  snapshot: OfflineSnapshot;
  base: OfflineSnapshot;
  outbox: OutboxCommand[];
  newId: () => string;
};

export type OfflineCommandEditPatch = {
  amount?: string | undefined;
  name?: string | undefined;
  comment?: string | undefined;
  date?: string | undefined;
};
