import type { ru } from '../ru';
import {
  SETTINGS_SECTION_ALIASES,
  SETTINGS_SECTION_IDS,
  isSettingsSectionAlias,
  isSettingsSectionId,
  type SettingsSectionId,
} from '../settings-navigation';

export const ACCOUNT_SETTINGS_SECTIONS = [
  'main',
  'rules',
  'forecast',
  'product',
  'loan',
  'statement',
  'balance',
  'archive',
  'limit',
  'grace',
  'minimum',
  'interest',
  'fees',
  'allowance',
  'planning',
  'recurring',
  'alerts',
] as const;

export type AccountSettingsSection = (typeof ACCOUNT_SETTINGS_SECTIONS)[number];
export type AccountSettingsPathSection = Exclude<AccountSettingsSection, 'main'>;

export const APP_SETTINGS_SECTIONS = SETTINGS_SECTION_IDS;

export type AppSettingsSection = SettingsSectionId;

export const REPORT_KEYS = ['summary', 'monthly', 'categories', 'plan', 'capital', 'credit', 'forecast'] as const;

export type ReportKey = (typeof REPORT_KEYS)[number];
export type ReportPathKey = Exclude<ReportKey, 'summary'>;

export type ScreenKey =
  | 'home'
  | 'capabilities'
  | 'notifications'
  | 'operations'
  | 'calendar'
  | 'accounts'
  | 'newPortfolio'
  | 'portfolio'
  | 'portfolioSettings'
  | 'newAccount'
  | 'account'
  | 'accountSettings'
  | 'accountSection'
  | 'reports'
  | 'report'
  | 'admin'
  | 'adminSection'
  | 'settings'
  | 'settingsSection';

export type ScreenRoute =
  | { readonly key: 'home' }
  | { readonly key: 'capabilities' }
  | { readonly key: 'notifications' }
  | { readonly key: 'operations' }
  | { readonly key: 'calendar' }
  | { readonly key: 'accounts' }
  | { readonly key: 'newPortfolio' }
  | { readonly key: 'portfolio'; readonly portfolioId: string }
  | { readonly key: 'portfolioSettings'; readonly portfolioId: string }
  | { readonly key: 'newAccount'; readonly portfolioId: string }
  | { readonly key: 'account'; readonly portfolioId: string; readonly accountId: string }
  | { readonly key: 'accountSettings'; readonly portfolioId: string; readonly accountId: string }
  | {
      readonly key: 'accountSection';
      readonly portfolioId: string;
      readonly accountId: string;
      readonly section: AccountSettingsPathSection;
    }
  | { readonly key: 'reports' }
  | { readonly key: 'report'; readonly report: ReportPathKey }
  | { readonly key: 'admin' }
  | { readonly key: 'adminSection'; readonly section: 'settings' | 'journal' | 'demo' }
  | { readonly key: 'settings' }
  | { readonly key: 'settingsSection'; readonly section: AppSettingsSection };

export interface ScreenTreeEntry {
  readonly key: ScreenKey;
  readonly parent: ScreenKey | null;
  readonly segment: string | null;
  readonly pathTemplate: string;
}

export const SCREEN_TREE: readonly ScreenTreeEntry[] = [
  { key: 'home', parent: null, segment: null, pathTemplate: '/' },
  { key: 'capabilities', parent: 'home', segment: 'capabilities', pathTemplate: '/capabilities' },
  { key: 'notifications', parent: 'home', segment: 'notifications', pathTemplate: '/notifications' },
  { key: 'operations', parent: 'home', segment: 'operations', pathTemplate: '/operations' },
  { key: 'calendar', parent: 'home', segment: 'calendar', pathTemplate: '/calendar' },
  { key: 'accounts', parent: 'home', segment: 'accounts', pathTemplate: '/accounts' },
  { key: 'newPortfolio', parent: 'accounts', segment: 'new', pathTemplate: '/accounts/new' },
  { key: 'portfolio', parent: 'accounts', segment: 'portfolioId', pathTemplate: '/accounts/{portfolioId}' },
  {
    key: 'portfolioSettings',
    parent: 'portfolio',
    segment: 'settings',
    pathTemplate: '/accounts/{portfolioId}/settings',
  },
  {
    key: 'newAccount',
    parent: 'portfolio',
    segment: 'new',
    pathTemplate: '/accounts/{portfolioId}/new',
  },
  {
    key: 'account',
    parent: 'portfolio',
    segment: 'accountId',
    pathTemplate: '/accounts/{portfolioId}/{accountId}',
  },
  {
    key: 'accountSettings',
    parent: 'account',
    segment: 'settings',
    pathTemplate: '/accounts/{portfolioId}/{accountId}/settings',
  },
  {
    key: 'accountSection',
    parent: 'accountSettings',
    segment: 'section',
    pathTemplate: '/accounts/{portfolioId}/{accountId}/settings/{section}',
  },
  { key: 'reports', parent: 'home', segment: 'reports', pathTemplate: '/reports' },
  { key: 'report', parent: 'reports', segment: 'report', pathTemplate: '/reports/{report}' },
  { key: 'admin', parent: 'home', segment: 'admin', pathTemplate: '/admin' },
  { key: 'adminSection', parent: 'admin', segment: 'section', pathTemplate: '/admin/{section}' },
  { key: 'settings', parent: 'home', segment: 'settings', pathTemplate: '/settings' },
  { key: 'settingsSection', parent: 'settings', segment: 'section', pathTemplate: '/settings/{section}' },
];

