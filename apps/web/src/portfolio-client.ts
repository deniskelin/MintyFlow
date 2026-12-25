import {
  prepaymentReviewSchema,
  debtReviewSchema,
  type DebtInput,
  type DebtReview,
  type DebtApply,
  type Prepayment,
  type PrepaymentReview,
  type PrepaymentApply,
  loanPlanSchema,
  loanImpactSchema,
  type LoanPlanView,
  type LoanProposal,
  type LoanImpact,
  acceptResponse,
  accountBalanceResponseSchema,
  analyticsReportSchema,
  creditReportSchema,
  creditPreviewSchema,
  type CreditPreview,
  creditSpendResponseSchema,
  creditStatementResponseSchema,
  detailedProjectionDayListSchema,
  envelopeSchema,
  exportRowListSchema,
  goalViewListSchema,
  groupResponse,
  historyRowListSchema,
  idResponse,
  importConfirmResponseSchema,
  importPreviewResponseSchema,
  invitationResponse,
  movePreviewSchema,
  occurrenceListSchema,
  okResponse,
  planGoalSchema,
  planScenarioSchema,
  planSnapshotSchema,
  portfolioPresentSchema,
  portfolioSpendingResponseSchema,
  portfolioRouteMount,
  restoredResponseSchema,
  revisionResponse,
  routeAddress,
  scenarioCompareSchema,
  scenarioListSchema,
  snapshotCompareSchema,
  snapshotListSchema,
  spendingResponseSchema,
  undoResponseSchema,
  workspaceDataSchema,
  type AnalyticsReport,
  type AccountBalance,
  type CreditReport,
  type Envelope,
  type ExportRow,
  type GoalView,
  type HistoryRow,
  type MovePreview,
  type Occurrence,
  type PlanGoal,
  type PlanScenario,
  type PlanSnapshot,
  type Portfolio,
  type PortfolioSpendingResult,
  type ProjectionDay,
  type ScenarioCompare,
  type SnapshotCompare,
  type SpendingResult,
  type StatementComparison,
  type CreditSpendResponse,
  type IntroInput,
  type WorkspaceData,
} from '@mintyflow/contracts';
import type { ResponseSchema } from './api';
import { offlineFinance, offlineRuntimeSnapshot, syncOfflineCache } from './offline';
import {
  offlineCommandPath,
  offlineReadPath,
  type OfflineCommandRequest,
  type OfflineReadRequest,
} from './offline-projection';
import { enqueueOfflineCommand, syncOfflineOutbox } from './offline-queue';
import { ru } from './ru';

export type PortfolioErrorKind =
  | 'file-stale'
  | 'file-size'
  | 'negative-warning'
  | 'negative-blocked'
  | 'calendar-conflict'
  | 'card-conflict'
  | 'series-conflict'
  | 'duplicate-template'
  | 'history-conflict'
  | 'reconcile-conflict'
  | 'archive-conflict'
  | 'operation-conflict'
  | 'already-joined'
  | 'expired-invite'
  | 'confirm-error'
  | 'too-many'
  | 'bad-data'
  | 'denied'
  | 'connection'
  | 'conflict';

export class PortfolioClientError extends Error {
  constructor(
    readonly kind: PortfolioErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'PortfolioClientError';
  }
}

export type PortfolioTransportRequest = {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
};

export type PortfolioTransportResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type PortfolioTransport = (request: PortfolioTransportRequest) => Promise<PortfolioTransportResponse>;

export const fetchTransport: PortfolioTransport = (request) =>
  fetch(request.url, {
    method: request.method,
    headers: request.headers,
    ...(request.body !== undefined ? { body: request.body } : {}),
    signal: AbortSignal.timeout(request.timeoutMs),
  });

export function createMemoryTransport(
  handler: (request: PortfolioTransportRequest) => { status?: number; body?: unknown } | undefined,
): PortfolioTransport {
  return (request) => {
    const reply = handler(request) ?? { status: 404, body: undefined };
    const status = reply.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(reply.body),
    });
  };
}

type ConflictKind =
  | 'duplicate'
  | 'operation'
  | 'card'
  | 'series'
  | 'calendar'
  | 'template'
  | 'history'
  | 'reconcile'
  | 'archive'
  | 'file-stale'
  | 'accept';

