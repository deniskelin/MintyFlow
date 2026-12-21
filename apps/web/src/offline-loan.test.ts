import { expect, test, vi } from 'vitest';
import { enqueueOfflineCommand } from './offline-queue';
import { persistOfflineOutbox } from './offline';
import { ru } from './ru';

const id = '00000000-0000-4000-8000-000000000001';
const account = '00000000-0000-4000-8000-000000000002';
const runtime = { active: true, lastSyncAt: Date.now(), outbox: [] };
vi.mock('./offline', () => ({
  OFFLINE_WRITE_TTL: 60 * 86400000,
  offlineRuntimeForSync: () => runtime,
  offlineRuntimeSnapshot: () => ({ portfolios: [{ id, role: 'OWNER' }] }),
  persistOfflineOutbox: vi.fn(),
}));

test.each([
  '/' + id + '/operations/batch',
  '/' + id + '/credit/' + account + '/statement',
  '/' + id + '/accounts/' + account + '/reconcile',
  '/' + id + '/loans/' + account + '/apply',
  '/' + id + '/loans/' + account + '/prepayment/apply',
])('очередь отклоняет изменения без связи по адресу %s', async (path) => {
  await expect(enqueueOfflineCommand(path, { amendment: { kind: 'REFINANCE' } })).rejects.toThrow(
    ru.offlineReadOnly,
  );
  expect(persistOfflineOutbox).not.toHaveBeenCalled();
});

test('через шестьдесят дней снимок больше не позволяет подтвердить платёж', async () => {
  runtime.lastSyncAt = Date.now() - 60 * 86400000 - 1;
  await expect(enqueueOfflineCommand('/transfers/' + id + '/confirm', { amount: '100' })).rejects.toThrow(
    ru.offlineNeedConnection,
  );
  expect(persistOfflineOutbox).not.toHaveBeenCalled();
});