export interface ScreenPathNode {
  readonly key: ScreenKey;
  readonly route: ScreenRoute;
  readonly segment: string | null;
  readonly href: string;
  readonly current: boolean;
}

export const ROUTE_MESSAGES = {
  invalidBase: 'invalidBase',
  portfolioNotFound: 'portfolioNotFound',
  accountNotFound: 'accountNotFoundInPortfolio',
  accountMissing: 'accountNotFound',
  sectionNotFound: 'settingsSectionNotFound',
  sectionUnavailable: 'settingsSectionUnavailable',
  reportNotFound: 'reportNotFound',
  screenNotFound: 'screenNotFound',
  linkExpired: 'staleLink',
  operationNotFound: 'operationUnavailable',
  portfolioSelectionChanged: 'invalidPortfolioSelection',
} as const satisfies Record<string, keyof typeof ru.routeErrors>;

export type RouteMessage = (typeof ROUTE_MESSAGES)[keyof typeof ROUTE_MESSAGES];

export interface RouteAvailability {
  readonly isPortfolioAvailable?: (portfolioId: string) => boolean;
  readonly isAccountAvailable?: (portfolioId: string, accountId: string) => boolean;
  readonly isAccountSettingsAvailable?: (portfolioId: string, accountId: string) => boolean;
  readonly isAccountSectionAvailable?: (
    portfolioId: string,
    accountId: string,
    section: AccountSettingsPathSection,
  ) => boolean;
  readonly isSettingsSectionAvailable?: (section: AppSettingsSection) => boolean;
  readonly isAdmin?: boolean;
  readonly isReportAvailable?: (report: ReportPathKey) => boolean;
}

export type PathChangeReason =
  'trailing-slash' | 'case' | 'uuid-case' | 'base-section' | 'base-report' | 'special-redirect' | 'no-match';

export interface PathChange {
  readonly kind: 'path';
  readonly reason: PathChangeReason;
}

export type NavigationEffect = 'open-danger';

