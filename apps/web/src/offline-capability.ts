import type { OfflineCommandRequest, OfflineReadRequest } from './offline-projection';

type OfflineReadCapability<K extends OfflineReadRequest['kind'] = OfflineReadRequest['kind']> = {
  readonly offline: 'read';
  readonly kind: K;
};

type OfflineCommandCapability<K extends OfflineCommandRequest['kind'] = OfflineCommandRequest['kind']> = {
  readonly offline: 'command';
  readonly kind: K;
};

export type OfflineCapability =
  { readonly offline: 'online-only' } | OfflineReadCapability | OfflineCommandCapability;

const onlineOnly = { offline: 'online-only' } as const;

function read<K extends OfflineReadRequest['kind']>(kind: K): OfflineReadCapability<K> {
  return { offline: 'read', kind };
}

function command<K extends OfflineCommandRequest['kind']>(kind: K): OfflineCommandCapability<K> {
  return { offline: 'command', kind };
}

export const offlineCapabilities = {
  workspace: read('workspace'),
  projection: read('projection'),
  accountBalance: read('accountBalance'),
  loanPlan: read('loanPlan'),
  forecast: read('forecast'),
  analytics: read('analytics'),
  spending: read('spending'),
  portfolioSpending: read('portfolioSpending'),
  purchaseCheck: read('purchaseCheck'),
  savePurchase: onlineOnly,
  createOperation: command('operation.create'),
  confirmOperation: command('operation.confirm'),
  cancelOperation: command('operation.cancel'),
  refundOperation: command('operation.refund'),
  createTransfer: command('transfer.create'),
  confirmTransfer: command('transfer.confirm'),
  createPortfolio: onlineOnly,
  updatePortfolio: onlineOnly,
  saveCategory: onlineOnly,
  saveAccount: onlineOnly,
  saveAccountType: onlineOnly,
  reconcileAccount: onlineOnly,
  archiveAccount: onlineOnly,
  intro: onlineOnly,
  skipOnboarding: onlineOnly,
  selectPortfolios: onlineOnly,
  changeLifecycle: onlineOnly,
  orderOperations: onlineOnly,
  batchOperations: onlineOnly,
  setOperationPayer: onlineOnly,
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
  listImportRules: onlineOnly,
  saveImportRule: onlineOnly,
  orderImportRules: onlineOnly,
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
