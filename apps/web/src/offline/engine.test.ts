import { describe, expect, test } from 'vitest';
import { loanPlanRu } from '../loan-plan-ru';
import { ru } from '../ru';
import { offlineCommands } from './commands';
import {
  commandCanRebase,
  commandConflictMessage,
  commandServerState,
  isCommandConflict,
  parseOfflineCommand,
  projectOfflineSnapshot,
} from './engine';
import type { OfflineCommandRequest, OfflineSnapshot, OutboxCommand } from './types';

const portfolioId = '10000000-0000-4000-8000-000000000001';
const debitTypeId = '20000000-0000-4000-8000-000000000001';
const loanTypeId = '20000000-0000-4000-8000-000000000002';
const expenseAccountId = '30000000-0000-4000-8000-000000000001';
const loanAccountId = '30000000-0000-4000-8000-000000000003';
const loanOutId = '40000000-0000-4000-8000-000000000008';
const loanInId = '40000000-0000-4000-8000-000000000009';
const loanGroup = '50000000-0000-4000-8000-000000000001';
const generatedId = '60000000-0000-4000-8000-000000000001';
const loanPath = '/transfers/' + loanGroup + '/confirm';

function account(id: string, typeId: string, name: string, balance: string) {
  return {
    id,
    typeId,
    name,
    bank: null,
    currency: 'RUB',
    opening: '2026-12-01',
    balance,
    limit: '0',
    overdueIncome: false,
    overdueExpense: true,
    forbidNegative: false,
    archivedOn: null,
    credit: null,
    creditRevision: 0,
    statements: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    rules: [],
  };
}

function operation(overrides: Record<string, unknown>) {
  return {
    portfolioId,
    authorId: null,
    kind: 'EXPENSE',
    group: null,
    transfer: null,
    loanPenalty: null,
    detached: false,
    cancelled: false,
    sourceId: null,
    name: '',
    comment: '',
    categoryId: null,
    accountId: expenseAccountId,
    planned: '2026-12-12',
    due: '2026-12-12',
    amount: '10000',
    position: '1',
    revision: 1,
    closed: false,
    tags: [],
    initialPlan: null,
    creditKey: null,
    creditTransfer: false,
    seriesId: null,
    slot: null,
    scheduled: null,
    manualDate: false,
    provisional: false,
    exception: false,
    suspended: false,
    payments: [],
    splits: [],
    ...overrides,
  };
}

function loanSnapshot(): OfflineSnapshot {
  const typeRules = [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'OWN' }];
  const debitType = {
    id: debitTypeId,
    name: 'Дебетовая',
    base: 'DEBIT',
    color: '#059669',
    icon: '●',
    rules: typeRules,
    accounts: [account(expenseAccountId, debitTypeId, 'Карта', '1000000')],
  };
  const loanType = {
    id: loanTypeId,
    name: 'Заём',
    base: 'LOAN',
    color: '#dc2626',
    icon: '●',
    rules: typeRules,
    accounts: [account(loanAccountId, loanTypeId, 'Заём', '-200000')],
  };
  return {
    userId: 'user-1',
    version: 'v1',
    today: '2026-12-12',
    onboarded: true,
    allSelected: true,
    selection: [portfolioId],
    trash: [],
    portfolios: [
      {
        id: portfolioId,
        name: 'Семья',
        color: '#059669',
        minimum: '0',
        archived: false,
        role: 'OWNER',
        calendar: { loaded: true, available: true, offer: false, changes: [] },
        series: [],
        templates: [],
        categories: [],
        cancelledTransfers: 0,
        envelopes: [],
        credits: [],
        banks: [],
        types: [debitType, loanType],
        operations: [
          operation({
            id: loanOutId,
            kind: 'TRANSFER_OUT',
            group: loanGroup,
            transfer: 'LOAN_PAYMENT',
            accountId: expenseAccountId,
            amount: '10000',
            position: '1',
            revision: 3,
          }),
          operation({
            id: loanInId,
            kind: 'TRANSFER_IN',
            group: loanGroup,
            transfer: 'LOAN_PAYMENT',
            accountId: loanAccountId,
            amount: '10000',
            position: '2',
            revision: 4,
          }),
        ],
        loanPlans: {
          [loanAccountId]: {
            revision: 2,
            sourceId: null,
            terms: { start: '2026-12-01' },
            rows: [{ group: loanGroup }],
          },
        },
      },
    ],
  } as unknown as OfflineSnapshot;
}

const loanRequest: OfflineCommandRequest = {
  kind: 'transfer.confirm',
  groupId: loanGroup,
  input: { date: '2026-12-12', amount: '5000', expectedPaid: '0' },
};

function commandOf(
  parsed: ReturnType<typeof parseOfflineCommand>,
  overrides: Partial<OutboxCommand> = {},
): OutboxCommand {
  return {
    id: 'cmd-' + parsed.action,
    userId: 'user-1',
    createdAt: 1,
    action: parsed.action,
    portfolioId: parsed.portfolioId,
    endpoint: parsed.endpoint,
    body: parsed.body,
    summary: parsed.summary,
    targetIds: parsed.targetIds,
    ...(parsed.targetGroup !== undefined ? { targetGroup: parsed.targetGroup } : {}),
    dependsOn: parsed.dependsOn,
    status: 'pending',
    attempts: 0,
    ...overrides,
  };
}

