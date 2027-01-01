import { spendingGuide } from '@mintyflow/core';
import { insights, type ExpenseFilter } from './insights';
import { insightsRu as insightText } from './insights-ru';
import { singleMonth, type PeriodRange } from './period';
import { useAppearance } from './theme';
import { LoanOverdue } from './loan-overdue';
import { CardSummary, widgetTitle } from './card-limits';
import { preferencesResponseSchema, preferencesSchema, type Preferences } from '@mintyflow/contracts';
import { request } from './security';
import { accountPreferences, asAccountSettings } from './preferences';
import { useEffect, useMemo, useState, useRef } from 'react';
import { today } from './account-shared';
import type { Day } from './calendar';
import { ClosingChart } from './closing-chart';
import { Dialog, rubles } from './finance';
import { workspaceScope } from './workspace-scope';
import { portfolioClient } from './portfolio-client';
import { navRu } from './navigation.ru';
import { useNavigation } from './navigation-context';
import { details, type Entry } from './journal';
import { GapRepairAction } from './gap-repair';
import { accountsRu } from './accounts-ru';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import type { Data } from './workspace';
import { HorizonPicker } from './date-picker';
import { clampHorizon } from './period';
import './dashboard.css';

type IconName =
  | 'search'
  | 'settings'
  | 'alert'
  | 'clock'
  | 'arrowUp'
  | 'expand'
  | 'arrowRight'
  | 'calendar'
  | 'check'
  | 'chevron';
