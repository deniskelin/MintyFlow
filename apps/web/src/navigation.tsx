import { navRu } from './navigation.ru';
import { useEffect, useState } from 'react';
import { Dialog } from './finance';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { useHomeContext } from './home-context';
import { useNavigation, type Destination } from './navigation-context';
import type { Portfolio } from './workspace';
import './navigation.css';

export const settingsIcon =
  'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z';
const icons = {
  overview: 'M3 10 12 3l9 7v11h-7v-7h-4v7H3Z',
  operations: 'M3 7h17l-4-4M21 17H4l4 4',
  analytics: 'M4 20V12M12 20V4M20 20V8',
  forecast: 'M3 18l6-7 4 4 8-10m-7 0h7v7',
  accounts: 'M3 5h18v14H3ZM3 10h18M7 15h4',
  calendar: 'M3 5h18v16H3ZM3 10h18M7 3v4M17 3v4M8 15h2',
  more: 'M4 6h16M4 12h16M4 18h16',
  settings: settingsIcon,
};
export type Section = Exclude<keyof typeof icons, 'calendar' | 'more' | 'settings'>;
export type NavigationPage = Section | 'settings';
type Link = Section | Destination;
const primary: Section[] = ['overview', 'operations', 'analytics', 'forecast', 'accounts'];
const defaults: Section[] = ['overview', 'operations', 'forecast'];
const groups: [string, Link[]][] = [
  [navRu.home, ['overview']],
  [navRu.planning, ['calendar', 'forecast', 'scenarios']],
  [navRu.finance, ['accounts', 'operations', 'newAccount', 'loans', 'newLoan', 'series', 'history']],
  [navRu.budget, ['envelopes', 'goals']],
  [navRu.analytics, ['analytics', 'plan', 'capital', 'credit']],
  [navRu.settings, ['settings', 'members', 'categories', 'telegram', 'exchange', 'security']],
];
const labels: Record<Link, string> = {
  overview: ru.overview,
  forecast: ru.forecast,
  operations: ru.operations,
  accounts: ru.accounts,
  analytics: navRu.reportOverview,
  calendar: navRu.calendar,
  scenarios: navRu.scenarios,
  loans: navRu.loans,
  newLoan: navRu.newLoan,
  newAccount: ru.addAccount,
  series: navRu.series,
  history: navRu.history,
  envelopes: navRu.envelopes,
  goals: navRu.goals,
  plan: ru.reports.plan,
  capital: ru.reports.capital,
  credit: navRu.credit,
  members: navRu.members,
  categories: ru.categories,
  telegram: navRu.telegram,
  exchange: navRu.exchange,
  security: ru.security,
  settings: settingsRu.settingsOpen,
};
const mobileLabels: Record<Section, string> = {
  overview: navRu.home,
  forecast: navRu.calendar,
  analytics: navRu.reports,
  operations: ru.operations,
  accounts: ru.accounts,
};
function isSection(key: string): key is Section {
  return primary.some((page) => key === page);
}
export function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

export function ThemeToggle() {
  const { preferences, patchPreferences } = useHomeContext();
  const current = preferences.theme ?? 'system';
  const order = ['system', 'light', 'dark'] as const;
  const next = order[(order.indexOf(current) + 1) % order.length]!;
  const label = `${ru.shellTheme}: ${ru.shellThemes[current]}`;
  return (
    <button
      type="button"
      className="plain shell-theme"
      aria-label={label}
      title={label}
      onClick={() => patchPreferences({ theme: next })}
    >
      <Icon path="M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      <span>{label}</span>
    </button>
  );
}

export type QuickAction = 'EXPENSE' | 'INCOME' | 'transfer' | 'plan' | 'payment';
export const actions: Record<QuickAction, string> = {
  EXPENSE: ru.opTypes.EXPENSE,
  INCOME: ru.opTypes.INCOME,
  transfer: ru.transfer,
  plan: navRu.plan,
  payment: navRu.payment,
};

