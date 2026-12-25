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
  restoredResponseSchema,
  revisionResponse,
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
import { negativeClientKind, negativeOutcomeFromStatus, type NegativeOutcome } from './negative-confirmation';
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
    readonly negativeOutcome?: NegativeOutcome,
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

const encode = (value: string | number) => encodeURIComponent(String(value));

function query(params: Record<string, string | number | undefined>) {
  const entries = Object.entries(params)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]) => key + '=' + encode(value));
  return entries.length ? '?' + entries.join('&') : '';
}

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
      url: '/api/portfolios' + options.path,
      headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      timeoutMs: options.timeoutMs ?? 10000,
    });
    if (response.status === 422) {
      const body: unknown = await response.json();
      const negative = negativeOutcomeFromStatus(response.status, body);
      if (negative) throw new PortfolioClientError(negativeClientKind(negative), negative.message, negative);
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
      request<Portfolio>({ path: '', body: input, schema: portfolioPresentSchema }),

    updatePortfolio: (portfolioId: string, input: object) =>
      request<Portfolio>({
        path: '/' + encode(portfolioId) + '/settings',
        body: input,
        schema: portfolioPresentSchema,
      }),

    saveCategory: (portfolioId: string, categoryId: string | undefined, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/categories' + (categoryId ? '/' + encode(categoryId) : ''),
        body: input,
        schema: null,
      }),

    saveAccount: (portfolioId: string, accountId: string | undefined, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/accounts' + (accountId ? '/' + encode(accountId) : ''),
        body: input,
        schema: null,
      }),

    saveAccountType: (portfolioId: string, typeId: string | undefined, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/types' + (typeId ? '/' + encode(typeId) : ''),
        body: input,
        schema: null,
      }),

    reconcileAccount: (portfolioId: string, accountId: string, input: object) =>
      request<{ id: string }>({
        path: '/' + encode(portfolioId) + '/accounts/' + encode(accountId) + '/reconcile',
        body: input,
        schema: idResponse,
        conflict: 'reconcile',
      }),

    archiveAccount: (portfolioId: string, accountId: string, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/accounts/' + encode(accountId) + '/archive',
        body: input,
        schema: null,
        conflict: 'archive',
      }),

    intro: (body: IntroInput) => request<void>({ path: '/intro', body, schema: null }),
    skipOnboarding: () => request<void>({ path: '/skip', body: {}, schema: null }),

    selectPortfolios: (ids: string[] | undefined) =>
      request<void>({ path: '/selection', body: { ids }, schema: null }),

    changeLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/lifecycle',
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
        path: '/' + encode(portfolioId) + '/operations/order',
        body: input,
        schema: null,
        conflict: 'operation',
      }),

    batchOperations: (portfolioId: string, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/operations/batch',
        body: input,
        schema: null,
        timeoutMs: 25000,
        conflict: 'operation',
      }),

    saveTemplate: (portfolioId: string, operationId: string, input: object) =>
      request<{ id: string }>({
        path: '/' + encode(portfolioId) + '/operations/' + encode(operationId) + '/template',
        body: input,
        schema: idResponse,
        conflict: 'template',
      }),

    removeTemplate: (portfolioId: string, templateId: string) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/operations/templates/' + encode(templateId) + '/remove',
        body: {},
        schema: null,
        conflict: 'operation',
      }),

    previewCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditPreview>({
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId) + '/preview',
        body: input,
        schema: creditPreviewSchema,
        conflict: 'card',
      }),
    saveCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport>({
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId),
        body: input,
        schema: creditReportSchema,
        conflict: 'card',
      }),

    reconcileCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport | StatementComparison>({
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId) + '/statement',
        body: input,
        schema: creditStatementResponseSchema,
        conflict: 'card',
      }),

    spendCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditSpendResponse>({
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId) + '/spend',
        body: input,
        schema: creditSpendResponseSchema,
        conflict: 'card',
      }),

    previewSeries: (portfolioId: string, schedule: object) =>
      request<Occurrence[]>({
        path: '/' + encode(portfolioId) + '/series/preview',
        body: { schedule },
        schema: occurrenceListSchema,
      }),

    createSeries: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        path: '/' + encode(portfolioId) + '/series',
        body: input,
        schema: idResponse,
        conflict: 'series',
      }),

    changeSeries: (portfolioId: string, seriesId: string, input: object) =>
      request<{ revision: number }>({
        path: '/' + encode(portfolioId) + '/series/' + encode(seriesId) + '/change',
        body: input,
        schema: revisionResponse,
        conflict: 'series',
      }),

    applyCalendar: (portfolioId: string, action: string) =>
      request<{ ok: boolean }>({
        path: '/' + encode(portfolioId) + '/calendar',
        body: { action },
        schema: okResponse,
      }),

    previewMove: (portfolioId: string, input: object) =>
      request<MovePreview>({
        path: '/' + encode(portfolioId) + '/calendar/move',
        body: input,
        schema: movePreviewSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    confirmMove: (portfolioId: string, input: object) =>
      request<{ undo: string }>({
        path: '/' + encode(portfolioId) + '/calendar/move',
        body: input,
        schema: undoResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    undoMove: (portfolioId: string, operationId: string, undo: string) =>
      request<{ restored: boolean }>({
        path: '/' + encode(portfolioId) + '/calendar/move',
        body: { id: operationId, undo },
        schema: restoredResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    history: (portfolioId: string) =>
      request<HistoryRow[]>({
        path: '/' + encode(portfolioId) + '/operations/history',
        schema: historyRowListSchema,
      }),

    operationsLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/operations/lifecycle',
        body: input,
        schema: null,
        conflict: 'history',
        confirmUnauthorized: true,
      }),

    importPreview: (portfolioId: string, input: object) =>
      request<{ token: string; duplicates: number[] }>({
        path: '/' + encode(portfolioId) + '/operations/import',
        body: input,
        schema: importPreviewResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
      }),

    importConfirm: (portfolioId: string, input: object) =>
      request<{ created: number }>({
        path: '/' + encode(portfolioId) + '/operations/import',
        body: input,
        schema: importConfirmResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
      }),

    exportOperations: (input: object) =>
      request<ExportRow[]>({
        path: '/exchange/export',
        body: input,
        schema: exportRowListSchema,
        timeoutMs: 25000,
      }),

    listGoals: (portfolioId: string, today: string) =>
      request<GoalView[]>({
        path: '/' + encode(portfolioId) + '/goals' + query({ today }),
        schema: goalViewListSchema,
      }),

    saveGoal: (portfolioId: string, goalId: string | undefined, input: object) =>
      request<PlanGoal>({
        path: '/' + encode(portfolioId) + '/goals' + (goalId ? '/' + encode(goalId) : ''),
        body: input,
        schema: planGoalSchema,
      }),

    removeGoal: (portfolioId: string, goalId: string) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/goals/' + encode(goalId) + '/remove',
        body: {},
        schema: null,
      }),

    saveEnvelope: (portfolioId: string, input: object) =>
      request<Envelope>({
        path: '/' + encode(portfolioId) + '/envelopes',
        body: input,
        schema: envelopeSchema,
      }),

    removeEnvelope: (portfolioId: string, envelopeId: string) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/envelopes/' + encode(envelopeId) + '/remove',
        body: {},
        schema: null,
      }),

    listSnapshots: (portfolioId: string) =>
      request<PlanSnapshot[]>({
        path: '/' + encode(portfolioId) + '/snapshots',
        schema: snapshotListSchema,
      }),

    createSnapshot: (portfolioId: string, input: object) =>
      request<PlanSnapshot>({
        path: '/' + encode(portfolioId) + '/snapshots',
        body: input,
        schema: planSnapshotSchema,
      }),

    removeSnapshot: (portfolioId: string, snapshotId: string) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/snapshots/' + encode(snapshotId) + '/remove',
        body: {},
        schema: null,
      }),

    compareSnapshot: (portfolioId: string, snapshotId: string, today: string, horizon: string) =>
      request<SnapshotCompare>({
        path:
          '/' + encode(portfolioId) + '/snapshots/' + encode(snapshotId) + '/compare' + query({ today, horizon }),
        schema: snapshotCompareSchema,
      }),

    previewDebts: (portfolioId: string, body: DebtInput) =>
      request<DebtReview>({
        path: '/' + encode(portfolioId) + '/debt-strategies/preview',
        body,
        schema: debtReviewSchema,
        conflict: 'operation',
      }),
    applyDebts: (portfolioId: string, body: DebtApply) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/debt-strategies/apply',
        body,
        schema: null,
        conflict: 'operation',
      }),
    previewPrepayment: (portfolioId: string, id: string, body: Prepayment) =>
      request<PrepaymentReview>({
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/prepayment/preview',
        body,
        schema: prepaymentReviewSchema,
        conflict: 'operation',
      }),
    applyPrepayment: (portfolioId: string, id: string, body: PrepaymentApply) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/prepayment/apply',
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
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/preview',
        body,
        schema: loanImpactSchema,
        conflict: 'operation',
      }),
    applyLoan: (portfolioId: string, id: string, body: LoanProposal & { token: string }) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/apply',
        body,
        schema: null,
        conflict: 'operation',
      }),
    listScenarios: (portfolioId: string) =>
      request<PlanScenario[]>({
        path: '/' + encode(portfolioId) + '/scenarios',
        schema: scenarioListSchema,
      }),

    saveScenario: (portfolioId: string, scenarioId: string | undefined, input: object) =>
      request<PlanScenario>({
        path: '/' + encode(portfolioId) + '/scenarios' + (scenarioId ? '/' + encode(scenarioId) : ''),
        body: input,
        schema: planScenarioSchema,
      }),

    removeScenario: (portfolioId: string, scenarioId: string) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/scenarios/' + encode(scenarioId) + '/remove',
        body: {},
        schema: null,
      }),

    compareScenario: (portfolioId: string, scenarioId: string, today: string, horizon: string) =>
      request<ScenarioCompare>({
        path:
          '/' + encode(portfolioId) + '/scenarios/' + encode(scenarioId) + '/compare' + query({ today, horizon }),
        schema: scenarioCompareSchema,
      }),

    acceptInvitation: (token: string) =>
      request<{ portfolioId: string }>({
        path: '/accept',
        body: { token },
        schema: acceptResponse,
        conflict: 'accept',
      }),

    createInvitation: (portfolioId: string, input: object) =>
      request<{ token: string; expiresAt: string }>({
        path: '/' + encode(portfolioId) + '/invitations',
        body: input,
        schema: invitationResponse,
      }),

    revokeInvitations: (portfolioId: string) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/revoke-invitations',
        body: {},
        schema: null,
      }),

    leavePortfolio: (portfolioId: string) =>
      request<void>({ path: '/' + encode(portfolioId) + '/leave', body: {}, schema: null }),

    changeMember: (portfolioId: string, memberId: string, input: object) =>
      request<void>({
        path: '/' + encode(portfolioId) + '/members/' + encode(memberId),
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