const conflicts: Record<ConflictKind, { kind: PortfolioErrorKind; message: string }> = {
  duplicate: { kind: 'conflict', message: ru.duplicate },
  operation: { kind: 'operation-conflict', message: ru.opConflict },
  card: { kind: 'card-conflict', message: ru.cardConflict },
  series: { kind: 'series-conflict', message: ru.seriesConflict },
  calendar: { kind: 'calendar-conflict', message: ru.calConflict },
  template: { kind: 'duplicate-template', message: ru.duplicateTemplate },
  history: { kind: 'history-conflict', message: ru.historyConflict },
  reconcile: { kind: 'reconcile-conflict', message: ru.reconcileConflict },
  archive: { kind: 'archive-conflict', message: ru.archiveConflict },
  'file-stale': { kind: 'file-stale', message: ru.fileStale },
  accept: { kind: 'already-joined', message: ru.alreadyJoined },
};

type RequestOptions<T> = {
  method?: 'GET' | 'POST';
  path: string;
  schema: ResponseSchema<T> | null;
  body?: object;
  timeoutMs?: number;
  conflict?: ConflictKind;
  fileSize?: boolean;
  confirmUnauthorized?: boolean;
  offlineRead?: OfflineReadRequest | undefined;
  offlineCommand?: OfflineCommandRequest | undefined;
};

export type PortfolioClient = ReturnType<typeof createPortfolioClient>;