export function Navigation({
  active,
  collapsed,
  onToggle,
  open,
  portfolio,
  add,
  onLogout,
}: {
  active: NavigationPage;
  collapsed: boolean;
  onToggle: () => void;
  open: Record<Section, () => void>;
  portfolio?: Portfolio | undefined;
  add: ((action?: QuickAction) => void) | undefined;
  onLogout?: (() => void) | undefined;
}) {
  const { preferences, patchPreferences } = useHomeContext();
  const nav = useNavigation();
  const [panel, show] = useState<'all' | 'quick'>();
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 720px)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width: 720px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const toggleLabel = collapsed ? navRu.expandMenu : navRu.collapseMenu;
  const writable = !!portfolio && !portfolio.archived && portfolio.role !== 'VIEWER';
  const available = (key: Link) =>
    key === 'settings' || key === 'security' || key === 'telegram'
      ? nav.settingsAvailable
      : key === 'newLoan' || key === 'newAccount'
        ? writable
        : true;
  const favorites = preferences.favorites ?? [];
  const pinned = groups.flatMap(([, items]) => items).filter((k) => available(k) && favorites.includes(k));
  const configured = preferences.mobileShortcuts?.filter(isSection) ?? [];
  const shortcuts = configured.length === 3 && new Set(configured).size === 3 ? configured : defaults;
  const dialogLabel = (key: Link) => (compact && isSection(key) ? mobileLabels[key] : labels[key]);
  const close = () => show(undefined);
  function follow(key: Link) {
    close();
    if (isSection(key)) open[key]();
    else nav.open(key, portfolio?.id ?? '');
  }
  function route(key: Section) {
    const title = compact ? mobileLabels[key] : ru[key];
    return (
      <button
        type="button"
        className="plain"
        key={key}
        aria-label={title}
        title={title}
        aria-current={active === key ? 'page' : undefined}
        onClick={() => follow(compact && key === 'forecast' ? 'calendar' : key)}
      >
        <Icon path={icons[compact && key === 'forecast' ? 'calendar' : key]} />
        <span>{title}</span>
      </button>
    );
  }
  const addButton = add && (
    <button
      type="button"
      className="add-op"
      data-tour="add-operation"
      title={ru.operation}
      aria-label={ru.operation}
      onClick={() => (compact ? show('quick') : add())}
    >
      <Icon path="M5 12h14M12 5v14" />
      <span>{ru.operation}</span>
    </button>
  );
  const more = compact ? navRu.more : navRu.all;
  const moreCurrent = compact
    ? active === 'settings' || !shortcuts.includes(active)
    : active === 'settings' || (preferences.visibility?.[active] === 'hide' && !favorites.includes(active));
  return (
    <>
      <nav className="workspace-nav" aria-label={settingsRu.settingsMenu}>
        {!compact && (
          <button
            type="button"
            className="plain sidebar-toggle"
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-expanded={!collapsed}
            onClick={onToggle}
          >
            <Icon path={collapsed ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} />
          </button>
        )}
        {compact ? (
          <>
            {shortcuts.slice(0, 2).map(route)}
            {addButton}
            {route(shortcuts[2]!)}
          </>
        ) : (
          <>
            {addButton}
            {primary.filter((k) => preferences.visibility?.[k] !== 'hide' || favorites.includes(k)).map(route)}
            {pinned
              .filter((k) => !isSection(k))
              .map((key) => (
                <button
                  type="button"
                  key={key}
                  className="plain"
                  title={labels[key]}
                  aria-label={labels[key]}
                  onClick={() => follow(key)}
                >
                  <Icon path="M6 3h12v18l-6-4-6 4Z" />
                  <span>{labels[key]}</span>
                </button>
              ))}
          </>
        )}
        <button
          type="button"
          className="plain"
          title={more}
          aria-label={more}
          aria-current={moreCurrent ? 'page' : undefined}
          onClick={() => show('all')}
        >
          <Icon path={icons.more} />
          <span>{more}</span>
        </button>
      </nav>
      {panel === 'all' && (
        <Dialog close={close} title={navRu.all} mobile="sheet">
          <div className="navigation-menu">
            {portfolio && <small>{portfolio.name}</small>}
            {pinned.length > 0 && (
              <div className="pinned-links">
                <strong>{navRu.pinned}</strong>
                {pinned.map((key) => (
                  <button key={key} className="secondary" onClick={() => follow(key)}>
                    {dialogLabel(key)}
                  </button>
                ))}
              </div>
            )}
            {groups.map(([group, items]) => (
              <details open key={group}>
                <summary>{group}</summary>
                {items.filter(available).map((key) => {
                  const pinned = favorites.includes(key);
                  const label = dialogLabel(key);
                  return (
                    <div className="navigation-link" key={key}>
                      <button
                        className="plain"
                        aria-current={active === key ? 'page' : undefined}
                        onClick={() => follow(key)}
                      >
                        {label}
                      </button>
                      <button
                        type="button"
                        className="plain"
                        aria-label={(pinned ? navRu.unpin : navRu.pin) + label}
                        aria-pressed={pinned}
                        onClick={() =>
                          patchPreferences({
                            favorites: pinned ? favorites.filter((k) => k !== key) : [...favorites, key],
                          })
                        }
                      >
                        {pinned ? '★' : '☆'}
                      </button>
                    </div>
                  );
                })}
              </details>
            ))}
            <details>
              <summary>{navRu.shortcuts}</summary>
              {shortcuts.map((key, index) => (
                <label key={index}>
                  {navRu.shortcut} {index + 1}
                  <select
                    value={key}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (!isSection(next)) return;
                      const updated = [...shortcuts];
                      const other = updated.indexOf(next);
                      if (other !== -1) updated[other] = key;
                      updated[index] = next;
                      patchPreferences({ mobileShortcuts: updated });
                    }}
                  >
                    {primary.map((page) => (
                      <option key={page} value={page}>
                        {mobileLabels[page]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <button
                type="button"
                className="plain"
                onClick={() => patchPreferences({ mobileShortcuts: defaults })}
              >
                {navRu.reset}
              </button>
            </details>
            {compact && (
              <div className="navigation-actions">
                <ThemeToggle />
                {onLogout && (
                  <button
                    type="button"
                    className="plain"
                    onClick={() => {
                      close();
                      onLogout();
                    }}
                  >
                    {ru.logout}
                  </button>
                )}
              </div>
            )}
          </div>
        </Dialog>
      )}
      {panel === 'quick' && add && (
        <Dialog close={close} title={navRu.add} mobile="sheet">
          <div className="navigation-menu">
            {(Object.keys(actions) as QuickAction[]).map((key) => (
              <button
                type="button"
                className="secondary"
                key={key}
                onClick={() => {
                  close();
                  add(key);
                }}
              >
                {actions[key]}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}
