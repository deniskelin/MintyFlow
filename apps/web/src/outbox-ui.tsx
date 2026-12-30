import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import {
  deleteOfflineCommand,
  describeServerState,
  editOfflineCommand,
  getOfflineQueueState,
  retryOfflineCommand,
  subscribeOfflineQueue,
  setOfflineQueueNotice,
  syncOfflineOutbox,
  unlockOfflineQueue,
} from './offline-queue';
import { offlineRuntimeForSync, readOfflineStatus, type OutboxCommand } from './offline';
import { formValues } from './api';
import { ru } from './ru';

function text(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

const statusLabel: Record<OutboxCommand['status'], string> = {
  pending: ru.offlineSyncPending,
  sending: ru.offlineSyncSending,
  error: ru.offlineSyncStatusError,
  conflict: ru.offlineSyncConflict,
  blocked: ru.offlineSyncBlocked,
};

export function useOfflineQueue() {
  return useSyncExternalStore(subscribeOfflineQueue, getOfflineQueueState, getOfflineQueueState);
}

function SyncPanel({ close }: { close: () => void }) {
  const queue = useOfflineQueue();
  const [lockedPending, setLockedPending] = useState(0);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string>();
  const runtime = offlineRuntimeForSync();
  const snapshot = runtime?.baseSnapshot;
  const commands = [...queue.commands].sort((a, b) => b.createdAt - a.createdAt);

  useEffect(() => {
    void readOfflineStatus().then((status) => setLockedPending(status.pendingOutbox ?? 0));
  }, [queue.commands.length]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const result = await unlockOfflineQueue(pin);
    setPin('');
    setBusy(false);
    if (!result.ok) {
      setError(result.reason === 'pin' ? ru.offlineSyncPinWrong : ru.offlineSyncPinBlocked);
      return;
    }
    void syncOfflineOutbox();
  }

  async function retry(id: string) {
    setBusy(true);
    await retryOfflineCommand(id);
    setBusy(false);
  }

  async function remove(id: string) {
    setBusy(true);
    await deleteOfflineCommand(id);
    setBusy(false);
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>, command: OutboxCommand) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await editOfflineCommand(command.id, {
        amount: values.amount ? kopecks(values.amount) : undefined,
        name: values.name !== undefined ? values.name : undefined,
        comment: values.comment !== undefined ? values.comment : undefined,
        date: values.date !== undefined ? values.date : undefined,
      });
      setEditing(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>{ru.offlineSyncPanel}</h2>
      {queue.notice && (
        <p role="status" className="success">
          {queue.notice}
        </p>
      )}
      {!runtime && lockedPending > 0 && (
        <form onSubmit={unlock}>
          <p>{ru.offlineSyncLockedHint}</p>
          <label>
            {ru.pin}
            <input
              type="password"
              inputMode="numeric"
              name="pin"
              pattern="[0-9]{6}"
              maxLength={6}
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              required
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button disabled={busy}>{ru.offlineSyncNow}</button>
        </form>
      )}
      {!commands.length && (runtime || lockedPending === 0) && <p>{ru.offlineSyncEmpty}</p>}
      {commands.map((command) => (
        <section key={command.id} className="offline-command">
          <div className="line">
            <strong>{command.summary}</strong>
            <span className={'badge offline-status-' + command.status}>{statusLabel[command.status]}</span>
          </div>
          {command.error && (
            <p role="alert" className="error">
              {command.error}
            </p>
          )}
          {command.status === 'conflict' && snapshot && (
            <div className="plan-info">
              <p>
                <strong>{ru.offlineSyncLocal}:</strong> {command.summary}
              </p>
              <p>
                <strong>{ru.offlineSyncServer}:</strong> {describeServerState(command, snapshot)}
              </p>
            </div>
          )}
          {editing === command.id ? (
            <form onSubmit={(event) => void saveEdit(event, command)}>
              <label>
                {ru.opAmount}
                <MoneyInput name="amount" required defaultValue={rubles(text(command.body.amount, '0'), false)} />
              </label>
              {command.action === 'create' && (
                <>
                  <label>
                    {ru.opTitle}
                    <input name="name" maxLength={120} defaultValue={text(command.body.name)} />
                  </label>
                  <label>
                    {ru.opComment}
                    <input name="comment" maxLength={2000} defaultValue={text(command.body.comment)} />
                  </label>
                </>
              )}
              {command.body.date !== undefined && (
                <label>
                  {ru.opDate}
                  <input name="date" type="date" required defaultValue={text(command.body.date)} />
                </label>
              )}
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              <button disabled={busy}>{ru.offlineSyncSave}</button>
              <button type="button" className="plain" disabled={busy} onClick={() => setEditing(undefined)}>
                {ru.cancel}
              </button>
            </form>
          ) : (
            <div className="line">
              {command.status !== 'sending' && command.body.loanRevision === undefined && (
                <button className="secondary" disabled={busy} onClick={() => void retry(command.id)}>
                  {ru.offlineSyncRetry}
                </button>
              )}
              {command.status !== 'sending' && command.body.loanRevision === undefined && (
                <button className="plain" disabled={busy} onClick={() => setEditing(command.id)}>
                  {ru.offlineSyncEdit}
                </button>
              )}
              <button
                className="plain error"
                disabled={busy || queue.syncing}
                onClick={() => void remove(command.id)}
              >
                {ru.offlineSyncDelete}
              </button>
            </div>
          )}
        </section>
      ))}
      {error && runtime && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="line">
        <button
          className="secondary"
          disabled={busy || queue.syncing || !navigator.onLine || !commands.length}
          onClick={() => void syncOfflineOutbox()}
        >
          {queue.syncing ? ru.wait : ru.offlineSyncNow}
        </button>
        <button className="plain" onClick={close}>
          {ru.close}
        </button>
      </div>
    </>
  );
}

export function SyncIndicator() {
  const queue = useOfflineQueue();
  const [lockedPending, setLockedPending] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void readOfflineStatus().then((status) => setLockedPending(status.pendingOutbox ?? 0));
  }, [queue.commands.length, open]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('open-sync-queue', show);
    return () => window.removeEventListener('open-sync-queue', show);
  }, []);
  const pending = queue.commands.length || lockedPending;
  if (!pending && !queue.syncing)
    return queue.notice ? (
      <span role="alert">
        {queue.notice}{' '}
        <button type="button" className="plain" onClick={() => setOfflineQueueNotice('')}>
          {ru.close}
        </button>
      </span>
    ) : null;
  const conflicts = queue.commands.filter((command) => command.status === 'conflict').length;
  const errors = queue.commands.filter(
    (command) => command.status === 'error' || command.status === 'blocked',
  ).length;
  const label = queue.syncing
    ? ru.offlineSyncSending
    : conflicts
      ? ru.offlineSyncConflict + ' · ' + conflicts
      : errors
        ? ru.offlineSyncStatusError + ' · ' + errors
        : ru.offlineSyncTitle + ' · ' + pending;

  return (
    <>
      <button
        type="button"
        className={'secondary sync-indicator' + (conflicts || errors ? ' error' : '')}
        aria-label={ru.offlineSyncPanel}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && (
        <Dialog close={() => setOpen(false)}>
          <SyncPanel close={() => setOpen(false)} />
        </Dialog>
      )}
    </>
  );
}
