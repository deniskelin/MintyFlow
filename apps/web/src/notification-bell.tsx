import { NotificationDraftContext } from './notification-draft';
import { soundGroup } from './notification-sound';
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { notificationSummarySchema } from './contracts';
import { getPreferences, read, request } from './notification-preferences';
import { list, type Card, type FeedProps } from './notification-feed';
import { Dialog } from './finance';
import { lazySection } from './lazy-section';
import { useAppRouter } from './routing/app-router';
import { ru } from './ru';
import './notification-bell.css';

const Inbox = lazySection(async () => (await import('./notification-center')).Inbox);
const t = ru.inbox;
const persistent = (card: Card) =>
  card.requiresAction && (card.importance === 'critical' || card.importance === 'important');
const stage = (card: Card) => card.id + card.type + card.importance;
function Toast({
  label,
  sticky,
  open,
  close,
}: {
  label: string;
  sticky: boolean;
  open: () => void;
  close: () => void;
}) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const left = useRef(6000);
  const dismiss = useRef(close);
  useEffect(() => {
    dismiss.current = close;
  }, [close]);
  useEffect(() => {
    if (sticky || hover || focus) return;
    const start = performance.now();
    const timer = setTimeout(() => dismiss.current(), left.current);
    return () => {
      clearTimeout(timer);
      left.current -= performance.now() - start;
    };
  }, [sticky, hover, focus]);
  return (
    <div
      role="status"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
    >
      <button className="plain" onClick={open}>
        {label}
      </button>
      <button className="plain" onClick={close} aria-label={ru.close}>
        ×
      </button>
    </div>
  );
}
export function Bell(props: FeedProps) {
  const userId = useContext(NotificationDraftContext)?.userId;
  const { navigate, url } = useAppRouter();
  const [panel, setPanel] = useState(false);
  const [count, setCount] = useState<number>();
  const [critical, setCritical] = useState(0);
  const [error, setError] = useState('');
  const [toasts, setToasts] = useState<Card[]>([]);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => setPanel(false), [url]);
  useEffect(() => {
    let generation = 0;
    let version: number | undefined;
    let seen = new Set<string>();
    const refresh = () => void sync();
    async function sync() {
      if (document.hidden || !navigator.onLine) return;
      const current = ++generation;
      try {
        const [summary, preferences] = await Promise.all([
          request('notifications/summary', notificationSummarySchema),
          getPreferences(''),
        ]);
        if (generation !== current) return;
        const mode = read(preferences.preferences, {}).counter ?? 'all';
        setCount(mode === 'off' ? undefined : summary[mode === 'all' ? 'unread' : 'important']);
        setCritical(summary.critical);
        setError('');
        if (version === summary.version) return;
        const items = summary.unread ? (await list({ section: 'unread' }, 100)).items : [];
        if (generation !== current) return;
        const fresh = items.filter((c) => !seen.has(stage(c)));
        const scopes = new Map([['', Promise.resolve(preferences)]]);
        const allowed =
          version === undefined
            ? []
            : await Promise.all(
                fresh.map(async (card) => {
                  const id = card.portfolioId ?? '';
                  if (!scopes.has(id)) scopes.set(id, getPreferences(id));
                  const config = await scopes.get(id);
                  return config?.effective.some(
                    (e) => e.channel === 'toast' && e.type === card.type && e.mode === 'immediate',
                  )
                    ? card
                    : null;
                }),
              );
        if (current !== generation || document.hidden) return;
        if (version !== undefined) window.dispatchEvent(new Event('notification-refresh'));
        version = summary.version;
        const visible = new Set(items.map(stage));
        // При пересчёте сервер временно скрывает карточки. Их возврат не создаёт новое всплытие.
        seen = new Set([...visible, ...seen].slice(0, 500));
        const incoming = allowed.filter((c): c is Card => !!c);
        if (userId && incoming.length) void soundGroup(userId, incoming).catch(() => undefined);
        setToasts((old) => [...incoming, ...old.filter((c) => visible.has(stage(c)))]);
      } catch {
        if (generation === current) setError(t.failed);
      }
    }
    const bus = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('mintyflow-notifications');
    const controller = new AbortController();
    const options = { signal: controller.signal };
    bus?.addEventListener('message', refresh, options);
    window.addEventListener('notification-read-error', () => setError(t.readFailed), options);
    for (const name of ['focus', 'online', 'notification-change']) window.addEventListener(name, refresh, options);
    document.addEventListener('visibilitychange', refresh, options);
    const timer = setInterval(refresh, 30000);
    refresh();
    return () => {
      generation++;
      clearInterval(timer);
      bus?.close();
      controller.abort();
    };
  }, [userId]);
  const host = document.getElementById('notification-bell');
  const label =
    t.title +
    (count === undefined ? '' : ', ' + t.unread + ' ' + count) +
    (critical ? ', ' + t.critical + ' ' + critical : '');
  return (
    <>
      {host &&
        createPortal(
          <button
            ref={opener}
            className="secondary inbox-bell"
            title={error || label}
            aria-live="polite"
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={panel}
            onClick={() => setPanel(true)}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7M9 20q3 4 6 0" />
            </svg>
            {!!count && <b>{count > 99 ? '99+' : count}</b>}
            {critical > 0 && <strong>!</strong>}
          </button>,
          host,
        )}
      {panel && (
        <Dialog
          size="drawer"
          mobile="full"
          title={t.title}
          returnFocus={opener.current}
          close={() => setPanel(false)}
        >
          <Inbox {...props} close={() => setPanel(false)} />
        </Dialog>
      )}
      {createPortal(
        <div className="inbox-toasts">
          {error === t.readFailed && (
            <div role="alert">
              {error}
              <button className="plain" aria-label={ru.close} onClick={() => setError('')}>
                ×
              </button>
            </div>
          )}
          {toasts.slice(0, toasts.length > 3 ? 2 : 3).map((c) => (
            <Toast
              key={stage(c)}
              label={c.title + ' · ' + c.message}
              sticky={persistent(c)}
              close={() => setToasts((old) => old.filter((item) => item !== c))}
              open={() => setPanel(true)}
            />
          ))}
          {toasts.length > 3 && (
            <Toast
              label={t.more + ' ' + (toasts.length - 2)}
              sticky={toasts.slice(2).some(persistent)}
              close={() => setToasts((old) => old.slice(0, 2))}
              open={() => navigate('/notifications')}
            />
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