export function createPortfolioClient(transport: PortfolioTransport = fetchTransport) {
  async function request<T>(options: RequestOptions<T>): Promise<T> {
    if (offlineRuntimeSnapshot()) {
      const result =
        options.body !== undefined
          ? await enqueueOfflineCommand(options.offlineCommand)
          : offlineFinance(options.offlineRead);
      if (result === undefined) return undefined as T;
      return options.schema ? options.schema.parse(result) : (undefined as T);
    }
    const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
    const response = await transport({
      method,
      url: portfolioRouteMount + options.path,
      headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      timeoutMs: options.timeoutMs ?? 10000,
    });
    if (response.status === 422) {
      const error: unknown = await response.json();
      const negative = !!error && typeof error === 'object' && 'code' in error && error.code === 'negative';
      throw negative
        ? new PortfolioClientError('negative-warning', ru.negativeWarning)
        : new PortfolioClientError('negative-blocked', ru.negativeBlocked);
    }
    if (response.status === 413 && options.fileSize) {
      throw new PortfolioClientError('file-size', ru.fileSize);
    }
    if (response.status === 409) {
      const conflict = conflicts[options.conflict ?? 'duplicate'];
      throw new PortfolioClientError(conflict.kind, conflict.message);
    }
    if (response.status === 410) {
      throw new PortfolioClientError('expired-invite', ru.expiredInvite);
    }
    if (response.status === 401 && options.confirmUnauthorized) {
      throw new PortfolioClientError('confirm-error', ru.confirmError);
    }
    if (response.status === 429) {
      throw new PortfolioClientError('too-many', ru.tooMany);
    }
    if (response.status === 400) {
      throw new PortfolioClientError('bad-data', ru.badData);
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw new PortfolioClientError('denied', ru.denied);
    }
    if (!response.ok) {
      throw new PortfolioClientError('connection', ru.connectionError);
    }
    void syncOfflineCache();
    void syncOfflineOutbox();
    if (response.status === 204) return undefined as T;
    if (!options.schema) return undefined as T;
    const payload: unknown = await response.json();
    return options.schema.parse(payload);
  }

  return {
    workspace: (date: string, today: string) => {
      const read: OfflineReadRequest = { kind: 'workspace', date, today };
      return request<WorkspaceData>({
        path: offlineReadPath(read),
        schema: workspaceDataSchema,
        offlineRead: read,
      });
    },

    projection: (portfolioId: string, date: string, today: string) => {
      const read: OfflineReadRequest = { kind: 'projection', portfolioId, date, today };
      return request<Portfolio>({
        path: offlineReadPath(read),
        schema: portfolioPresentSchema,
        offlineRead: read,
      });
    },

    accountBalance: (portfolioId: string, accountId: string, date: string) => {
      const read: OfflineReadRequest = { kind: 'accountBalance', portfolioId, accountId, date };
      return request<AccountBalance>({
        path: offlineReadPath(read),
        schema: accountBalanceResponseSchema,
        offlineRead: read,
      });
    },

    createPortfolio: (input: object) =>
      request<Portfolio>({
        path: routeAddress('portfolios.create', { relativeTo: portfolioRouteMount }),
        body: input,
        schema: portfolioPresentSchema,
      }),

    updatePortfolio: (portfolioId: string, input: object) =>
      request<Portfolio>({
        path: routeAddress('portfolios.settings.save', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: portfolioPresentSchema,
      }),

    saveCategory: (portfolioId: string, categoryId: string | undefined, input: object) =>
      request<void>({
        path: categoryId
          ? routeAddress('portfolios.categories.item.save', {
              params: { id: portfolioId, category: categoryId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('portfolios.categories.save', {
              params: { id: portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: null,
      }),

    saveAccount: (portfolioId: string, accountId: string | undefined, input: object) =>
      request<void>({
        path: accountId
          ? routeAddress('portfolios.accounts.item.save', {
              params: { portfolioId, id: accountId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('portfolios.accounts.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: null,
      }),

    saveAccountType: (portfolioId: string, typeId: string | undefined, input: object) =>
      request<void>({
        path: typeId
          ? routeAddress('portfolios.types.item.save', {
              params: { portfolioId, id: typeId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('portfolios.types.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: null,
      }),

    reconcileAccount: (portfolioId: string, accountId: string, input: object) =>
      request<{ id: string }>({
        path: routeAddress('accounts.reconcile', {
          params: { portfolioId, id: accountId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'reconcile',
      }),

    archiveAccount: (portfolioId: string, accountId: string, input: object) =>
      request<void>({
        path: routeAddress('accounts.archive', {
          params: { portfolioId, id: accountId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'archive',
      }),

    intro: (body: IntroInput) =>
      request<void>({
        path: routeAddress('portfolios.intro', { relativeTo: portfolioRouteMount }),
        body,
        schema: null,
      }),
    skipOnboarding: () =>
      request<void>({
        path: routeAddress('portfolios.skip', { relativeTo: portfolioRouteMount }),
        body: {},
        schema: null,
      }),

    selectPortfolios: (ids: string[] | undefined) =>
      request<void>({
        path: routeAddress('portfolios.selection.save', { relativeTo: portfolioRouteMount }),
        body: { ids },
        schema: null,
      }),

    changeLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        path: routeAddress('portfolios.lifecycle', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        confirmUnauthorized: true,
      }),

    createTransfer: (input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'transfer.create',
        input: input as Record<string, unknown>,
      };
      return request<{ group: string }>({
        path: offlineCommandPath(command),
        body: input,
        schema: groupResponse,
        conflict: 'operation',
        offlineCommand: command,
      });
    },

    confirmTransfer: (groupId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'transfer.confirm',
        groupId,
        input: input as Record<string, unknown>,
      };
      return request<void>({
        path: offlineCommandPath(command),
        body: input,
        schema: null,
        conflict: 'operation',
        offlineCommand: command,
      });
    },

    createOperation: (portfolioId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.create',
        portfolioId,
        input: input as Record<string, unknown>,
      };
      return request<{ id: string }>({
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        offlineCommand: command,
      });
    },

    confirmOperation: (portfolioId: string, operationId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.confirm',
        portfolioId,
        operationId,
        input: input as Record<string, unknown>,
      };
      return request<{ id: string }>({
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        offlineCommand: command,
      });
    },

    cancelOperation: (portfolioId: string, operationId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.cancel',
        portfolioId,
        operationId,
        input: input as Record<string, unknown>,
      };
      return request<void>({
        path: offlineCommandPath(command),
        body: input,
        schema: null,
        conflict: 'operation',
        offlineCommand: command,
      });
    },

    refundOperation: (portfolioId: string, operationId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.refund',
        portfolioId,
        operationId,
        input: input as Record<string, unknown>,
      };
      return request<{ id: string }>({
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        offlineCommand: command,
      });
    },

    orderOperations: (portfolioId: string, input: object) =>
      request<void>({
        path: routeAddress('operations.order', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'operation',
      }),

    batchOperations: (portfolioId: string, input: object) =>
      request<void>({
        path: routeAddress('operations.batch', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        timeoutMs: 25000,
        conflict: 'operation',
      }),

    saveTemplate: (portfolioId: string, operationId: string, input: object) =>
      request<{ id: string }>({
        path: routeAddress('operations.templates.save', {
          params: { portfolioId, id: operationId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'template',
      }),

    removeTemplate: (portfolioId: string, templateId: string) =>
      request<void>({
        path: routeAddress('operations.templates.remove', {
          params: { portfolioId, id: templateId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
        conflict: 'operation',
      }),

    previewCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditPreview>({
        path: routeAddress('credit.preview', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditPreviewSchema,
        conflict: 'card',
      }),
    saveCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport>({
        path: routeAddress('credit.save', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditReportSchema,
        conflict: 'card',
      }),

    reconcileCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport | StatementComparison>({
        path: routeAddress('credit.statement', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditStatementResponseSchema,
        conflict: 'card',
      }),

    spendCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditSpendResponse>({
        path: routeAddress('credit.spend', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditSpendResponseSchema,
        conflict: 'card',
      }),

    previewSeries: (portfolioId: string, schedule: object) =>
      request<Occurrence[]>({
        path: routeAddress('series.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { schedule },
        schema: occurrenceListSchema,
      }),

    createSeries: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        path: routeAddress('series.create', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'series',
      }),

    changeSeries: (portfolioId: string, seriesId: string, input: object) =>
      request<{ revision: number }>({
        path: routeAddress('series.change', {
          params: { portfolioId, id: seriesId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: revisionResponse,
        conflict: 'series',
      }),

    applyCalendar: (portfolioId: string, action: string) =>
      request<{ ok: boolean }>({
        path: routeAddress('calendar.apply', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { action },
        schema: okResponse,
      }),

    previewMove: (portfolioId: string, input: object) =>
      request<MovePreview>({
        path: routeAddress('calendar.move', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: movePreviewSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    confirmMove: (portfolioId: string, input: object) =>
      request<{ undo: string }>({
        path: routeAddress('calendar.move', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: undoResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    undoMove: (portfolioId: string, operationId: string, undo: string) =>
      request<{ restored: boolean }>({
        path: routeAddress('calendar.move', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { id: operationId, undo },
        schema: restoredResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    history: (portfolioId: string) =>
      request<HistoryRow[]>({
        path: routeAddress('operations.history', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: historyRowListSchema,
      }),

    operationsLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        path: routeAddress('operations.lifecycle', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'history',
        confirmUnauthorized: true,
      }),

    importPreview: (portfolioId: string, input: object) =>
      request<{ token: string; duplicates: number[] }>({
        path: routeAddress('portfolios.operations.import', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: importPreviewResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
      }),

    importConfirm: (portfolioId: string, input: object) =>
      request<{ created: number }>({
        path: routeAddress('portfolios.operations.import', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: importConfirmResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
      }),

    exportOperations: (input: object) =>
      request<ExportRow[]>({
        path: routeAddress('portfolios.exchange.export', { relativeTo: portfolioRouteMount }),
        body: input,
        schema: exportRowListSchema,
        timeoutMs: 25000,
      }),

    listGoals: (portfolioId: string, today: string) =>
      request<GoalView[]>({
        path: routeAddress('goals.list', {
          params: { portfolioId },
          query: { today },
          relativeTo: portfolioRouteMount,
        }),
        schema: goalViewListSchema,
      }),

    saveGoal: (portfolioId: string, goalId: string | undefined, input: object) =>
      request<PlanGoal>({
        path: goalId
          ? routeAddress('goals.item.save', {
              params: { portfolioId, id: goalId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('goals.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: planGoalSchema,
      }),

    removeGoal: (portfolioId: string, goalId: string) =>
      request<void>({
        path: routeAddress('goals.remove', {
          params: { portfolioId, id: goalId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    saveEnvelope: (portfolioId: string, input: object) =>
      request<Envelope>({
        path: routeAddress('envelopes.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: envelopeSchema,
      }),

    removeEnvelope: (portfolioId: string, envelopeId: string) =>
      request<void>({
        path: routeAddress('envelopes.remove', {
          params: { portfolioId, id: envelopeId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listSnapshots: (portfolioId: string) =>
      request<PlanSnapshot[]>({
        path: routeAddress('snapshots.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: snapshotListSchema,
      }),

    createSnapshot: (portfolioId: string, input: object) =>
      request<PlanSnapshot>({
        path: routeAddress('snapshots.create', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: planSnapshotSchema,
      }),

    removeSnapshot: (portfolioId: string, snapshotId: string) =>
      request<void>({
        path: routeAddress('snapshots.remove', {
          params: { portfolioId, id: snapshotId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    compareSnapshot: (portfolioId: string, snapshotId: string, today: string, horizon: string) =>
      request<SnapshotCompare>({
        path: routeAddress('snapshots.compare', {
          params: { portfolioId, id: snapshotId },
          query: { today, horizon },
          relativeTo: portfolioRouteMount,
        }),
        schema: snapshotCompareSchema,
      }),

    previewDebts: (portfolioId: string, body: DebtInput) =>
      request<DebtReview>({
        path: routeAddress('debtStrategies.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: debtReviewSchema,
        conflict: 'operation',
      }),
    applyDebts: (portfolioId: string, body: DebtApply) =>
      request<void>({
        path: routeAddress('debtStrategies.apply', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    previewPrepayment: (portfolioId: string, id: string, body: Prepayment) =>
      request<PrepaymentReview>({
        path: routeAddress('loans.prepayment.preview', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: prepaymentReviewSchema,
        conflict: 'operation',
      }),
    applyPrepayment: (portfolioId: string, id: string, body: PrepaymentApply) =>
      request<void>({
        path: routeAddress('loans.prepayment.apply', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    loanPlan: (portfolioId: string, id: string) => {
      const read: OfflineReadRequest = { kind: 'loanPlan', portfolioId, accountId: id };
      return request<LoanPlanView>({
        path: offlineReadPath(read),
        schema: loanPlanSchema,
        offlineRead: read,
      });
    },
    previewLoan: (portfolioId: string, id: string, body: LoanProposal) =>
      request<LoanImpact>({
        path: routeAddress('loans.preview', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: loanImpactSchema,
        conflict: 'operation',
      }),
    applyLoan: (portfolioId: string, id: string, body: LoanProposal & { token: string }) =>
      request<void>({
        path: routeAddress('loans.apply', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    listScenarios: (portfolioId: string) =>
      request<PlanScenario[]>({
        path: routeAddress('scenarios.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: scenarioListSchema,
      }),

    saveScenario: (portfolioId: string, scenarioId: string | undefined, input: object) =>
      request<PlanScenario>({
        path: scenarioId
          ? routeAddress('scenarios.item.save', {
              params: { portfolioId, id: scenarioId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('scenarios.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: planScenarioSchema,
      }),

    removeScenario: (portfolioId: string, scenarioId: string) =>
      request<void>({
        path: routeAddress('scenarios.remove', {
          params: { portfolioId, id: scenarioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    compareScenario: (portfolioId: string, scenarioId: string, today: string, horizon: string) =>
      request<ScenarioCompare>({
        path: routeAddress('scenarios.compare', {
          params: { portfolioId, id: scenarioId },
          query: { today, horizon },
          relativeTo: portfolioRouteMount,
        }),
        schema: scenarioCompareSchema,
      }),

    acceptInvitation: (token: string) =>
      request<{ portfolioId: string }>({
        path: routeAddress('portfolios.accept', { relativeTo: portfolioRouteMount }),
        body: { token },
        schema: acceptResponse,
        conflict: 'accept',
      }),

    createInvitation: (portfolioId: string, input: object) =>
      request<{ token: string; expiresAt: string }>({
        path: routeAddress('portfolios.invitations.create', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: invitationResponse,
      }),

    revokeInvitations: (portfolioId: string) =>
      request<void>({
        path: routeAddress('portfolios.invitations.revoke', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    leavePortfolio: (portfolioId: string) =>
      request<void>({
        path: routeAddress('portfolios.leave', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    changeMember: (portfolioId: string, memberId: string, input: object) =>
      request<void>({
        path: routeAddress('portfolios.members.change', {
          params: { id: portfolioId, member: memberId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        confirmUnauthorized: true,
      }),

    forecast: (input: { metric: string; months?: number; start: string; today: string; portfolio?: string }) => {
      const read: OfflineReadRequest = {
        kind: 'forecast',
        input: {
          metric: input.metric,
          months: input.months,
          start: input.start,
          today: input.today,
          portfolio: input.portfolio,
        },
      };
      return request<ProjectionDay[]>({
        path: offlineReadPath(read),
        schema: detailedProjectionDayListSchema,
        offlineRead: read,
      });
    },

    analytics: (input: { from: string; to: string; today: string; portfolio?: string }) => {
      const read: OfflineReadRequest = {
        kind: 'analytics',
        input: { from: input.from, to: input.to, today: input.today, portfolio: input.portfolio },
      };
      return request<AnalyticsReport>({
        path: offlineReadPath(read),
        schema: analyticsReportSchema,
        offlineRead: read,
      });
    },

    spending: (today: string, through: string) => {
      const read: OfflineReadRequest = { kind: 'spending', today, through };
      return request<SpendingResult>({
        path: offlineReadPath(read),
        schema: spendingResponseSchema,
        offlineRead: read,
      });
    },

    portfolioSpending: (portfolioId: string, today: string, through: string, before?: string) => {
      const read: OfflineReadRequest = {
        kind: 'portfolioSpending',
        portfolioId,
        today,
        through,
        before,
      };
      return request<PortfolioSpendingResult>({
        path: offlineReadPath(read),
        schema: portfolioSpendingResponseSchema,
        offlineRead: read,
      });
    },
  };
}

export const portfolioClient = createPortfolioClient();
export const portfolio = portfolioClient;