const iconPaths: Record<IconName, string> = {
  check: 'M20 6 9 17l-5-5',
  chevron: 'm6 9 6 6 6-6',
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
  useAppearance(settings.theme, shared.paletteId, settings.density);
  return { settings, patch, ready, preferences: shared, patchPreferences };
}
export type Jump = { expenses?: ExpenseFilter; date: string; entry?: Entry };
const sections = { accounts: ru.accounts, envelopes: navRu.budget, goals: navRu.goals, loans: navRu.loans };
type Section = keyof typeof sections;
const sectionKeys = Object.keys(sections) as Section[];
export type HomeProps = {
  workingPeriod: PeriodRange | null;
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
  heading,
  workingPeriod,
  reload,
  data,
  date,
  home: { settings: s, patch, preferences, patchPreferences },
  select,
  go,
}: HomeProps & { heading: (tools: React.ReactNode) => React.ReactNode }) {
  const navigation = useNavigation();
  const visibility = preferences.visibility ?? {};
  const [modal, open] = useState<Key | 'settings' | 'search'>(),
    [query, search] = useState(''),
    [more, expand] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const scope = workspaceScope(data).selected,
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
  const links = sectionKeys.filter(visible);
  const shortcuts = scope.length > 0 && links.length > 0 && (
    <section aria-label={dashboardRu.homeLinks} className="home-links">
      {links.map((key) => {
        const item = targets[key] ?? scope[0]!;
        return (
          <button
            type="button"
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
  const month = date.slice(0, 7) + '-01';
  const horizon = (k: Key) => clampHorizon(s.period[k] ?? 1);
  const through = (k: Key) => {
    const end = new Date(month);
    end.setUTCMonth(end.getUTCMonth() + horizon(k), 0);
    return end.toISOString().slice(0, 10);
  };
  const end = through('room');
  const neededMonths = Math.max(12, ...keys.filter((k) => k !== 'attention').map(horizon));
  const portfolioIds = scope.map((portfolio) => portfolio.id).join(',');
  const requestKey = JSON.stringify([month, date, end, neededMonths, attempt, portfolioIds]);
  const request = useMemo(
    () => ({ data, key: requestKey, month, date, end, neededMonths }),
    [data, requestKey, month, date, end, neededMonths],
  );
  const [result, setResult] = useState<
    | { key: string; days: Day[]; room: Awaited<ReturnType<typeof portfolioClient.spending>> }
    | { key: string; error: true }
  >();
  const current = result?.key === request.key ? result : undefined;
  const loading = !current;
  const error = !!current && 'error' in current;
  const days = current && 'days' in current ? current.days : [];
  const room = current && 'room' in current ? current.room : undefined;
  useEffect(() => {
    let active = true;
    const key = request.key;
    const selected = workspaceScope(request.data).selected;
    if (!selected.length) {
      setResult({
        key,
        days: [],
        room: { own: '0', low: '0', lowDate: request.date, minimum: '0' },
      });
      return () => {
        active = false;
      };
    }
    const single = selected.length === 1 ? selected[0] : undefined;
    const load = single
      ? Promise.all([
          portfolioClient.forecast({
            metric: 'free',
            months: request.neededMonths,
            start: request.month,
            today: today(),
            portfolio: single.id,
          }),
          portfolioClient.portfolioSpending(single.id, request.date, request.end),
        ])
      : Promise.all([
          portfolioClient.forecast({
            metric: 'free',
            months: request.neededMonths,
            start: request.month,
            today: today(),
            portfolios: selected.map((item) => item.id),
          }),
          portfolioClient.spending(
            request.date,
            request.end,
            selected.map((item) => item.id),
          ),
        ]);
    load
      .then(([days, room]) => {
        if (active) setResult({ key, days, room });
      })
      .catch(() => {
        if (active) setResult((previous) => (previous?.key === key ? previous : { key, error: true }));
      });
    return () => {
      active = false;
    };
  }, [request]);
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
  const gapPortfolio = scope.length === 1 ? scope[0] : undefined;
  const gapCause =
    gap && gap.freeOpen !== gap.freeLow ? gap.steps.find((step) => step.free === gap.freeLow) : undefined;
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
  type AlertKind = 'pace' | 'gap' | 'short' | 'overdue' | 'pending' | 'credit';
  const alerts: { id: string; text: string; action: () => void; rank: number; kind: AlertKind }[] = [];
  const offers: { id: string; text: string; action: () => void }[] = [];
  const notify = (id: string, text: string, action: () => void, rank: number, kind: AlertKind) => {
    if (s.later[id] !== today()) alerts.push({ id, text, action, rank, kind });
  };
  for (const entry of pending) {
    if (entry.date > through('attention')) continue;
    const short = entry.shortfalls.length > 0;
    const overdue = entry.date < date;
    if (short && gap && entry.date === gap.date) continue;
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
      offers.push({
        id: 'calendar' + p.id,
        text: p.name + ' · ' + (p.calendar.available ? ru.calendarApplyOffer : ru.calendarOffer),
        action: () => navigation.open('calendarNotice', p.id),
      });
  }
  const report = insights(data, workingPeriod ?? singleMonth(date), date, go);
  const { risk } = report;
  const change = report.changes.find((c) => c.significant && c.current > 0n);
  if (risk) notify('pace-' + risk.categoryId + '-' + month, risk.text, risk.action, 3, 'pace');
  const income = pending
    .filter((r) => r.kind === 'INCOME' && r.date > date && r.date <= end && BigInt(r.outstanding) > 0n)
    .map((r) => r.date)
    .sort()[0];
  const guide = !error && room && spendingGuide(BigInt(room.own), date, end, income);
  const guideText =
    guide &&
    [
      amount(guide.daily) + ' ' + insightText.perDay,
      amount(guide.weekly) + ' ' + (guide.days < 7 ? insightText.remaining : insightText.perWeek),
      income ? insightText.income + ' ' + formatDay(income) : insightText.horizon + ' ' + formatDay(end),
    ].join(' · ');
  alerts.sort((a, b) => a.rank - b.rank);
  const term = query.trim().toLowerCase();
  const calendarMatch = [navRu.calendar, ru.forecast].some((label) => label.toLowerCase().includes(term));
  const reportsMatch = [navRu.reports, ru.analytics].some((label) => label.toLowerCase().includes(term));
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
    [p.name, ...p.accounts.flatMap((a) => [a.name, a.bank?.name ?? '']), ...p.categories.map((c) => c.name)].some(
      (v) => v.toLowerCase().includes(term),
    ),
  );
  const horizonText = (d: string) => {
    const sameYear = d.slice(0, 4) === date.slice(0, 4);
    return new Date(d).toLocaleDateString('ru-RU', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  };
  const retryLoad = () => {
    setAttempt((value) => value + 1);
  };
  const writable = scope.find((item) => !item.archived && item.role !== 'VIEWER');
  const kind = error ? 'is-error' : loading ? 'is-loading' : gap ? 'is-alert' : 'is-calm';
  const showFree = !s.hidden.includes('free');
  const showRoom = !s.hidden.includes('room');
  const showAttention = !s.hidden.includes('attention');
  const showChart = !s.hidden.includes('chart') && days.length > 0;
  const showNext = !s.hidden.includes('next');

  const upcoming = pending.filter((r) => r.date >= date && r.date <= through('next')).slice(0, 3);
  const flowDays = days.filter((d) => d.date >= month && d.date <= through('chart'));
  const chartGap = flowDays.find((d) => d.date >= date && BigInt(d.freeLow) < 0n);
  const minClosingLow = flowDays.reduce<bigint | undefined>((min, d) => {
    const low = BigInt(d.low);
    return min === undefined || low < min ? low : min;
  }, undefined);
  const moreKeys = (['end', 'net', 'savings', 'debt', 'limit'] as Key[]).filter(
    (k) => !s.hidden.includes(k) && (!['debt', 'limit'].includes(k) || visible('loans')),
  );
  const summaryKeys = moreKeys.filter((k) => k !== 'end');
  const showCredit = visible('loans');
  const hasMore = moreKeys.length > 0 || showCredit || (preferences.cardLimits && visible('loans'));
  const accountsPortfolio = targets.accounts ?? scope[0];
  const figures = (showFree || showRoom) && (
    <div className="home-figures">
      {showRoom && (
        <button type="button" className="home-figure tile-room" disabled={!room} onClick={() => open('room')}>
          <span className="home-figure-label">
            {ru.spendable} <HomeIcon name="arrowRight" />
          </span>
          <strong>{values.room ?? (error ? '—' : '…')}</strong>
          <small className="stat-note">
            {dashboardRu.homeUntil} {horizonText(through('room'))}, {dashboardRu.roomFigureTail}
          </small>
        </button>
      )}
      {showFree && (
        <button type="button" className="home-figure tile-free" onClick={() => open('free')}>
          <span className="home-figure-label">
            {ru.flags.free} <HomeIcon name="arrowRight" />
          </span>
          <strong>{values.free ?? '…'}</strong>
          <small className="stat-note">
            {dashboardRu.freeShort} · {horizonText(date)}
          </small>
        </button>
      )}
    </div>
  );
  const horizonKeys: Key[] = ['gap', 'room', 'end', 'chart', 'next', 'attention'];

  return (
    <div className="home">
      {heading(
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
            aria-label={dashboardRu.widgets}
            onClick={() => open('settings')}
          >
            <HomeIcon name="settings" />
            <span>{dashboardRu.widgets}</span>
          </button>
        </div>,
      )}
      {scope.map((item) => (
        <LoanOverdue key={item.id} item={item} open={(entry) => go({ entry, date: entry.date })} />
      ))}
      {scope.length === 0 ? null : accounts.length === 0 ? (
        <>
          <section className="sheet home-empty">
            <h2>{dashboardRu.emptyTitle}</h2>
            <p>{dashboardRu.emptyText}</p>
            {writable && (
              <button type="button" onClick={() => navigation.open('newAccount', writable.id)}>
                {ru.addAccount}
              </button>
            )}
          </section>
          {shortcuts}
        </>
      ) : (
        <>
          <section
            className={`home-briefing ${kind}`}
            aria-labelledby="home-briefing-title"
            aria-busy={loading || undefined}
            data-status={error ? 'error' : loading ? 'loading' : gap ? 'gap' : 'calm'}
          >
            {kind === 'is-calm' && figures}
            <div className="home-briefing-copy">
              <p className="home-briefing-kicker">
                {error ? (
                  <>
                    <HomeIcon name="alert" />
                    <span>{dashboardRu.forecastUnavailable}</span>
                  </>
                ) : loading ? (
                  <>
                    <HomeIcon name="clock" />
                    <span>{ru.calculating}</span>
                  </>
                ) : gap ? (
                  <>
                    <HomeIcon name="alert" />
                    <span>
                      {horizonText(gap.date)} · {ru.gap} · {dashboardRu.checkedUntil} {horizonText(through('gap'))}
                    </span>
                  </>
                ) : (
                  <>
                    <HomeIcon name="check" />
                    <span>
                      {dashboardRu.checkedUntil} {formatDay(through('gap'))}
                    </span>
                  </>
                )}
              </p>
              <h2 id="home-briefing-title" className="home-briefing-title">
                {error ? (
                  dashboardRu.heroErrorTitle
                ) : loading ? (
                  ru.calculating
                ) : gap ? (
                  <>
                    {ru.missingFunds}{' '}
                    <strong className="home-briefing-number">{amount(-BigInt(gap.freeLow))}</strong>
                  </>
                ) : (
                  dashboardRu.noGapsTitle
                )}
              </h2>
              {error ? (
                <p className="home-briefing-text">{ru.connectionError}</p>
              ) : loading ? null : gap ? (
                <p className="home-briefing-text">
                  {ru.intradayLow} {rubles(gap.freeLow)} · {ru.evening} {rubles(gap.close)}.
                </p>
              ) : (
                <p className="home-briefing-text">
                  {dashboardRu.remainingBy} {horizonText(through('end'))} — {values.end ?? '…'}.
                </p>
              )}
              {!loading && (
                <div className="home-briefing-actions">
                  {error ? (
                    <button type="button" className="home-briefing-primary" onClick={retryLoad}>
                      {ru.retry}
                    </button>
                  ) : gap ? (
                    <>
                      <button
                        type="button"
                        className="home-briefing-primary"
                        onClick={() => go({ date: gap.date })}
                      >
                        {dashboardRu.reviewDate} {horizonText(gap.date)}
                      </button>
                      {gapPortfolio && (
                        <GapRepairAction
                          item={gapPortfolio}
                          operationId={gapCause?.id}
                          date={gap.date}
                          through={through('gap')}
                          reload={reload}
                          className="gap-repair-home"
                        />
                      )}
                      <button type="button" className="plain home-briefing-ghost" onClick={() => go({ date })}>
                        {dashboardRu.wholeForecast}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="home-briefing-primary" onClick={() => go({ date })}>
                      {dashboardRu.openForecast}
                    </button>
                  )}
                </div>
              )}
            </div>
            {kind !== 'is-calm' && figures}
          </section>

          {showRoom && !loading && guideText && (
            <button type="button" className="plain expense-guide" onClick={() => open('room')}>
              {guideText}
            </button>
          )}
          {change && (
            <section className="sheet expense-insights" aria-label={insightText.title}>
              <h2>{insightText.title}</h2>
              <button className="plain" onClick={change.action}>
                {change.text}
              </button>
            </section>
          )}
          {showAttention && alerts.length > 0 && (
            <section className="sheet home-attention tile-attention" aria-label={dashboardRu.attention}>
              <header className="home-section-head">
                <h2>{dashboardRu.attention}</h2>
                <span className="home-count">{alerts.length}</span>
              </header>
              <div className="notice-list">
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
              </div>
              {!more && alerts.length > 4 && (
                <button type="button" className="plain home-more-alerts" onClick={() => expand(true)}>
                  {dashboardRu.homeMore}
                </button>
              )}
            </section>
          )}

          <div className={`home-main-grid${showChart ? '' : ' is-flow-hidden'}`}>
            {showNext && (
              <div className="sheet tile-next">
                <div className="home-next-head">
                  <h2>{dashboardRu.eventsTitle}</h2>
                  <span className="home-muted">
                    {dashboardRu.homeUntil} {horizonText(through('next'))}
                  </span>
                </div>
                {upcoming.length === 0 ? (
                  <p className="home-muted">{dashboardRu.noUpcoming}</p>
                ) : (
                  <div className="home-next-rows">
                    {upcoming.map((entry) => (
                      <button
                        type="button"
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
                  </div>
                )}
              </div>
            )}
            {showChart && (
              <section
                className="sheet home-flow"
                aria-label={dashboardRu.flowTitle + ' ' + horizonText(through('chart'))}
              >
                <header className="home-section-head">
                  <div>
                    <h2>
                      {dashboardRu.flowTitle} {horizonText(through('chart'))}
                    </h2>
                    <p className="home-panel-sub">{dashboardRu.closingChart}</p>
                  </div>
                </header>
                <div className="tile tile-chart">
                  <ClosingChart
                    days={days}
                    date={date}
                    length={horizon('chart')}
                    onLengthChange={(months) => patch({ period: { ...s.period, chart: months } })}
                    select={(date) => go({ date })}
                    bare
                  />
                  <div className={`home-flow-fact${chartGap ? ' is-danger' : ''}`}>
                    <HomeIcon name={chartGap ? 'alert' : 'check'} />
                    <span>
                      {chartGap ? (
                        <>
                          <strong>{horizonText(chartGap.date)}</strong> · {ru.intradayLow}{' '}
                          {rubles(chartGap.freeLow)} · {ru.evening} {rubles(chartGap.close)}
                        </>
                      ) : (
                        <>
                          {dashboardRu.minBalance} до {horizonText(through('chart'))} —{' '}
                          {minClosingLow === undefined ? '—' : rubles(String(minClosingLow))}
                        </>
                      )}
                    </span>
                  </div>
                </div>
              </section>
            )}
            <aside className="home-side">
              <section className="sheet home-accounts" aria-label={ru.accounts}>
                <header className="home-section-head">
                  <h2>{ru.accounts}</h2>
                  <span className="home-panel-sub">
                    {dashboardRu.accountsOnDate} {horizonText(date)}
                  </span>
                </header>
                <div className="home-account-rows">
                  {accounts.map((a) => (
                    <div className="home-account-row" key={a.id}>
                      <i className={'home-account-dot base-' + (a.base ?? 'other').toLowerCase()} />
                      <div className="home-account-copy">
                        <strong>{a.name}</strong>
                        <small>
                          {a.bank ? a.bank.name + ' · ' : ''}
                          {a.base ? accountsRu.bases[a.base] : ''}
                        </small>
                      </div>
                      <strong className={BigInt(a.balance) < 0n ? 'negative' : ''}>{rubles(a.balance)}</strong>
                    </div>
                  ))}
                </div>
                {accountsPortfolio && (
                  <button
                    type="button"
                    className="plain home-inline-link"
                    onClick={() => select(accountsPortfolio.id)}
                  >
                    {dashboardRu.allAccounts}
                    <HomeIcon name="arrowRight" />
                  </button>
                )}
              </section>
            </aside>
          </div>

          {shortcuts}
          {offers.length > 0 && (
            <section className="home-offers" aria-label={dashboardRu.offers}>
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
          {hasMore && (
            <details className="sheet home-more" open>
              <summary>
                <span className="home-more-title">{dashboardRu.moreStats}</span>
                {summaryKeys.length > 0 && (
                  <span className="home-more-values">
                    {summaryKeys.map((k) => `${names[k]} ${values[k] ?? '…'}`).join(' · ')}
                  </span>
                )}
                <HomeIcon name="chevron" className="home-more-chevron" />
              </summary>
              <div className="home-more-body">
                {moreKeys.length > 0 && (
                  <div className="home-more-grid">
                    {moreKeys.map((k) => (
                      <div className={'tile tile-' + k} key={k}>
                        <button
                          type="button"
                          className="plain stat"
                          disabled={k === 'end' && !closing}
                          onClick={() => open(k)}
                        >
                          <span>{names[k]}</span>
                          <strong>{values[k] ?? (error ? '—' : '…')}</strong>
                          <small className="stat-meta">
                            <span>
                              {k === 'end'
                                ? `${dashboardRu.homeUntil} ${formatDay(through('end'))}`
                                : formatDay(date)}
                            </span>
                          </small>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {preferences.cardLimits && visible('loans') && <CardSummary items={scope} widget />}
                {showCredit && (
                  <div className="home-credit-line">
                    <span>{accountsRu.cardsTitle}</span>
                    <span>
                      {ru.calMetrics.debt}: <strong>{values.debt ?? '…'}</strong> · {dashboardRu.homeLimit}:{' '}
                      <strong>{values.limit ?? '…'}</strong>
                    </span>
                  </div>
                )}
              </div>
            </details>
          )}
        </>
      )}
      {modal && (
        <Dialog
          close={() => open(undefined)}
          size={modal === 'settings' ? 'lg' : 'sm'}
          mobile={modal === 'settings' ? 'sheet' : 'center'}
          title={modal === 'settings' ? dashboardRu.widgets : undefined}
          description={modal === 'settings' ? dashboardRu.homeSettingsHintV2 : undefined}
          className={modal === 'settings' ? 'home-settings' : ''}
        >
          {modal === 'settings' ? (
            <>
              <div className="home-settings-grid">
                <section className="home-settings-section">
                  <h3>{dashboardRu.homeAppearance}</h3>
                  {(
                    [
                      ['density', dashboardRu.homeDensity, dashboardRu.densityOptions],
                      [
                        'start',
                        dashboardRu.homeStart,
                        {
                          ...dashboardRu.homeSections,
                          accounts: ru.portfoliosSection,
                          analytics: navRu.reports,
                          forecast: navRu.calendar,
                        },
                      ],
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
                    {keys.map((key) => (
                      <div className="widget-option" key={key}>
                        {key === 'gap' ? (
                          <span className="widget-name">{names[key]}</span>
                        ) : (
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={!s.hidden.includes(key)}
                              onChange={() => patch({ hidden: toggle(s.hidden, key) })}
                            />
                            {names[key]}
                          </label>
                        )}
                        {horizonKeys.includes(key) && (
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
            <div className="home-search">
              <h2>{dashboardRu.homeSearch}</h2>
              <input
                autoFocus
                type="search"
                aria-label={dashboardRu.homeSearch}
                value={query}
                placeholder={dashboardRu.homeSearchHint}
                onChange={(e) => search(e.target.value)}
              />
              {calendarMatch && (
                <button className="plain" onClick={() => go({ date })}>
                  {navRu.calendar}
                </button>
              )}
              {reportsMatch && (
                <button className="plain" onClick={() => select('analytics')}>
                  {navRu.reports}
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
              {!matches.length && !found.length && term && !reportsMatch && !calendarMatch && (
                <p>{dashboardRu.homeNoResults}</p>
              )}
            </div>
          ) : (modal === 'room' && !room) || (modal === 'end' && !closing) ? (
            <p role="status">{error ? dashboardRu.forecastUnavailable : ru.calculating}</p>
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
                  <br />
                  {!loading && guideText}
                  <br />
                  {!loading && guideText && insightText.guide}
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
                {navRu.calendar}
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