export interface RouteResolution {
  readonly route: ScreenRoute;
  readonly path: string;
  readonly message: RouteMessage | null;
  readonly replace: boolean;
  readonly changes: readonly PathChange[];
  readonly effects: readonly NavigationEffect[];
  readonly effect: NavigationEffect | null;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const accountSettingsSet: ReadonlySet<string> = new Set(ACCOUNT_SETTINGS_SECTIONS);
const reportSet: ReadonlySet<string> = new Set(REPORT_KEYS);
const reservedPortfolioSegments: ReadonlySet<string> = new Set([
  'categories',
  'types',
  'members',
  'debts',
  'budget',
]);

export function isUuid(value: string): boolean {
  return uuidPattern.test(value);
}

export function normalizeUuid(value: string): string | undefined {
  return isUuid(value) ? value.toLowerCase() : undefined;
}

export function isAccountSettingsSection(value: string): value is AccountSettingsSection {
  return accountSettingsSet.has(value);
}

export function isAppSettingsSection(value: string): value is AppSettingsSection {
  return isSettingsSectionId(value);
}

export function isReportKey(value: string): value is ReportKey {
  return reportSet.has(value);
}

export function screenRoutePath(route: ScreenRoute): string {
  switch (route.key) {
    case 'home':
      return '/';
    case 'capabilities':
      return '/capabilities';
    case 'notifications':
      return '/notifications';
    case 'operations':
      return '/operations';
    case 'calendar':
      return '/calendar';
    case 'accounts':
      return '/accounts';
    case 'newPortfolio':
      return '/accounts/new';
    case 'portfolio':
      return `/accounts/${route.portfolioId}`;
    case 'portfolioSettings':
      return `/accounts/${route.portfolioId}/settings`;
    case 'newAccount':
      return `/accounts/${route.portfolioId}/new`;
    case 'account':
      return `/accounts/${route.portfolioId}/${route.accountId}`;
    case 'accountSettings':
      return `/accounts/${route.portfolioId}/${route.accountId}/settings`;
    case 'accountSection':
      return `/accounts/${route.portfolioId}/${route.accountId}/settings/${route.section}`;
    case 'reports':
      return '/reports';
    case 'report':
      return `/reports/${route.report}`;
    case 'admin':
      return '/admin';
    case 'adminSection':
      return '/admin/' + route.section;
    case 'settings':
      return '/settings';
    case 'settingsSection':
      return `/settings/${route.section}`;
  }
}

export function screenRouteHref(route: ScreenRoute): string {
  return screenRoutePath(route);
}

export function screenRouteSegment(route: ScreenRoute): string | null {
  switch (route.key) {
    case 'home':
      return null;
    case 'capabilities':
      return 'capabilities';
    case 'notifications':
      return 'notifications';
    case 'operations':
      return 'operations';
    case 'calendar':
      return 'calendar';
    case 'accounts':
      return 'accounts';
    case 'newPortfolio':
      return 'new';
    case 'portfolio':
      return route.portfolioId;
    case 'portfolioSettings':
      return 'settings';
    case 'newAccount':
      return 'new';
    case 'account':
      return route.accountId;
    case 'accountSettings':
      return 'settings';
    case 'accountSection':
      return route.section;
    case 'reports':
      return 'reports';
    case 'report':
      return route.report;
    case 'admin':
      return 'admin';
    case 'adminSection':
      return route.section;
    case 'settings':
      return 'settings';
    case 'settingsSection':
      return route.section;
  }
}

function pathNode(route: ScreenRoute, current: boolean): ScreenPathNode {
  return {
    key: route.key,
    route,
    segment: screenRouteSegment(route),
    href: screenRouteHref(route),
    current,
  };
}

export function screenRouteAncestors(route: ScreenRoute): readonly ScreenPathNode[] {
  const routes: ScreenRoute[] = [{ key: 'home' }];
  switch (route.key) {
    case 'home':
      break;
    case 'capabilities':
    case 'notifications':
    case 'operations':
    case 'calendar':
    case 'accounts':
    case 'reports':
    case 'admin':
    case 'settings':
      routes.push(route);
      break;
    case 'newPortfolio':
      routes.push({ key: 'accounts' }, route);
      break;
    case 'portfolio':
      routes.push({ key: 'accounts' }, route);
      break;
    case 'portfolioSettings':
    case 'newAccount':
      routes.push({ key: 'accounts' }, { key: 'portfolio', portfolioId: route.portfolioId }, route);
      break;
    case 'account':
      routes.push({ key: 'accounts' }, { key: 'portfolio', portfolioId: route.portfolioId }, route);
      break;
    case 'accountSettings':
      routes.push(
        { key: 'accounts' },
        { key: 'portfolio', portfolioId: route.portfolioId },
        { key: 'account', portfolioId: route.portfolioId, accountId: route.accountId },
        route,
      );
      break;
    case 'accountSection':
      routes.push(
        { key: 'accounts' },
        { key: 'portfolio', portfolioId: route.portfolioId },
        { key: 'account', portfolioId: route.portfolioId, accountId: route.accountId },
        { key: 'accountSettings', portfolioId: route.portfolioId, accountId: route.accountId },
        route,
      );
      break;
    case 'report':
      routes.push({ key: 'reports' }, route);
      break;
    case 'adminSection':
      routes.push({ key: 'admin' }, route);
      break;
    case 'settingsSection':
      routes.push({ key: 'settings' }, route);
      break;
  }
  return routes.map((item, index) => pathNode(item, index === routes.length - 1));
}

interface ParseResult {
  readonly route: ScreenRoute;
  readonly message: RouteMessage | null;
  readonly reasons: readonly PathChangeReason[];
  readonly effects?: readonly NavigationEffect[];
}

function splitPath(pathname: string): { path: string; segments: readonly string[] } | null {
  const withoutSuffix = pathname.split(/[?#]/, 1)[0] ?? '';
  if (withoutSuffix !== '' && !withoutSuffix.startsWith('/')) return null;
  const path = withoutSuffix === '' ? '/' : withoutSuffix;
  if (path === '/') return { path, segments: [] };
  let trimmed = path;
  while (trimmed.length > 1 && trimmed.endsWith('/')) trimmed = trimmed.slice(0, -1);
  if (trimmed === '/' || trimmed === '') return null;
  const segments = trimmed.slice(1).split('/');
  if (segments.some((segment) => segment === '')) return null;
  return { path: trimmed, segments };
}

function parseSegments(
  segments: readonly string[],
  availability: RouteAvailability,
  reasons: PathChangeReason[],
): ParseResult {
  if (segments.length === 0) return { route: { key: 'home' }, message: null, reasons };

  const first = segments[0] ?? '';
  const firstKey = first.toLowerCase();
  if (firstKey !== first) reasons.push('case');

  if (firstKey === 'capabilities') {
    if (segments.length === 1) return { route: { key: 'capabilities' }, message: null, reasons };
    reasons.push('no-match');
    return { route: { key: 'capabilities' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
  }

  if (firstKey === 'notifications') {
    if (segments.length === 1) return { route: { key: 'notifications' }, message: null, reasons };
    reasons.push('no-match');
    return { route: { key: 'notifications' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
  }
  if (firstKey === 'operations') {
    if (segments.length === 1) return { route: { key: 'operations' }, message: null, reasons };
    reasons.push('no-match');
    return { route: { key: 'operations' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
  }

  if (firstKey === 'calendar') {
    if (segments.length === 1) return { route: { key: 'calendar' }, message: null, reasons };
    reasons.push('no-match');
    return { route: { key: 'calendar' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
  }

  if (firstKey === 'accounts') {
    if (segments.length === 1) return { route: { key: 'accounts' }, message: null, reasons };
    const rawPortfolioId = segments[1] ?? '';
    const secondKey = rawPortfolioId.toLowerCase();
    if (secondKey === 'new') {
      if (rawPortfolioId !== secondKey) reasons.push('case');
      if (segments.length === 2) return { route: { key: 'newPortfolio' }, message: null, reasons };
      reasons.push('no-match');
      return { route: { key: 'newPortfolio' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
    }
    if (secondKey === 'trash') {
      if (rawPortfolioId !== secondKey) reasons.push('case');
      reasons.push('no-match');
      return { route: { key: 'accounts' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
    }
    const portfolioId = normalizeUuid(rawPortfolioId);
    if (!portfolioId) {
      reasons.push('special-redirect');
      return { route: { key: 'accounts' }, message: ROUTE_MESSAGES.portfolioNotFound, reasons };
    }
    if (portfolioId !== rawPortfolioId) reasons.push('uuid-case');
    if (availability.isPortfolioAvailable?.(portfolioId) === false) {
      reasons.push('special-redirect');
      return { route: { key: 'accounts' }, message: ROUTE_MESSAGES.portfolioNotFound, reasons };
    }
    if (segments.length === 2) return { route: { key: 'portfolio', portfolioId }, message: null, reasons };

    const rawAccountId = segments[2] ?? '';
    const childKey = rawAccountId.toLowerCase();
    if (childKey === 'settings' || childKey === 'new' || reservedPortfolioSegments.has(childKey)) {
      if (rawAccountId !== childKey) reasons.push('case');
      if (childKey === 'settings') {
        const route: ScreenRoute = { key: 'portfolioSettings', portfolioId };
        if (segments.length === 3) return { route, message: null, reasons };
        reasons.push('no-match');
        return { route, message: ROUTE_MESSAGES.screenNotFound, reasons };
      }
      if (childKey === 'new') {
        const route: ScreenRoute = { key: 'newAccount', portfolioId };
        if (segments.length === 3) return { route, message: null, reasons };
        reasons.push('no-match');
        return { route, message: ROUTE_MESSAGES.screenNotFound, reasons };
      }
      reasons.push('no-match');
      return { route: { key: 'portfolio', portfolioId }, message: ROUTE_MESSAGES.screenNotFound, reasons };
    }
    const accountId = normalizeUuid(rawAccountId);
    const accountMissing = () =>
      availability.isAccountAvailable !== undefined &&
      !availability.isAccountAvailable(portfolioId, accountId ?? '');
    if (!accountId || (accountId && accountMissing())) {
      reasons.push('special-redirect');
      return {
        route: { key: 'portfolio', portfolioId },
        message: ROUTE_MESSAGES.accountNotFound,
        reasons,
      };
    }
    if (accountId !== rawAccountId) reasons.push('uuid-case');
    if (segments.length === 3) return { route: { key: 'account', portfolioId, accountId }, message: null, reasons };

    const rawSub = segments[3] ?? '';
    const sub = rawSub.toLowerCase();
    if (sub !== rawSub) reasons.push('case');
    if (sub !== 'settings') {
      reasons.push('no-match');
      return {
        route: { key: 'account', portfolioId, accountId },
        message: ROUTE_MESSAGES.screenNotFound,
        reasons,
      };
    }

    const settingsAvailable = availability.isAccountSettingsAvailable?.(portfolioId, accountId) !== false;
    const overview: ScreenRoute = { key: 'account', portfolioId, accountId };
    const baseSettings: ScreenRoute = { key: 'accountSettings', portfolioId, accountId };
    if (!settingsAvailable) {
      reasons.push('special-redirect');
      return { route: overview, message: ROUTE_MESSAGES.sectionUnavailable, reasons };
    }
    if (segments.length === 4) return { route: baseSettings, message: null, reasons };

    const rawSection = segments[4] ?? '';
    const sectionKey = rawSection.toLowerCase();
    if (sectionKey !== rawSection) reasons.push('case');
    if (sectionKey === 'main') {
      reasons.push('base-section');
      if (segments.length > 5) {
        reasons.push('no-match');
        return { route: baseSettings, message: ROUTE_MESSAGES.screenNotFound, reasons };
      }
      return { route: baseSettings, message: null, reasons };
    }
    if (!isAccountSettingsSection(sectionKey) || sectionKey === 'main') {
      reasons.push('special-redirect');
      return { route: baseSettings, message: ROUTE_MESSAGES.sectionNotFound, reasons };
    }
    const section: AccountSettingsPathSection = sectionKey;
    if (availability.isAccountSectionAvailable?.(portfolioId, accountId, section) === false) {
      reasons.push('special-redirect');
      return { route: baseSettings, message: ROUTE_MESSAGES.sectionUnavailable, reasons };
    }
    if (segments.length === 5) {
      return { route: { key: 'accountSection', portfolioId, accountId, section }, message: null, reasons };
    }
    reasons.push('no-match');
    return {
      route: { key: 'accountSection', portfolioId, accountId, section },
      message: ROUTE_MESSAGES.screenNotFound,
      reasons,
    };
  }

  if (firstKey === 'reports') {
    if (segments.length === 1) return { route: { key: 'reports' }, message: null, reasons };
    const rawReport = segments[1] ?? '';
    const reportKey = rawReport.toLowerCase();
    if (reportKey !== rawReport) reasons.push('case');
    if (!isReportKey(reportKey)) {
      reasons.push('special-redirect');
      return { route: { key: 'reports' }, message: ROUTE_MESSAGES.reportNotFound, reasons };
    }
    if (reportKey === 'summary') {
      reasons.push('base-report');
      if (segments.length > 2) {
        reasons.push('no-match');
        return { route: { key: 'reports' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
      }
      return { route: { key: 'reports' }, message: null, reasons };
    }
    const report: ReportPathKey = reportKey;
    if (availability.isReportAvailable?.(report) === false) {
      reasons.push('special-redirect');
      return { route: { key: 'reports' }, message: ROUTE_MESSAGES.reportNotFound, reasons };
    }
    if (segments.length === 2) return { route: { key: 'report', report }, message: null, reasons };
    reasons.push('no-match');
    return { route: { key: 'report', report }, message: ROUTE_MESSAGES.screenNotFound, reasons };
  }

  const legacyAdmin = firstKey === 'settings' && segments[1]?.toLowerCase() === 'admin';
  if (firstKey === 'admin' || legacyAdmin) {
    if (availability.isAdmin !== true) {
      reasons.push('special-redirect');
      return {
        route: legacyAdmin ? { key: 'settings' } : { key: 'home' },
        message: ROUTE_MESSAGES.sectionUnavailable,
        reasons,
      };
    }
    if (legacyAdmin) reasons.push('special-redirect');
    const section = legacyAdmin ? undefined : segments[1]?.toLowerCase();
    if (section && section !== segments[1]) reasons.push('case');
    const route: ScreenRoute =
      section === 'journal' || section === 'settings' || section === 'demo'
        ? { key: 'adminSection', section }
        : { key: 'admin' };
    if (segments.length > (legacyAdmin || route.key === 'adminSection' ? 2 : 1)) {
      reasons.push('no-match');
      return { route, message: ROUTE_MESSAGES.screenNotFound, reasons };
    }
    return { route, message: null, reasons };
  }

  if (firstKey === 'settings') {
    if (segments.length === 1) return { route: { key: 'settings' }, message: null, reasons };
    const rawSection = segments[1] ?? '';
    const sectionKey = rawSection.toLowerCase();
    if (sectionKey !== rawSection) reasons.push('case');
    const hasExtraSegments = segments.length > 2;
    if (isSettingsSectionAlias(sectionKey)) {
      reasons.push('special-redirect');
      const targetSection: AppSettingsSection = SETTINGS_SECTION_ALIASES[sectionKey];
      if (availability.isSettingsSectionAvailable?.(targetSection) === false) {
        return { route: { key: 'settings' }, message: ROUTE_MESSAGES.sectionUnavailable, reasons };
      }
      if (hasExtraSegments) {
        reasons.push('no-match');
        return {
          route: { key: 'settingsSection', section: targetSection },
          message: ROUTE_MESSAGES.screenNotFound,
          reasons,
        };
      }
      const effects: readonly NavigationEffect[] =
        sectionKey === 'danger' ? (['open-danger'] as const) : ([] as const);
      return { route: { key: 'settingsSection', section: targetSection }, message: null, reasons, effects };
    }
    if (!isAppSettingsSection(sectionKey)) {
      reasons.push('special-redirect');
      return { route: { key: 'settings' }, message: ROUTE_MESSAGES.sectionNotFound, reasons };
    }
    const section: AppSettingsSection = sectionKey;
    if (availability.isSettingsSectionAvailable?.(section) === false) {
      reasons.push('special-redirect');
      return { route: { key: 'settings' }, message: ROUTE_MESSAGES.sectionUnavailable, reasons };
    }
    if (segments.length === 2) return { route: { key: 'settingsSection', section }, message: null, reasons };
    reasons.push('no-match');
    return { route: { key: 'settingsSection', section }, message: ROUTE_MESSAGES.screenNotFound, reasons };
  }

  reasons.push('no-match');
  return { route: { key: 'home' }, message: ROUTE_MESSAGES.screenNotFound, reasons };
}

export function resolveScreenPath(pathname: string, availability: RouteAvailability = {}): RouteResolution {
  const rawPath = pathname.split(/[?#]/, 1)[0] ?? '';
  const split = splitPath(pathname);
  const reasons: PathChangeReason[] = [];
  if (split && split.path !== rawPath && rawPath.endsWith('/') && rawPath.length > split.path.length) {
    reasons.push('trailing-slash');
  }
  if (!split) {
    reasons.push('special-redirect');
    return {
      route: { key: 'home' },
      path: '/',
      message: ROUTE_MESSAGES.screenNotFound,
      replace: true,
      changes: [{ kind: 'path', reason: 'special-redirect' }],
      effects: [],
      effect: null,
    };
  }
  const parsed = parseSegments(split.segments, availability, reasons);
  const path = screenRoutePath(parsed.route);
  const uniqueReasons = [...new Set(parsed.reasons)];
  const effects = [...new Set(parsed.effects ?? [])];
  const replace = path !== rawPath || parsed.message !== null || uniqueReasons.length > 0;
  return {
    route: parsed.route,
    path,
    message: parsed.message,
    replace,
    changes: uniqueReasons.map((reason) => ({ kind: 'path', reason })),
    effects,
    effect: effects[0] ?? null,
  };
}

export function parseScreenPath(pathname: string): ScreenRoute | undefined {
  const resolved = resolveScreenPath(pathname, { isAdmin: true });
  return resolved.message === null ? resolved.route : undefined;
}
