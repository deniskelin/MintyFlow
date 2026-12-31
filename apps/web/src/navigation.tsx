import { accountsRu } from './accounts-ru';
import type { DesktopBlock, Preferences } from '@mintyflow/contracts';
import { navRu } from './navigation.ru';
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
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
export type NavigationPage = Section | 'settings' | 'capabilities' | 'admin';
type Link = Section | Exclude<Destination, 'calendarNotice'> | 'newPortfolio';
const sections: Section[] = ['overview', 'operations', 'forecast', 'accounts', 'analytics'];
export type Shortcut = Link | 'create';
export const defaultOrder: Shortcut[] = ['overview', 'operations', 'create', 'forecast', 'analytics', 'accounts'];
const groups: [string, Shortcut[]][] = [
  [ru.accountGroup, ['newPortfolio', 'loans', 'newAccount', 'newLoan']],
  [ru.operations, ['create', 'series', 'exchange', 'history']],
  [navRu.planning, ['calendar', 'scenarios', 'envelopes', 'goals']],
  [navRu.reports, ['plan', 'capital', 'credit']],
  [ru.portfolioGroup, ['members', 'categories', 'settings', 'telegram', 'security']],
];
const labels: Record<Shortcut, string> = {
  overview: navRu.home,
  forecast: navRu.calendar,
  operations: ru.operations,
  accounts: ru.portfoliosSection,
  analytics: navRu.reports,
  create: ru.capabilities.create,
  calendar: ru.calendarMonth,
  scenarios: navRu.scenarios,
  loans: navRu.loans,
  newPortfolio: accountsRu.newPortfolio,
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
const portfolioLinks: ReadonlySet<Link> = new Set([
  'loans',
  'newAccount',
  'newLoan',
  'series',
  'history',
  'scenarios',
  'envelopes',
  'goals',
  'members',
  'categories',
]);
function isSection(key: string): key is Section {
  return sections.some((page) => key === page);
}
function isShortcut(key: string): key is Shortcut {
  return key === 'create' || isSection(key) || groups.some(([, items]) => items.some((item) => item === key));
}
export const desktopBlockOrder: DesktopBlock[] = ['portfolio', 'quickActions', 'planning', 'reports'];
export const defaultDesktopBlocks: DesktopBlock[] = ['portfolio'];
export const desktopBlockLabels: Record<DesktopBlock, string> = {
  portfolio: ru.portfoliosSection,
  quickActions: ru.capabilities.quickActions,
  planning: navRu.planning,
  reports: navRu.reports,
};
export const desktopBlockLinks: Partial<Record<DesktopBlock, Exclude<Destination, 'calendarNotice'>[]>> = {
  planning: ['calendar', 'scenarios', 'envelopes', 'goals'],
  reports: ['plan', 'capital', 'credit'],
};
export function desktopBlocks(preferences: Pick<Preferences, 'desktopBlocks'>): DesktopBlock[] {
  const saved = preferences.desktopBlocks;
  if (!saved) return [...defaultDesktopBlocks];
  return desktopBlockOrder.filter((block) => saved.includes(block));
}
export function shortcutOrder(saved?: readonly string[]): Shortcut[] {
  if (!saved) return [...defaultOrder];
  if (!saved.every(isShortcut) || new Set(saved).size !== saved.length) return [...defaultOrder];
  if (saved.length === 3) {
    if (saved.includes('create') || !saved.every(isSection)) return [...defaultOrder];
    const base = saved as Section[];
    const legacy = new Set<string>(saved);
    return [
      base[0]!,
      base[1]!,
      'create',
      base[2]!,
      ...defaultOrder.filter((key) => key !== 'create' && !legacy.has(key)),
    ];
  }
  if (saved.length < defaultOrder.length) return [...defaultOrder];
  const order = [...saved] as Shortcut[];
  for (const key of defaultOrder) if (!order.includes(key)) order.push(key);
  return order;
}
export function desktopShortcutConfig(
  preferences: Pick<Preferences, 'desktopShortcuts' | 'desktopShortcutCount' | 'visibility'>,
): { order: Shortcut[]; visible: number } {
  const saved = preferences.desktopShortcuts;
  if (
    saved &&
    saved.length >= defaultOrder.length &&
    saved.every(isShortcut) &&
    new Set(saved).size === saved.length
  ) {
    const order = shortcutOrder(saved);
    return {
      order,
      visible: Math.min(Math.max(preferences.desktopShortcutCount ?? 5, 0), order.length),
    };
  }
  const visible = defaultOrder.slice(0, 5).filter((key) => preferences.visibility?.[key] !== 'hide');
  return { order: [...visible, ...defaultOrder.filter((key) => !visible.includes(key))], visible: visible.length };
}
export function moreLinkCurrent(
  active: NavigationPage,
  state: {
    compact: boolean;
    shortcuts: readonly Shortcut[];
    desktopItems: readonly Shortcut[];
    portfolioBlock: boolean;
  },
): boolean {
  if (active === 'admin') return false;
  if (state.compact) {
    return (
      active === 'settings' || active === 'capabilities' || !state.shortcuts.some((shortcut) => shortcut === active)
    );
  }
  return (
    active === 'settings' ||
    active === 'capabilities' ||
    (isSection(active) &&
      !state.desktopItems.some((item) => item === active) &&
      !(state.portfolioBlock && active === 'accounts'))
  );
}
const capabilityIcons: Partial<Record<Link, string>> = {
  newPortfolio: icons.accounts,
  loans: icons.accounts,
  newAccount: icons.accounts,
  newLoan: icons.accounts,
  calendar: icons.calendar,
  scenarios: icons.forecast,
  envelopes: icons.forecast,
  goals: icons.forecast,
  series: icons.operations,
  exchange: icons.operations,
  history: icons.operations,
  plan: icons.analytics,
  capital: icons.analytics,
  credit: icons.analytics,
  members: icons.settings,
  categories: icons.accounts,
  settings: icons.settings,
  telegram: icons.more,
  security: icons.settings,
};
export function shortcutIcon(key: Shortcut) {
  if (key === 'create') return 'M5 12h14M12 5v14';
  if (isSection(key)) return icons[key === 'forecast' ? 'calendar' : key];
  return capabilityIcons[key] ?? icons.more;
}
function isPlainLinkClick(event: ReactMouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented &&
    (!event.currentTarget.target || event.currentTarget.target === '_self')
  );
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
}: {
  active: NavigationPage;
  collapsed: boolean;
  onToggle: () => void;
  open: Record<Section, () => void>;
  portfolio?: Portfolio | undefined;
  add: ((action?: QuickAction) => void) | undefined;
  onLogout?: (() => void) | undefined;
}) {
  const { preferences } = useHomeContext();
  const nav = useNavigation();
  const [panel, show] = useState<'quick'>();
  const compact = useCompactNavigation();
  const toggleLabel = collapsed ? navRu.expandMenu : navRu.collapseMenu;
  const writable = !!portfolio && !portfolio.archived && portfolio.role !== 'VIEWER';
  const available = (key: Link) =>
    key === 'members' || key === 'security' || key === 'telegram'
      ? !nav.demo && nav.settingsAvailable
      : key === 'settings'
        ? nav.settingsAvailable
        : key === 'newLoan' || key === 'newAccount'
          ? writable
          : true;
  const capabilitiesHref = portfolio ? `/capabilities?portfolio=${portfolio.id}` : '/capabilities';
  function followHref(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
    if (!isPlainLinkClick(event)) return;
    event.preventDefault();
    close();
    nav.navigate(href);
  }
  const shortcuts = shortcutOrder(preferences.mobileShortcuts)
    .filter((key) => (key === 'create' ? add : available(key)))
    .slice(0, 4);
  const desktop = desktopShortcutConfig(preferences);
  const desktopItems = desktop.order
    .filter((key) => (key === 'create' ? add : available(key)))
    .slice(0, desktop.visible);
  const close = () => show(undefined);
  const selectionDestinations: ReadonlySet<Link> = new Set(['plan', 'capital', 'credit', 'calendar']);
  function follow(key: Link) {
    close();
    if (isSection(key)) open[key]();
    else if (key === 'newPortfolio') nav.navigate('/accounts/new');
    else if (key === 'newAccount' || key === 'newLoan') {
      if (!portfolio) return;
      nav.navigate(`/accounts/${portfolio.id}/new${key === 'newLoan' ? '?base=LOAN' : ''}`);
    } else nav.open(key, selectionDestinations.has(key) ? '' : (portfolio?.id ?? ''));
  }
  function route(key: Link) {
    const title = labels[key];
    return (
      <button
        type="button"
        className="plain"
        key={key}
        aria-label={title}
        title={title}
        aria-current={active === key ? 'page' : undefined}
        onClick={() => follow(key)}
      >
        <Icon path={shortcutIcon(key)} />
        <span>{title}</span>
      </button>
    );
  }
  const addButton = add && (
    <button
      type="button"
      key="create"
      className="plain"
      data-tour="add-operation"
      title={ru.operation}
      aria-label={ru.operation}
      onClick={() => (compact ? show('quick') : add())}
    >
      <Icon path={shortcutIcon('create')} />
      <span>{ru.operation}</span>
    </button>
  );
  const more = compact ? navRu.more : navRu.all;
  const portfolioBlock = !compact && desktopBlocks(preferences).includes('portfolio');
  const moreCurrent = moreLinkCurrent(active, { compact, shortcuts, desktopItems, portfolioBlock });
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
        {compact
          ? shortcuts.map((key) => (key === 'create' ? addButton : route(key)))
          : desktopItems.map((key) => (key === 'create' ? addButton : route(key)))}
        <a
          className="plain"
          href={capabilitiesHref}
          title={more}
          aria-label={more}
          aria-current={moreCurrent ? 'page' : undefined}
          onClick={(event) => followHref(event, capabilitiesHref)}
        >
          <Icon path={icons.more} />
          <span>{more}</span>
        </a>
      </nav>
      {panel === 'quick' && add && <QuickMenu close={close} add={add} />}
    </>
  );
}

export { groups as capabilityGroups, labels as capabilityLabels, isSection as isCapabilitySection, portfolioLinks };
export type CapabilityLink = Link;

export function QuickMenu({ close, add }: { close: () => void; add: (action: QuickAction) => void }) {
  return (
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
  );
}

export function useCompactNavigation() {
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 720px)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width: 720px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return compact;
}
