import { LoanOverdue } from './loan-overdue';
import { CardSummary, widgetTitle } from './card-limits';
import { preferencesResponseSchema, preferencesSchema, type Preferences } from '@mintyflow/contracts';
import { request } from './security';
import { accountPreferences, asAccountSettings } from './preferences';
import { Fragment, useEffect, useState, useRef } from 'react';
import { today } from './accounts';
import { GapHighlight, type Day } from './calendar';
import { ClosingChart } from './closing-chart';
import { Dialog, rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { navRu } from './navigation.ru';
import { useNavigation } from './navigation-context';
import { HomeActions, details, type Entry } from './journal';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import type { Data } from './workspace';
import { HorizonPicker } from './date-picker';
import { clampHorizon } from './period';
import './dashboard.css';

type IconName = 'search' | 'settings' | 'alert' | 'clock' | 'arrowUp' | 'expand' | 'arrowRight' | 'calendar';
const iconPaths: Record<IconName, string> = {
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 7a2 2 0 1 0 0 .01M9 17a2 2 0 1 0 0 .01',
  alert: 'M12 3 2.8 19h18.4L12 3ZM12 9v4M12 16.5v.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  expand: 'M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  calendar: 'M4 6h16v14H4ZM4 10h16M8 3v4M16 3v4',
};
export function HomeIcon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <svg
      className={'home-icon' + (className ? ' ' + className : '')}
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

const names = {
  free: ru.flags.free,
  room: ru.spendable,
  net: ru.flags.net,
  gap: dashboardRu.homeNext,
  savings: ru.flags.savings,
  debt: ru.calMetrics.debt,
  limit: dashboardRu.homeLimit,
  end: dashboardRu.homeEnd,
  chart: dashboardRu.closingChart,
  attention: dashboardRu.attention,
  next: dashboardRu.upcoming,
};
type Key = keyof typeof names;
const previousOrder = Object.keys(names) as Key[];
const keys: Key[] = ['free', 'room', 'gap', 'end', 'attention', 'next', 'chart', 'net', 'savings', 'debt', 'limit'];
type Settings = {
  theme: keyof typeof dashboardRu.themes;
  density: keyof typeof dashboardRu.densityOptions;
  start: keyof typeof dashboardRu.homeSections;
  order: Key[];
  hidden: Key[];
  wide: Key[];
  period: Partial<Record<Key, number>>;
  later: Record<string, string>;
};
const defaults: Settings = {
  theme: 'system',
  density: 'normal',
  start: 'overview',
  order: keys,
  hidden: [],
  wide: ['gap', 'chart', 'attention', 'next'],
  period: { gap: 12 },
  later: {},
};
function legacySettings(id: string) {
  try {
    return JSON.parse(localStorage.getItem('minty-home-1-' + id) ?? '{}') as Partial<Settings>;
  } catch {
    return {};
  }
}

export function useHome(id: string, offline = false) {
  const [media] = useState(() => matchMedia('(max-width: 720px)'));
  const [screen, setScreen] = useState(media.matches ? ('mobile' as const) : ('desktop' as const));
  const [saved] = useState(() => legacySettings(id));
  const [store] = useState(() => {
    const legacy = { ...saved };
    delete legacy.later;
    if (Array.isArray(legacy.order) && legacy.order.join() === previousOrder.join()) {
      legacy.order = keys;
      if (Array.isArray(legacy.wide) && !legacy.wide.includes('gap')) legacy.wide = [...legacy.wide, 'gap'];
    }
    const seed = preferencesSchema.safeParse(asAccountSettings(legacy, screen, defaults));
    return accountPreferences(
      id,
      { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) },
      seed.success ? seed.data : {},
    );
  });
  const [shared, show] = useState(store.get);
  const [later, defer] = useState(saved?.later ?? {});
  const [ready, start] = useState(offline || !navigator.onLine);
  const trigger = useRef(() => {});
  useEffect(() => {
    const resize = () => setScreen(media.matches ? 'mobile' : 'desktop');
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  useEffect(() => {
    if (offline) return;
    let active = true,
      busy = false;
    const run = async () => {
      if (!active || busy || !navigator.onLine) return;
      busy = true;
      try {
        await store.sync((body) => request('preferences', preferencesResponseSchema, body));
        if (active) {
          show(store.get());
          if (store.dirty()) queueMicrotask(sync);
        }
      } catch {
        /* Retry pending edits after reconnection. */
      } finally {
        busy = false;
        if (active) start(true);
      }
    };
    const sync = () => void run();
    trigger.current = sync;
    sync();
    const fallback = setTimeout(() => start(true), 1500);
    const timer = setInterval(() => {
      if (!document.hidden || store.dirty()) sync();
    }, 30000);
    window.addEventListener('online', sync);
    window.addEventListener('focus', sync);
    return () => {
      active = false;
      clearTimeout(fallback);
      clearInterval(timer);
      window.removeEventListener('online', sync);
      window.removeEventListener('focus', sync);
    };
  }, [offline, store]);
  const settings: Settings = {
    ...defaults,
    ...shared[screen],
    later,
    theme: shared.theme ?? defaults.theme,
    density: shared.density ?? defaults.density,
    hidden: shared.hidden ?? defaults.hidden,
    period: shared.period ?? defaults.period,
    start: shared.start ?? defaults.start,
  };
  const patchPreferences = (change: Preferences) => {
    store.patch(change);
    show(store.get());
    trigger.current();
  };
  const patch = (change: Partial<Settings>) => {
    const { later: next, ...rest } = change;
    if (next) {
      defer(next);
      try {
        localStorage.setItem('minty-home-1-' + id, JSON.stringify({ ...saved, later: next }));
      } catch {
        /* Storage disabled. */
      }
    }
    if (Object.keys(rest).length) patchPreferences(asAccountSettings(rest, screen, settings));
  };
  useEffect(() => {
    const root = document.documentElement.dataset;
    root.mode = settings.theme;
    root.density = settings.density;
    const system = () => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.theme = settings.theme === 'system' ? system() : settings.theme;
    return () => {
      delete root.mode;
      delete root.density;
      root.theme = system();
    };
  }, [settings.theme, settings.density]);
  return { settings, patch, ready, preferences: shared, patchPreferences };
}
export type Jump = { date: string; entry?: Entry };
const sections = { accounts: ru.accounts, envelopes: navRu.budget, goals: navRu.goals, loans: navRu.loans };
type Section = keyof typeof sections;
const sectionKeys = Object.keys(sections) as Section[];
export type HomeProps = {
  reload: () => void;
  data: Data;
  date: string;
  home: ReturnType<typeof useHome>;
  select: (id: string) => void;
  go: (target: Jump) => void;
};
export const formatDay = (d: string) =>
  new Date(d).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const amount = (v: bigint) => rubles(String(v));
const toggle = (list: Key[], key: Key) => (list.includes(key) ? list.filter((v) => v !== key) : [...list, key]);
export function Dashboard({
  data,
  date,
  home: { settings: s, patch, preferences, patchPreferences },
  select,
  go,
  reload,
}: HomeProps) {
  const navigation = useNavigation();
  const visibility = preferences.visibility ?? {};
  const [modal, open] = useState<Key | 'settings' | 'search'>(),
    [query, search] = useState(''),
    [more, expand] = useState(false);
  const [days, show] = useState<Day[]>([]),
    [room, setRoom] = useState<{ own: string; low: string; minimum: string; lowDate: string }>(),
    [error, fail] = useState(false);
  const scope = data.portfolios.filter((p) => data.selection.includes(p.id)),
    accounts = scope.flatMap((p) =>
      p.accounts
        .filter((a) => a.opening <= date && (!a.archivedOn || date < a.archivedOn))
        .map((a) => ({ ...a, base: p.types.find((t) => t.id === a.typeId)?.base })),
    );
  const targets = {
    accounts: scope.find((p) =>
      p.accounts.some((a) => a.opening <= date && (!a.archivedOn || date < a.archivedOn)),
    ),
    envelopes: scope.find((p) => p.envelopes.length),
    goals: scope.find((p) => p.hasGoals),
    loans: scope.find((p) =>
      p.accounts.some(
        (a) =>
          a.opening <= date &&
          (!a.archivedOn || date < a.archivedOn) &&
          p.types.some((t) => t.id === a.typeId && ['CREDIT', 'LOAN', 'RECEIVABLE'].includes(t.base)),
      ),
    ),
  };
  const interests = data.intro?.status === 'finished' ? data.intro.goals : [];
  const suggested: Record<Section, boolean> = {
    accounts: true,
    loans: interests.includes('loans'),
    goals: interests.includes('savings'),
    envelopes: interests.includes('family') || interests.includes('expenses'),
  };
  const visible = (key: Section) =>
    visibility[key] === 'show' ||
    (visibility[key] !== 'hide' && (!!targets[key] || (interests.length > 0 && suggested[key])));
  const emphasis: Record<(typeof interests)[number], Key> = {
    loans: 'debt',
    savings: 'savings',
    planning: 'end',
    expenses: 'room',
    family: 'next',
    analytics: 'chart',
  };
  const priority = interests.map((g) => emphasis[g]);
  const cards = s.order.filter(
    (k) => !s.hidden.includes(k) && (!['debt', 'limit'].includes(k) || visible('loans')),
  );
  if (!preferences.desktop && !preferences.mobile)
    cards.sort((a, b) => Number(priority.includes(b)) - Number(priority.includes(a)));
  const links = sectionKeys.filter(visible);
  const shortcuts = scope.length > 0 && links.length > 0 && (
    <section aria-label={dashboardRu.homeLinks} className="daily-actions home-links">
      {links.map((key) => {
        const item = targets[key] ?? scope[0]!;
        return (
          <button
            className="plain"
            key={key}
            onClick={() => (key === 'accounts' ? select(item.id) : navigation.open(key, item.id))}
          >
            {sections[key]}
          </button>
        );
      })}
    </section>
  );
  const quick = <HomeActions scope={scope} data={data} date={date} reload={reload} />;
  const month = date.slice(0, 7) + '-01';
  const horizon = (k: Key) => clampHorizon(s.period[k] ?? 1);
  const through = (k: Key) => {
    const end = new Date(month);
    end.setUTCMonth(end.getUTCMonth() + horizon(k), 0);
    return end.toISOString().slice(0, 10);
  };
  const end = through('room');
  const neededMonths = Math.max(12, ...keys.filter((k) => k !== 'attention').map(horizon));
  useEffect(() => {
    let active = true;
    Promise.all([
      portfolioClient.forecast({
        metric: 'free',
        months: neededMonths,
        start: month,
        today: today(),
      }),
      portfolioClient.spending(date, end),
    ])
      .then(([d, r]) => {
        if (active) {
          show(d);
          setRoom(r);
          fail(false);
        }
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [data, month, date, end, neededMonths]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        search('');
        open('search');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const gap = days.find((d) => d.date >= date && d.date <= through('gap') && BigInt(d.freeLow) < 0n);
  const value = (k: Key, a: (typeof accounts)[number]) => {
    const b = BigInt(a.balance);
    if (k === 'debt') return (a.base === 'LOAN' || a.base === 'CREDIT') && b < 0n ? -b : 0n;
    if (k === 'free' && a.base === 'CREDIT' && a.rule?.creditMode !== 'BALANCE' && b < 0n) return 0n;
    if (k === 'limit') {
      const left = BigInt(a.limit) + (b < 0n ? b : 0n);
      return a.base === 'CREDIT' && left > 0n ? left : 0n;
    }
    return (k === 'free' || k === 'net' || k === 'savings') && a.flags[k] ? b : 0n;
  };
  const total = (k: Key) => amount(accounts.reduce((n, a) => n + value(k, a), 0n));
  const closing = days.find((d) => d.date === through('end'));
  const values: Partial<Record<Key, string | undefined>> = {
    free: rubles(data.summary.free),
    room: room && rubles(room.own),
    net: rubles(data.summary.net),
    gap: gap ? amount(-BigInt(gap.freeLow)) : days.length ? dashboardRu.homeNoGap : undefined,
    savings: rubles(data.summary.savings),
    debt: total('debt'),
    limit: total('limit'),
    end: closing && rubles(closing.close),
  };
  const rows = data.rows;
  const title = (r: Entry) =>
    details(
      r,
      scope.find((p) => p.id === r.portfolioId)!,
    );
  const pending = rows.filter((r) => !r.actual && !r.cancelled);
  type AlertKind = 'gap' | 'short' | 'overdue' | 'pending' | 'credit';
  const alerts: { id: string; text: string; action: () => void; rank: number; kind: AlertKind }[] = [];
  const offers: { id: string; text: string; action: () => void }[] = [];
  const notify = (id: string, text: string, action: () => void, rank: number, kind: AlertKind) => {
    if (s.later[id] !== today()) alerts.push({ id, text, action, rank, kind });
  };
  if (gap && s.hidden.includes('gap'))
    notify(
      'gap' + gap.date,
      ru.gap + ' · ' + formatDay(gap.date) + ' · ' + rubles(gap.freeLow),
      () => go({ date: gap.date }),
      0,
      'gap',
    );
  for (const entry of pending) {
    if (entry.date > through('attention')) continue;
    const short = entry.shortfalls.length > 0;
    const overdue = entry.date < date;
    const warning = short
      ? ru.calShort
      : overdue
        ? ru.overdueOp
        : entry.date === date && entry.kind === 'INCOME'
          ? dashboardRu.homePending
          : '';
    if (warning)
      notify(
        entry.id,
        warning + ' · ' + title(entry).title + ' · ' + formatDay(entry.date),
        () => go({ entry, date: entry.date }),
        short ? 1 : 2,
        short ? 'short' : overdue ? 'overdue' : 'pending',
      );
  }
  for (const p of scope) {
    for (const report of p.credits) {
      const a = p.accounts.find((a) => a.id === report.id);
      for (const code of report.alerts)
        if (a?.credit?.alerts?.includes(code) ?? true)
          notify(
            report.id + code,
            a?.name + ' · ' + ru.alertKinds[code as keyof typeof ru.alertKinds],
            () => select(p.id),
            3,
            'credit',
          );
    }
    if (p.calendar.offer)
      offers.push({ id: 'calendar' + p.id, text: p.name + ' · ' + ru.calendarOffer, action: () => select(p.id) });
  }
  alerts.sort((a, b) => a.rank - b.rank);
  const term = query.trim().toLowerCase();
  const found = rows
    .filter((r) => {
      const t = title(r);
      return [t.title, t.line, t.account, r.comment, ...r.tags, r.seriesId ? ru.seriesSlot : '']
        .join(' ')
        .toLowerCase()
        .includes(term);
    })
    .slice(0, 25);
  const matches = scope.filter((p) =>
    [p.name, ...p.accounts.map((a) => a.name), ...p.categories.map((c) => c.name)].some((v) =>
      v.toLowerCase().includes(term),
    ),
  );
  function move(from: Key, to: Key) {
    const order = [...s.order];
    order.splice(order.indexOf(from), 1);
    order.splice(s.order.indexOf(to), 0, from);
    patch({ order });
  }
  return (
    <div className="home">
      <div className="home-tools">
        <button
          type="button"
          className="plain home-tool"
          title={dashboardRu.homeSearch}
          aria-label={dashboardRu.homeSearch}
          onClick={() => {
            search('');
            open('search');
          }}
        >
          <HomeIcon name="search" />
          <span>{dashboardRu.homeSearch}</span>
        </button>
        <button
          type="button"
          className="plain home-tool"
          title={dashboardRu.widgets}
          aria-label={'⚙ ' + dashboardRu.widgets}
          onClick={() => open('settings')}
        >
          <HomeIcon name="settings" />
          <span>{dashboardRu.widgets}</span>
        </button>
      </div>
      {error && <p role="alert">{ru.connectionError}</p>}
      {scope.map((item) => (
        <LoanOverdue key={item.id} item={item} open={(entry) => go({ entry, date: entry.date })} />
      ))}
      <div className="home-quick">{quick}</div>
      <div className="home-grid metrics">
        {!cards.length && shortcuts}
        {cards.map((k, i) => (
          <Fragment key={k}>
            <div
              className={'tile ' + (s.wide.includes(k) ? 'wide ' : '') + 'tile-' + k}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/x-minty', k)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const from = e.dataTransfer.getData('application/x-minty') as Key;
                if (keys.includes(from)) move(from, k);
              }}
            >
              {k === 'gap' && gap ? (
                <GapHighlight day={gap} select={(date) => go({ date })} />
              ) : k === 'chart' ? (
                days.length > 0 && (
                  <ClosingChart
                    days={days}
                    date={date}
                    length={horizon('chart')}
                    onLengthChange={(months) => patch({ period: { ...s.period, chart: months } })}
                    select={(date) => go({ date })}
                  />
                )
              ) : k === 'attention' ? (
                <>
                  <h3>
                    {dashboardRu.attention} · {alerts.length}
                  </h3>
                  {!alerts.length && <small>{dashboardRu.homeAll}</small>}
                  {alerts.slice(0, more ? undefined : 4).map((n) => (
                    <div className={'notice notice-' + n.kind} key={n.id} data-alert={n.kind}>
                      {n.kind !== 'pending' && <HomeIcon name="alert" className="notice-icon" />}
                      <button type="button" className="plain notice-text" onClick={n.action}>
                        {n.text}
                      </button>
                      <button
                        type="button"
                        className="plain notice-later"
                        title={dashboardRu.later}
                        aria-label={dashboardRu.later}
                        onClick={() =>
                          patch({
                            later: {
                              ...Object.fromEntries(Object.entries(s.later).filter(([, d]) => d === today())),
                              [n.id]: today(),
                            },
                          })
                        }
                      >
                        <HomeIcon name="clock" />
                      </button>
                    </div>
                  ))}
                  {!more && alerts.length > 4 && (
                    <button className="plain" onClick={() => expand(true)}>
                      {dashboardRu.homeMore}
                    </button>
                  )}
                </>
              ) : k === 'next' ? (
                <>
                  <h3>{dashboardRu.upcoming}</h3>
                  {!pending.some((r) => r.date >= date && r.date <= through('next')) && (
                    <small>{dashboardRu.noUpcoming}</small>
                  )}
                  {pending
                    .filter((r) => r.date >= date && r.date <= through('next'))
                    .slice(0, 8)
                    .map((entry) => (
                      <button
                        key={entry.id}
                        className="plain account-row"
                        onClick={() => go({ date: entry.date, entry })}
                      >
                        <span>
                          {title(entry).title}
                          <small>{formatDay(entry.date)}</small>
                        </span>
                        <b className={BigInt(entry.delta) > 0n ? 'inflow' : ''}>
                          {BigInt(entry.delta) > 0n ? '+' : ''}
                          {rubles(entry.delta)}
                        </b>
                      </button>
                    ))}
                </>
              ) : (
                <button type="button" className="plain stat" onClick={() => open(k)}>
                  <span>{names[k]}</span>
                  <strong>{values[k] ?? '…'}</strong>
                  <small className="stat-meta">
                    {k === 'free' && <span className="stat-note">{dashboardRu.freeShort}</span>}
                    {k === 'room' && <span className="stat-note">{dashboardRu.roomShort}</span>}
                    <span>
                      {['room', 'gap', 'end'].includes(k)
                        ? dashboardRu.homeUntil + ' ' + formatDay(through(k))
                        : formatDay(date)}
                    </span>
                  </small>
                </button>
              )}
            </div>
            {i === Math.max(0, ...['next', 'gap', 'attention'].map((v) => cards.indexOf(v as Key))) && shortcuts}
          </Fragment>
        ))}
        {preferences.cardLimits && visible('loans') && <CardSummary items={scope} widget />}
      </div>
      {offers.length > 0 && (
        <section className="home-offers" aria-label={dashboardRu.offers}>
          <h3>{dashboardRu.offers}</h3>
          {offers.map((offer) => (
            <div className="notice notice-offer" key={offer.id}>
              <HomeIcon name="calendar" className="notice-icon" />
              <button type="button" className="plain notice-text" onClick={offer.action}>
                {offer.text}
              </button>
            </div>
          ))}
        </section>
      )}
      {modal && (
        <Dialog
          close={() => open(undefined)}
          size={modal === 'settings' ? 'lg' : 'sm'}
          mobile={modal === 'settings' ? 'sheet' : 'center'}
          title={modal === 'settings' ? dashboardRu.widgets : undefined}
          description={modal === 'settings' ? dashboardRu.homeSettingsHint : undefined}
          className={modal === 'settings' ? 'home-settings' : ''}
        >
          {modal === 'settings' ? (
            <>
              <div className="home-settings-grid">
                <section className="home-settings-section">
                  <h3>{dashboardRu.homeAppearance}</h3>
                  {(
                    [
                      ['theme', dashboardRu.homeTheme, dashboardRu.themes],
                      ['density', dashboardRu.homeDensity, dashboardRu.densityOptions],
                      ['start', dashboardRu.homeStart, dashboardRu.homeSections],
                    ] as const
                  ).map(([field, label, choices]) => (
                    <label key={field}>
                      {label}
                      <select value={s[field]} onChange={(e) => patch({ [field]: e.target.value })}>
                        {Object.entries(choices).map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <fieldset className="home-settings-fieldset">
                    <legend>{dashboardRu.sectionDisplay}</legend>
                    {sectionKeys.map((key) => (
                      <label key={key}>
                        {sections[key]}
                        <select
                          value={visibility[key] ?? 'auto'}
                          onChange={(e) =>
                            patchPreferences({
                              visibility: { ...visibility, [key]: e.target.value as 'auto' | 'show' | 'hide' },
                            })
                          }
                        >
                          {Object.entries(dashboardRu.displayModes).map(([v, label]) => (
                            <option key={v} value={v}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </fieldset>
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={preferences.cardLimits ?? false}
                      onChange={(event) => patchPreferences({ cardLimits: event.target.checked })}
                    />
                    {widgetTitle}
                  </label>
                </section>
                <section className="home-settings-section">
                  <h3>{dashboardRu.homeWidgets}</h3>
                  <div className="home-widget-list">
                    {s.order.map((key, i) => (
                      <div className="widget-option" key={key}>
                        <label className="toggle">
                          <input
                            type="checkbox"
                            checked={!s.hidden.includes(key)}
                            onChange={() => patch({ hidden: toggle(s.hidden, key) })}
                          />
                          {names[key]}
                        </label>
                        <button
                          type="button"
                          className="plain icon-button"
                          disabled={!i}
                          title={ru.moveEarlier + ' · ' + names[key]}
                          aria-label={ru.moveEarlier + ' · ' + names[key]}
                          onClick={() => move(key, s.order[i - 1]!)}
                        >
                          <HomeIcon name="arrowUp" />
                        </button>
                        <button
                          type="button"
                          className="plain icon-button"
                          title={s.wide.includes(key) ? dashboardRu.homeNarrow : dashboardRu.homeExpand}
                          aria-label={s.wide.includes(key) ? dashboardRu.homeNarrow : dashboardRu.homeExpand}
                          aria-pressed={s.wide.includes(key)}
                          onClick={() => patch({ wide: toggle(s.wide, key) })}
                        >
                          <HomeIcon name="expand" />
                        </button>
                        {['gap', 'room', 'end', 'chart', 'next', 'attention'].includes(key) && (
                          <HorizonPicker
                            value={s.period[key] ?? 1}
                            date={date}
                            onChange={(months) => patch({ period: { ...s.period, [key]: months } })}
                            ariaLabel={ru.homeHorizon + ' · ' + names[key]}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              </div>
              <div className="home-settings-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    patch({ order: keys, wide: defaults.wide, hidden: [], period: defaults.period });
                    patchPreferences({ cardLimits: false });
                  }}
                >
                  {dashboardRu.homeReset}
                </button>
                <button type="button" onClick={() => open(undefined)}>
                  {ru.close}
                </button>
              </div>
            </>
          ) : modal === 'search' ? (
            <>
              <h2>{dashboardRu.homeSearch}</h2>
              <input
                autoFocus
                type="search"
                aria-label={dashboardRu.homeSearch}
                value={query}
                placeholder={dashboardRu.homeSearchHint}
                onChange={(e) => search(e.target.value)}
              />
              {ru.forecast.toLowerCase().includes(term) && (
                <button className="plain" onClick={() => go({ date })}>
                  {ru.forecast}
                </button>
              )}
              {ru.analytics.toLowerCase().includes(term) && (
                <button className="plain" onClick={() => select('analytics')}>
                  {ru.analytics}
                </button>
              )}
              {matches.map((p) => (
                <button className="plain" key={p.id} onClick={() => select(p.id)}>
                  {p.name} · {ru.accounts}
                </button>
              ))}
              {found.map((entry, i) => (
                <button className="plain account-row" key={i} onClick={() => go({ entry, date: entry.date })}>
                  {title(entry).title} · {formatDay(entry.date)} · {rubles(entry.delta)}
                </button>
              ))}
              {!matches.length &&
                !found.length &&
                term &&
                !ru.analytics.toLowerCase().includes(term) &&
                !ru.forecast.toLowerCase().includes(term) && <p>{dashboardRu.homeNoResults}</p>}
            </>
          ) : (
            <>
              <h2>{names[modal]}</h2>
              <h3>{values[modal]}</h3>
              {(modal === 'free' || modal === 'room') && (
                <p className="stat-explain">{modal === 'free' ? dashboardRu.freeDetail : dashboardRu.roomDetail}</p>
              )}
              {modal === 'room' && room ? (
                <p>
                  {ru.intradayLow} · {formatDay(room.lowDate)} · {rubles(room.low)}
                  <br />
                  {ru.minimum} · {rubles(room.minimum)}
                </p>
              ) : modal === 'gap' || modal === 'end' ? null : (
                accounts
                  .filter((a) => value(modal, a) !== 0n)
                  .map((a) => (
                    <div key={a.id} className="cal-line">
                      {a.name}
                      <strong>{amount(value(modal, a))}</strong>
                    </div>
                  ))
              )}
              <button
                onClick={() =>
                  go({
                    date:
                      modal === 'gap'
                        ? (gap?.date ?? date)
                        : modal === 'end'
                          ? (closing?.date ?? date)
                          : modal === 'room'
                            ? (room?.lowDate ?? date)
                            : date,
                  })
                }
              >
                {ru.forecast}
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
