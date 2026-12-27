import { describe, expect, test } from 'vitest';
import {
  offlineBlocked,
  offlineCapabilities,
  offlineCapability,
  offlineReady,
  offlineSupported,
  type OfflineCapability,
  type OfflineCapabilityId,
} from './offline-capability';
import { createPortfolioClient } from './portfolio-client';

const offlineReads = [
  'workspace',
  'projection',
  'accountBalance',
  'loanPlan',
  'forecast',
  'analytics',
  'spending',
  'portfolioSpending',
  'purchaseCheck',
] as const;

const offlineCommands = {
  createOperation: 'operation.create',
  confirmOperation: 'operation.confirm',
  cancelOperation: 'operation.cancel',
  refundOperation: 'operation.refund',
  createTransfer: 'transfer.create',
  confirmTransfer: 'transfer.confirm',
} as const;

const entries = Object.entries(offlineCapabilities) as [OfflineCapabilityId, OfflineCapability][];

describe('каталог офлайн-возможностей', () => {
  test('строит запросы перевода с видом команды из каталога', () => {
    const input = { amount: '5000' };
    expect(offlineCapabilities.createTransfer.route(input)).toEqual({
      offline: 'command',
      request: { kind: 'transfer.create', input },
    });
    expect(offlineCapabilities.confirmTransfer.route('group', input)).toEqual({
      offline: 'command',
      request: { kind: 'transfer.confirm', groupId: 'group', input },
    });
  });

  test('объявляет каждое чтение и команду клиента портфеля', () => {
    const client = createPortfolioClient(() => Promise.reject(new Error('Транспорт не нужен')));
    expect(Object.keys(offlineCapabilities).sort()).toEqual(Object.keys(client).sort());
  });

  test('разрешает офлайн только чтениям и командам из ADR 0003', () => {
    for (const [id, capability] of entries) {
      expect(offlineCapability(id)).toEqual(capability);
      expect(offlineSupported(id)).toBe(capability.offline !== 'online-only');
      expect(offlineBlocked(id, true)).toBe(capability.offline === 'online-only');
      expect(offlineReady(id, true)).toBe(capability.offline !== 'online-only');
      expect(offlineBlocked(id, false)).toBe(false);
      expect(offlineReady(id, false)).toBe(false);
      if (capability.offline === 'read') {
        expect(offlineReads).toContain(id);
        expect(capability.kind).toBe(id);
      } else if (capability.offline === 'command') {
        expect(offlineCommands[id as keyof typeof offlineCommands]).toBe(capability.kind);
      } else {
        expect(offlineReads).not.toContain(id);
        expect(Object.hasOwn(offlineCommands, id)).toBe(false);
      }
    }
    expect(
      entries
        .filter(([, capability]) => capability.offline === 'read')
        .map(([id]) => id)
        .sort(),
    ).toEqual([...offlineReads].sort());
    const commandEntries = entries
      .filter(([, capability]) => capability.offline === 'command')
      .map(([id, capability]) => [id, capability.offline === 'command' ? capability.kind : ''].join(':'))
      .sort();
    expect(commandEntries).toEqual(
      Object.entries(offlineCommands)
        .map(([id, kind]) => id + ':' + kind)
        .sort(),
    );
    expect(entries.filter(([, capability]) => capability.offline === 'command')).toHaveLength(6);
  });
});
