import type {
  OfflineAnalyticsInput,
  OfflineCommandRequest,
  OfflineForecastInput,
  OfflineReadRequest,
} from './offline-projection';

const onlineOnly = { offline: 'online-only' } as const;

type Fields<R, K> = Omit<Extract<R, { kind: K }>, 'kind'>;

function read<K extends OfflineReadRequest['kind'], A extends unknown[]>(
  kind: K,
  fields: (...args: A) => Fields<OfflineReadRequest, K>,
) {
  const offline = 'read';
  return {
    offline,
    kind,
    route: (...args: A) => ({ offline, request: { ...fields(...args), kind } }) as const,
  } as const;
}

function command<K extends OfflineCommandRequest['kind'], A extends unknown[]>(
  kind: K,
  fields: (...args: A) => Fields<OfflineCommandRequest, K>,
) {
  const offline = 'command';
  return {
    offline,
    kind,
    route: (...args: A) => ({ offline, request: { ...fields(...args), kind } }) as const,
  } as const;
}

function commandInput(input: object) {
  return { input: input as Record<string, unknown> };
}

function operation(portfolioId: string, operationId: string, input: object) {
  return { portfolioId, operationId, ...commandInput(input) };
}

type PurchaseInput = Omit<Fields<OfflineReadRequest, 'purchaseCheck'>, 'portfolioId'>;

export const offlineCapabilities = {
  workspace: read('workspace', (date: string, today: string) => ({ date, today })),
  projection: read('projection', (portfolioId: string, date: string, today: string) => ({
    portfolioId,
    date,
    today,
  })),
  accountBalance: read('accountBalance', (portfolioId: string, accountId: string, date: string) => ({
    portfolioId,
    accountId,
    date,
  })),
  loanPlan: read('loanPlan', (portfolioId: string, accountId: string) => ({ portfolioId, accountId })),
  forecast: read('forecast', ({ metric, months, start, today, portfolio, portfolios }: OfflineForecastInput) => ({
    input: { metric, months, start, today, portfolio, portfolios },
  })),
  analytics: read('analytics', ({ from, to, today, portfolio, portfolios }: OfflineAnalyticsInput) => ({
    input: { from, to, today, portfolio, portfolios },
  })),
  spending: read('spending', (today: string, through: string, portfolios?: readonly string[]) => ({
    today,
    through,
    ...(portfolios === undefined ? {} : { portfolios }),
  })),
  portfolioSpending: read(
    'portfolioSpending',
    (portfolioId: string, today: string, through: string, before?: string) => ({
      portfolioId,
      today,
      through,
      before,
    }),
  ),
  purchaseCheck: read(
    'purchaseCheck',
    (portfolioId: string, { today, through, price, accountId, categoryId, date, before }: PurchaseInput) => ({
      portfolioId,
      today,
      through,
      price,
      accountId,
      categoryId,
      date,
      before,
    }),
  ),
  savePurchase: onlineOnly,
  createOperation: command('operation.create', (portfolioId: string, input: object) => ({
    portfolioId,
    ...commandInput(input),
  })),
  confirmOperation: command('operation.confirm', operation),
  cancelOperation: command('operation.cancel', operation),
  refundOperation: command('operation.refund', operation),
  createTransfer: command('transfer.create', commandInput),
  confirmTransfer: command('transfer.confirm', (groupId: string, input: object) => ({
    groupId,
    ...commandInput(input),
  })),
  createPortfolio: onlineOnly,
  updatePortfolio: onlineOnly,
  saveCategory: onlineOnly,
  saveAccount: onlineOnly,
  createAccount: onlineOnly,
  updateAccount: onlineOnly,
  saveAccountType: onlineOnly,
  createBank: onlineOnly,
  updateBank: onlineOnly,
  removeBank: onlineOnly,
  reconcileAccount: onlineOnly,
  archiveAccount: onlineOnly,
  intro: onlineOnly,
  skipOnboarding: onlineOnly,
  selectPortfolios: onlineOnly,
  changeLifecycle: onlineOnly,
  orderOperations: onlineOnly,
  batchOperations: onlineOnly,
  setOperationPayer: onlineOnly,
  editOperation: onlineOnly,
  saveTemplate: onlineOnly,
  removeTemplate: onlineOnly,
  previewCredit: onlineOnly,
  saveCredit: onlineOnly,
  reconcileCredit: onlineOnly,
  spendCredit: onlineOnly,
  previewSeries: onlineOnly,
  createSeries: onlineOnly,
  changeSeries: onlineOnly,
  listSubscriptions: onlineOnly,
  acceptSubscription: onlineOnly,
  dismissSubscription: onlineOnly,
  restoreSubscription: onlineOnly,
  applyCalendar: onlineOnly,
  previewMove: onlineOnly,
  confirmMove: onlineOnly,
  previewGapRepair: onlineOnly,
  applyGapRepair: onlineOnly,
  undoMove: onlineOnly,
  history: onlineOnly,
  operationsLifecycle: onlineOnly,
  importPreview: onlineOnly,
  importConfirm: onlineOnly,
  exportOperations: onlineOnly,
  listImportProfiles: onlineOnly,
  listImportRules: onlineOnly,
  saveImportProfile: onlineOnly,
  saveImportRule: onlineOnly,
  orderImportRules: onlineOnly,
  removeImportProfile: onlineOnly,
  removeImportRule: onlineOnly,
  listGoals: onlineOnly,
  saveGoal: onlineOnly,
  removeGoal: onlineOnly,
  listFamilyContributions: onlineOnly,
  saveFamilyPledge: onlineOnly,
  removeFamilyPledge: onlineOnly,
  saveFamilyLink: onlineOnly,
  removeFamilyLink: onlineOnly,
  previewGoalSchedule: onlineOnly,
  applyGoalSchedule: onlineOnly,
  batchEnvelopes: onlineOnly,
  saveEnvelope: onlineOnly,
  removeEnvelope: onlineOnly,
  listSnapshots: onlineOnly,
  createSnapshot: onlineOnly,
  removeSnapshot: onlineOnly,
  compareSnapshot: onlineOnly,
  previewDebts: onlineOnly,
  applyDebts: onlineOnly,
  previewPrepayment: onlineOnly,
  applyPrepayment: onlineOnly,
  previewLoan: onlineOnly,
  applyLoan: onlineOnly,
  listScenarios: onlineOnly,
  saveScenario: onlineOnly,
  removeScenario: onlineOnly,
  compareScenario: onlineOnly,
  previewScenarioTemplate: onlineOnly,
  acceptInvitation: onlineOnly,
  createInvitation: onlineOnly,
  revokeInvitations: onlineOnly,
  leavePortfolio: onlineOnly,
  changeMember: onlineOnly,
} as const;

export type OfflineCapabilityId = keyof typeof offlineCapabilities;

export type OfflineCapability = (typeof offlineCapabilities)[OfflineCapabilityId];

export function offlineCapability(id: OfflineCapabilityId): OfflineCapability {
  return offlineCapabilities[id];
}

export function offlineSupported(id: OfflineCapabilityId): boolean {
  return offlineCapabilities[id].offline !== 'online-only';
}

export function offlineBlocked(id: OfflineCapabilityId, offlineActive: boolean): boolean {
  return offlineActive && !offlineSupported(id);
}

export function offlineReady(id: OfflineCapabilityId, offlineActive: boolean): boolean {
  return offlineActive && offlineSupported(id);
}