describe('offline command engine', () => {
  test('registers one module for every command kind and action', () => {
    expect(offlineCommands.map(({ kind, action }) => [kind, action])).toEqual([
      ['operation.create', 'create'],
      ['operation.confirm', 'confirm'],
      ['operation.cancel', 'cancel'],
      ['operation.refund', 'refund'],
      ['transfer.create', 'transfer-create'],
      ['transfer.confirm', 'transfer-confirm'],
    ]);
  });

  test('loan payment confirmation pins loanRevision and conflicts with failed prior commands', () => {
    const base = loanSnapshot();
    const context = { snapshot: base, base, outbox: [], newId: () => generatedId };
    const parsed = parseOfflineCommand(context, loanRequest, loanPath);
    expect(parsed).toMatchObject({
      action: 'transfer-confirm',
      portfolioId,
      targetIds: [loanOutId, loanInId],
      targetGroup: loanGroup,
      dependsOn: [],
      body: {
        loanRevision: 2,
        baseRevisions: { [loanOutId]: 3, [loanInId]: 4 },
      },
    });
    expect(parsed.summary).toContain(ru.transferTypes.LOAN_PAYMENT);

    const prior = commandOf(parsed, {
      id: 'cmd-prior',
      body: { date: '2026-12-12', amount: '5000' },
    });
    const chained = parseOfflineCommand({ ...context, outbox: [prior] }, loanRequest, loanPath);
    expect(chained.dependsOn).toEqual(['cmd-prior']);
    expect(chained.body.loanRevision).toBe(2);
    expect(chained.body.baseRevisions).toBeUndefined();

    const failed = { ...prior, status: 'error' as const };
    expect(() => parseOfflineCommand({ ...context, outbox: [failed] }, loanRequest, loanPath)).toThrow(
      ru.offlineLoanConflict,
    );
    expect(() =>
      parseOfflineCommand(
        { ...context, outbox: [], snapshot: { ...base } },
        { ...loanRequest, input: { ...loanRequest.input, loanRevision: 1 } },
        loanPath,
      ),
    ).toThrow(ru.opConflict);
  });

  test('loan payment confirmation owns the loanRevision conflict policy', () => {
    const base = loanSnapshot();
    const parsed = parseOfflineCommand(
      { snapshot: base, base, outbox: [], newId: () => generatedId },
      loanRequest,
      loanPath,
    );
    const loanCommand = commandOf(parsed, { id: 'cmd-loan', status: 'conflict', attempts: 1 });
    expect(commandCanRebase(loanCommand)).toBe(false);
    expect(isCommandConflict(loanCommand, 409)).toBe(true);
    expect(isCommandConflict(loanCommand, 403)).toBe(true);
    expect(isCommandConflict(loanCommand, 404)).toBe(true);
    expect(isCommandConflict(loanCommand, 400)).toBe(false);
    expect(commandConflictMessage(loanCommand)).toBe(ru.offlineLoanConflict);

    const normalCommand = commandOf(parsed, {
      id: 'cmd-normal',
      body: { date: '2026-12-12', amount: '5000' },
    });
    expect(commandCanRebase(normalCommand)).toBe(true);
    expect(isCommandConflict(normalCommand, 409)).toBe(true);
    expect(isCommandConflict(normalCommand, 403)).toBe(false);
    expect(commandConflictMessage(normalCommand)).toBe(ru.opConflict);
  });

  test.each(['create', 'confirm', 'cancel', 'refund', 'transfer-create'] as const)(
    '%s keeps the generic conflict policy',
    (action) => {
      const command: OutboxCommand = {
        id: 'cmd-' + action,
        userId: 'user-1',
        createdAt: 1,
        action,
        portfolioId,
        endpoint: '/x',
        body: {},
        summary: '',
        targetIds: [],
        dependsOn: [],
        status: 'error',
        attempts: 1,
      };
      expect(commandCanRebase(command)).toBe(true);
      expect(isCommandConflict(command, 409)).toBe(true);
      expect(isCommandConflict(command, 403)).toBe(false);
      expect(commandConflictMessage(command)).toBe(ru.opConflict);
    },
  );

  test('loan settlement projects optimistically and describes the server state', () => {
    const base = loanSnapshot();
    const parsed = parseOfflineCommand(
      { snapshot: base, base, outbox: [], newId: () => generatedId },
      loanRequest,
      loanPath,
    );
    const loanCommand = commandOf(parsed);
    const projected = projectOfflineSnapshot(base, [loanCommand]);
    const portfolio = projected.portfolios[0]!;
    const out = portfolio.operations.find((item) => item.id === loanOutId)!;
    const incoming = portfolio.operations.find((item) => item.id === loanInId)!;
    expect(out.closed).toBe(false);
    expect(out.payments).toHaveLength(1);
    expect(out.payments?.[0]).toMatchObject({
      accountId: expenseAccountId,
      amount: '5000',
      date: '2026-12-12',
    });
    expect(incoming.closed).toBe(false);
    expect(incoming.payments?.[0]).toMatchObject({
      accountId: loanAccountId,
      amount: '5000',
      date: '2026-12-12',
    });

    expect(commandServerState(loanCommand, base, () => 'fallback')).toContain(loanPlanRu.version + 2);
    const normalCommand = commandOf(parsed, {
      body: { date: '2026-12-12', amount: '5000' },
    });
    expect(commandServerState(normalCommand, base, () => 'fallback')).toBeUndefined();
  });
});
