import { ActivityOptions } from './activity-options';
import { useState } from 'react';
import { deliveryPageSchema, type DeliveryAttempt } from './contracts';
import { Dialog } from './finance';
import { list, execute } from './notification-feed';
import { request, localMinute, type Scope, type Values } from './notification-preferences';
import type { Editor } from './notification-matrix';
import { levels, play, soundLevel, saveSound } from './notification-sound';
import { ru } from './ru';
import { settingsRu } from './settings-ru';

const t = settingsRu.notifications;
export function Weekly({ editor }: { editor: Editor }) {
  return (
    <>
      <ActivityOptions editor={editor} />
      <WeeklyWindows editor={editor} />
    </>
  );
}
const scheduledChannels = ['telegram', 'email', 'push', 'toast'] as const;
function WeeklyWindows({ editor }: { editor: Editor }) {
  const [scope, setScope] = useState<Scope>({});
  const rows = editor.get(scope).weekly ?? [];
  function update(weekly: Values['weekly']) {
    editor.change(scope, { weekly: weekly?.length ? weekly : null });
  }
  return (
    <details>
      <summary>{t.weekly}</summary>
      <p>{t.overlap}</p>
      <label>
        {t.channel}
        <select
          value={scope.channel ?? ''}
          onChange={(e) => {
            const channel = scheduledChannels.find((key) => key === e.target.value);
            setScope(channel ? { channel } : {});
          }}
        >
          <option value="">{t.allChannels}</option>
          {scheduledChannels.map((channel) => (
            <option key={channel} value={channel}>
              {t.channels[channel]}
            </option>
          ))}
        </select>
      </label>
      {rows.map((row, index) => {
        function patch(change: Partial<typeof row>) {
          update(rows.map((item, i) => (i === index ? { ...item, ...change } : item)));
        }
        return (
          <div className="notify-row" key={index}>
            <label>
              {t.day}
              <select value={row.day} onChange={(e) => patch({ day: Number(e.target.value) })}>
                {t.weekdays.map((name, i) => (
                  <option key={name} value={i + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {(['start', 'end'] as const).map((k) => (
              <label key={k}>
                {t[k]}
                <input
                  required
                  type="time"
                  value={row[k]}
                  aria-invalid={row.start === row.end}
                  onChange={(e) => patch({ [k]: e.target.value })}
                />
              </label>
            ))}
            <button type="button" className="secondary" onClick={() => update(rows.filter((_, i) => i !== index))}>
              {t.removeWindow}
            </button>
            {row.start === row.end && <span role="alert">{t.invalid}</span>}
          </div>
        );
      })}
      <button
        type="button"
        disabled={rows.length >= 28}
        className="secondary"
        onClick={() => update([...rows, { day: (rows.length % 7) + 1, start: '22:00', end: '08:00' }])}
      >
        {t.addWindow}
      </button>
    </details>
  );
}
export function Sound({ userId }: { userId: string }) {
  const [level, setLevel] = useState(() => soundLevel(userId) ?? '');
  const [error, setError] = useState(false);
  return (
    <details>
      <summary>{t.sound}</summary>
      <p>{t.soundHint}</p>
      <div className="notify-row">
        <label>
          {t.minimum}
          <select
            value={level}
            onChange={(e) => {
              try {
                saveSound(userId, e.target.value);
                setLevel(e.target.value);
                setError(false);
              } catch {
                setError(true);
              }
            }}
          >
            <option value="">{t.off}</option>
            {levels.map((k) => (
              <option key={k} value={k}>
                {ru.inbox.importance[k]}
              </option>
            ))}
          </select>
        </label>
        <button
          className="secondary"
          onClick={() => {
            setError(false);
            void play().catch(() => setError(true));
          }}
        >
          {t.listen}
        </button>
      </div>
      {error && <p role="alert">{t.soundError}</p>}
    </details>
  );
}
const filter = { section: 'all', clearable: 'true' } as const;
export function History({ disabled, timezone }: { disabled: boolean; timezone: string }) {
  const [channel, setChannel] = useState('');
  const [days, setDays] = useState('30');
  const [items, setItems] = useState<DeliveryAttempt[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ snapshot: string; total: number }>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch {
      setConfirm(undefined);
      setMessage(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }
  function load(next?: string) {
    void run(async () => {
      const params = new URLSearchParams({ from: new Date(Date.now() - Number(days) * 86400000).toISOString() });
      if (channel) params.set('channel', channel);
      if (next) params.set('cursor', next);
      const page = await request('notification-deliveries?' + params.toString(), deliveryPageSchema);
      setItems(next ? [...items, ...page.items] : page.items);
      setCursor(page.nextCursor);
      if (!next && !page.items.length) setMessage(t.noAttempts);
    });
  }
  function reset() {
    setItems([]);
    setCursor(null);
    setMessage('');
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !disabled) load();
      }}
    >
      <summary>{t.history}</summary>
      <fieldset disabled={disabled || busy}>
        <legend>{t.history}</legend>
        <div className="notify-row">
          <label>
            {t.channel}
            <select
              value={channel}
              onChange={(e) => {
                reset();
                setChannel(e.target.value);
              }}
            >
              <option value="">{t.allChannels}</option>
              {(['telegram', 'email', 'push'] as const).map((k) => (
                <option key={k} value={k}>
                  {t.channels[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.period}
            <select
              value={days}
              onChange={(e) => {
                reset();
                setDays(e.target.value);
              }}
            >
              {[1, 7, 30].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button className="secondary" onClick={() => load()}>
            {t.refreshHistory}
          </button>
        </div>
        <ul>
          {items.map((i) => (
            <li key={i.id}>
              {[
                localMinute(new Date(i.at), timezone).replace('T', ' '),
                t.channels[i.channel],
                t.deliveryStatus[i.status],
                i.reason && t.deliveryReason[i.reason],
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
        {cursor && (
          <button className="secondary" onClick={() => load(cursor)}>
            {t.more}
          </button>
        )}
        <div className="notify-row">
          <button
            className="secondary"
            onClick={() =>
              void run(async () => {
                const { total, snapshot } = await list(filter, 1);
                if (total) setConfirm({ total, snapshot });
                else setMessage(t.none);
              })
            }
          >
            {t.clean}
          </button>
        </div>
      </fieldset>
      <span role="status">{busy ? ru.wait : message}</span>
      {confirm && (
        <Dialog
          title={t.confirmClean}
          close={() => setConfirm(undefined)}
          initialFocus=".settings-dialog-actions .secondary"
        >
          <p>
            {t.clean} · {confirm.total}
          </p>
          <div className="settings-dialog-actions">
            <button className="secondary" onClick={() => setConfirm(undefined)}>
              {ru.cancel}
            </button>
            <button
              disabled={busy || disabled}
              onClick={() =>
                void run(async () => {
                  const result = await execute({
                    requestId: crypto.randomUUID(),
                    command: 'clear',
                    targets: { filter, snapshot: confirm.snapshot },
                  });
                  setMessage(t.removed + ' ' + result.changed + ' · ' + ru.inbox.skipped + ' ' + result.skipped);
                  setConfirm(undefined);
                })
              }
            >
              {t.clean}
            </button>
          </div>
        </Dialog>
      )}
    </details>
  );
}
