import { useChannelCard } from './channel-connections-card';
import { activityDestination } from './activity-targets';
import { mandatorySecurityTypes } from './contracts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type NotificationCommand, notificationFilterSchema } from './contracts';
import { FinancialAmount } from './financial-amount';
import { useAppRouter } from './routing/app-router';
import { pathWithHash } from './routing/screen-url';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import {
  detail,
  execute,
  list,
  sourcePath,
  targets,
  type Card,
  type FeedProps,
  type Filter,
  type Page,
} from './notification-feed';
import { localMinute, NotificationError } from './notification-preferences';
import { ActionDialog, type Intent } from './notification-dialog';
import './notification-center.css';

const t = ru.inbox;
const prefs = settingsRu.notifications;
const settings = '/settings/notifications';
type Section = NonNullable<Filter['section']>;
type Selection = NotificationCommand['targets'];
export type Memory = { filter?: Filter; count?: number; scroll?: number; focus?: string };
type Props = FeedProps & { close?: () => void; memory?: Memory };

async function load(filter: Filter, panel: boolean, priority: boolean, count: number) {
  if (priority) {
    const pages = await Promise.all(
      (['critical', 'important'] as const).map((importance) => list({ section: 'inbox', importance }, 10)),
    );
    const items = pages
      .flatMap((p) => p.items)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      .slice(0, 10);
    return { ...pages[0]!, items };
  }
  const page = await list(filter, panel ? 10 : Math.min(count, 100));
  while (!panel && page.nextCursor && page.items.length < count) {
    const next = await list(filter, Math.min(100, count - page.items.length), page.nextCursor);
    page.items.push(...next.items);
    page.nextCursor = next.nextCursor;
  }
  return page;
}
function Filters({
  filter,
  change,
  portfolios,
}: {
  filter: Filter;
  change: (f: Filter) => void;
  portfolios: FeedProps['portfolios'];
}) {
  const choices = {
    portfolioId: Object.fromEntries(portfolios.map((p) => [p.id, p.name])),
    accountId: Object.fromEntries(
      portfolios.flatMap((p) => p.accounts.map((a) => [a.id, p.name + ' · ' + a.name])),
    ),
    payerId: Object.fromEntries(
      portfolios.flatMap((p) => (p.payers ?? []).map((person) => [person.id, person.name])),
    ),
    category: prefs.categories,
    type: prefs.types,
    importance: t.importance,
    read: { true: t.seen, false: t.new },
    requiresAction: { true: t.yes, false: t.no },
  };
  function update(key: keyof Filter, value: string) {
    const next = { ...filter, [key]: value };
    if (!value) delete next[key];
    change(next);
  }
  return (
    <details className="inbox-filters" open={Object.keys(filter).some((key) => key !== 'section') || undefined}>
      <summary>{t.filters}</summary>
      <div>
        <label>
          {t.field.search}
          <input
            type="search"
            maxLength={120}
            value={filter.search ?? ''}
            onChange={(e) => update('search', e.target.value)}
          />
        </label>
        {(Object.keys(choices) as (keyof typeof choices)[]).map((key) => (
          <label key={key}>
            {t.field[key]}
            <select value={filter[key] ?? ''} onChange={(e) => update(key, e.target.value)}>
              <option value="">{t.section.all}</option>
              {Object.entries(choices[key]).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ))}
        {(['from', 'to'] as const).map((key) => (
          <label key={key}>
            {t.field[key]}
            <input type="date" value={filter[key] ?? ''} onChange={(e) => update(key, e.target.value)} />
          </label>
        ))}
        <button className="secondary" onClick={() => change({})}>
          {t.reset}
        </button>
      </div>
    </details>
  );
}
export function Inbox(props: Props) {
  const { portfolios, timezone, close, memory } = props;
  const panel = !!close;
  const router = useAppRouter();
  const [filter, setFilter] = useState<Filter>(memory?.filter ?? {});
  const [priority, setPriority] = useState(false);
  const [page, setPage] = useState<Page>();
  const [count, setCount] = useState(memory?.count ?? 30);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [status, setStatus] = useState('');
  const [updated, setUpdated] = useState('');
  const [selected, select] = useState<Card[]>([]);
  const [all, setAll] = useState<{ targets: Selection; count: number; items: Card[] }>();
  const [intent, setIntent] = useState<Intent>();
  const heading = useRef<HTMLHeadingElement>(null);
  const restore = useRef(true);
  const section = filter.section ?? 'inbox';
  const total = all?.count ?? selected.length;
  const invalid = !notificationFilterSchema.safeParse(filter).success;
  const locked = busy || !navigator.onLine;
  const selection = all?.targets ?? targets(selected);
  const reload = () => refresh((n) => n + 1);
  function clear() {
    select([]);
    setAll(undefined);
  }
  function change(next: Filter, importantOnly = false) {
    setFilter(next);
    setPriority(importantOnly);
    setPage(undefined);
    clear();
    setCount(30);
    setStatus('');
    setFailure('');
    setLoading(true);
  }
  useEffect(() => {
    if (invalid) return;
    let active = true;
    setLoading(true);
    const timer = setTimeout(
      () => {
        void load(filter, panel, priority, count)
          .then((result) => {
            if (!active) return;
            setPage(result);
            setUpdated(localMinute(new Date(), timezone).replace('T', ' '));
            setFailure('');
          })
          .catch(() => {
            if (active) setFailure(t.failed);
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      filter.search ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [filter, panel, priority, revision, count, timezone, invalid]);
  useEffect(() => {
    window.addEventListener('notification-refresh', reload);
    window.addEventListener('online', reload);
    return () => {
      window.removeEventListener('notification-refresh', reload);
      window.removeEventListener('online', reload);
    };
  }, []);
  useLayoutEffect(() => {
    if (!memory) return;
    memory.filter = filter;
    memory.count = count;
    if (!page || !restore.current) return;
    restore.current = false;
    (document.getElementById(memory.focus ?? '') ?? heading.current)?.focus({ preventScroll: true });
    if (memory.scroll !== undefined) window.scrollTo(0, memory.scroll);
  }, [memory, filter, page, count]);
  function go(path: string, c?: Card, hash = router.hash) {
    if (memory) {
      memory.scroll = window.scrollY;
      memory.focus = document.activeElement?.id || 'inbox-' + (c?.id ?? '');
    }
    const arrived = () => {
      if (c?.signal?.target) props.showFinancial(c.signal.target);
      if (c?.date && ['cashGap', 'cashGapRecovered', 'lowFree'].includes(c.type)) props.setJump({ date: c.date });
      const destination = c && activityDestination(c.type);
      if (destination === 'queue') window.dispatchEvent(new Event('open-sync-queue'));
      else if (destination) props.showActivity(destination);
      if (c && !c.readAt)
        void execute({ command: 'read', targets: targets([c]), requestId: crypto.randomUUID() }).catch(() =>
          window.dispatchEvent(new Event('notification-read-error')),
        );
      close?.();
    };
    const href = pathWithHash(path, hash);
    if (router.url === href) arrived();
    else router.navigate(href, { onArrival: arrived });
  }
  async function run(task: () => Promise<void>) {
    if (locked) return;
    setBusy(true);
    setStatus('');
    try {
      await task();
    } catch (e) {
      if (e instanceof NotificationError && [404, 409].includes(e.status)) {
        if (e.status === 404) {
          setPage(undefined);
          setFailure(t.unavailable);
        } else {
          setStatus(t.unavailable);
          reload();
        }
        void props.reload();
      } else setFailure(ru.connectionError);
    } finally {
      setBusy(false);
    }
  }
  async function check(c: Card) {
    const current = await detail(c.id);
    if (current.version !== c.version) throw new NotificationError(409);
    return current;
  }
  function open(c: Card) {
    void run(async () => {
      const current = await check(c);
      if (current.invitationId) {
        if (!c.readAt) await mark('read', targets([c]));
        setIntent({ kind: 'details', card: current });
        return;
      }
      const path = sourcePath(current, portfolios);
      if (!path) throw new NotificationError(404);
      go(path, current);
    });
  }
  useChannelCard(
    panel,
    (card) => {
      const path = sourcePath(card, portfolios);
      if (path && !card.invitationId) go(path, card, '');
      else setIntent({ kind: 'details', card });
    },
    () => setStatus(t.unavailable),
  );
  function finish(message: string) {
    setStatus(message);
    clear();
    setIntent(undefined);
    reload();
  }
  async function mark(command: Exclude<NotificationCommand['command'], 'snooze' | 'clear'>, items: Selection) {
    const result = await execute({ command, targets: items, requestId: crypto.randomUUID() });
    finish(t.changed + ' ' + result.changed + ' · ' + t.skipped + ' ' + result.skipped);
  }
  function command(key: Exclude<NotificationCommand['command'], 'snooze' | 'clear'>, c?: Card) {
    return (
      <button
        className="secondary"
        disabled={locked}
        onClick={() => void run(() => mark(key, c ? targets([c]) : selection))}
      >
        {t.action[key]}
      </button>
    );
  }
  function snooze(c?: Card) {
    return (
      <button
        className="secondary"
        disabled={locked}
        onClick={() => setIntent({ kind: 'snooze', targets: c ? targets([c]) : selection, date: c?.date })}
      >
        {t.action.snooze}
      </button>
    );
  }
  const tabs = panel ? { inbox: t.section.all, unread: t.section.unread, important: t.important } : t.section;
  return (
    <section className={panel ? 'inbox' : 'sheet inbox'}>
      {!panel && (
        <h1 ref={heading} tabIndex={-1}>
          {t.title}
        </h1>
      )}
      <div className="inbox-row">
        {panel && <button onClick={() => go('/notifications')}>{t.history}</button>}
        <button id={panel ? 'panel-settings' : 'inbox-settings'} className="secondary" onClick={() => go(settings)}>
          {t.settings}
        </button>
      </div>
      <div className="inbox-row">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            className="secondary"
            aria-pressed={key === (priority ? 'important' : section)}
            onClick={() =>
              change({ ...filter, section: key === 'important' ? 'inbox' : (key as Section) }, key === 'important')
            }
          >
            {label}
          </button>
        ))}
      </div>
      {!panel && <Filters filter={filter} portfolios={portfolios} change={change} />}
      <p role="status">
        {invalid ? '' : loading && !page ? ru.wait : status || (!panel && page ? t.found + ' ' + page.total : '')}
      </p>
      {invalid ? (
        <p role="alert">{t.invalid}</p>
      ) : (
        failure && (
          <div role="alert">
            {failure} {page && t.stale + ' · ' + t.updated + ' ' + updated}{' '}
            <button onClick={reload}>{t.retry}</button>
          </div>
        )
      )}
      {!invalid && page && (
        <>
          {!panel && page.total > 0 && (
            <div className="inbox-row">
              {total ? (
                <>
                  <strong>
                    {t.selected} {total}
                  </strong>
                  <button className="secondary" onClick={clear}>
                    {t.clear}
                  </button>
                  {command('read')}
                  {command('unread')}
                  {command('archive')}
                  {snooze()}
                </>
              ) : null}
              {!all && (
                <button
                  className="secondary"
                  onClick={() => {
                    select([]);
                    setAll({ targets: { filter, snapshot: page.snapshot }, count: page.total, items: page.items });
                  }}
                >
                  {t.selectAll} ({page.total})
                </button>
              )}
              <button
                className="secondary"
                disabled={locked}
                onClick={() =>
                  setIntent({ kind: 'readAll', targets: { filter, snapshot: page.snapshot }, count: page.total })
                }
              >
                {t.readAll} ({page.total})
              </button>
            </div>
          )}
          {!page.items.length && (
            <p>
              {section === 'inbox' && !priority && Object.keys(filter).length === Number(!!filter.section) ? (
                t.empty
              ) : (
                <>
                  {t.none}{' '}
                  <button className="secondary" onClick={() => change({})}>
                    {t.reset}
                  </button>
                </>
              )}
            </p>
          )}
          {page.items.map((c, index) => {
            const stamp = localMinute(new Date(c.updatedAt), timezone);
            const day = stamp.slice(0, 10);
            const previous = page.items[index - 1];
            const checked = selected.some((item) => item.id === c.id);
            const placement = c.placement;
            return (
              <div key={c.id}>
                {(!previous || localMinute(new Date(previous.updatedAt), timezone).slice(0, 10) !== day) && (
                  <h3>{day}</h3>
                )}
                <article className={c.readAt ? '' : 'inbox-new'} aria-label={c.title}>
                  <div className="inbox-row">
                    {!panel && (
                      <label className="inbox-check">
                        <input
                          type="checkbox"
                          aria-label={t.select + ' ' + c.message}
                          disabled={!!all || (!checked && selected.length >= 100)}
                          checked={
                            all ? all.items.some((item) => item.id === c.id && item.version === c.version) : checked
                          }
                          onChange={() =>
                            select(checked ? selected.filter((item) => item.id !== c.id) : [...selected, c])
                          }
                        />
                      </label>
                    )}
                    <strong>{c.title}</strong>
                    <time dateTime={c.updatedAt}>{stamp.slice(11)}</time>
                  </div>
                  <p>{c.message}</p>
                  <FinancialAmount card={c} />
                  {c.date && (
                    <p>
                      {t.due} {c.date}
                    </p>
                  )}
                  <p>
                    {[
                      c.importance === 'critical' ? '⚠ ' + t.risk : t.importance[c.importance],
                      t.status[c.status],
                      c.readAt ? t.seen : t.new,
                      c.saved && t.saved,
                      placement.kind === 'snoozed'
                        ? t.until + ' ' + localMinute(new Date(placement.until), timezone).replace('T', ' ')
                        : t.section[placement.kind],
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <div className="inbox-row">
                    {c.actions.includes('open') && (
                      <button id={'inbox-' + c.id} disabled={locked} onClick={() => open(c)}>
                        {c.invitationId ? t.details : t.action.open}
                      </button>
                    )}
                    {c.actions
                      .filter((a) => a !== 'open' && a !== 'snooze')
                      .map((action) => (
                        <button
                          className="secondary"
                          disabled={locked}
                          key={action}
                          onClick={() => setIntent({ kind: action, card: c })}
                        >
                          {t.action[action]}
                        </button>
                      ))}
                  </div>
                  <details>
                    <summary>{t.actions}</summary>
                    <div className="inbox-row">
                      {command(c.readAt ? 'unread' : 'read', c)}
                      {command(c.saved ? 'unsave' : 'save', c)}
                      {c.actions.includes('snooze') && snooze(c)}
                      {placement.kind !== 'archive' && command('archive', c)}
                      {placement.kind !== 'inbox' &&
                        ['active', 'informational'].includes(c.status) &&
                        command('restore', c)}
                      <button className="secondary" onClick={() => go(settings)}>
                        {t.channels}
                      </button>
                      {!mandatorySecurityTypes.has(c.type) && (
                        <button
                          className="secondary"
                          disabled={locked}
                          onClick={() => setIntent({ kind: 'muteType', card: c })}
                        >
                          {t.muteType}
                        </button>
                      )}
                      {c.portfolioId && (
                        <button
                          className="secondary"
                          disabled={locked}
                          onClick={() => setIntent({ kind: 'mutePortfolio', card: c })}
                        >
                          {t.mutePortfolio}
                        </button>
                      )}
                    </div>
                    <button
                      className="plain"
                      disabled={locked}
                      onClick={() =>
                        void run(async () => {
                          const current = await check(c);
                          if (!current.readAt) await mark('read', targets([current]));
                          setIntent({ kind: 'details', card: current });
                        })
                      }
                    >
                      {t.why}
                    </button>
                  </details>
                </article>
              </div>
            );
          })}
          {!panel && !all && page.nextCursor && (
            <button className="secondary" disabled={loading} onClick={() => setCount((n) => n + 30)}>
              {t.next}
            </button>
          )}
        </>
      )}
      {intent && <ActionDialog intent={intent} {...props} finish={finish} dismiss={() => setIntent(undefined)} />}
    </section>
  );
}
