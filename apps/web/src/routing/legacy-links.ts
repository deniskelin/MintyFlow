import {
  ACCOUNT_SETTINGS_SECTIONS,
  ROUTE_MESSAGES,
  type AccountSettingsSection,
  type RouteAvailability,
  type RouteMessage,
  type ScreenRoute,
  isAccountSettingsSection,
  normalizeUuid,
} from './screen-route';
import {
  resolveScreenUrl,
  splitScreenUrl,
  type NormalizedQuery,
  type QueryAvailability,
  type ScreenUrlParts,
  type UrlChange,
} from './screen-url';

export interface LegacyLinkOptions {
  readonly availability?: RouteAvailability;
  readonly queryAvailability?: QueryAvailability;
  readonly knownAccountSections?: readonly AccountSettingsSection[];
}

export interface LegacyLinkResult {
  readonly url: string;
  readonly path: string;
  readonly search: string;
  readonly hash: string;
  readonly route: ScreenRoute;
  readonly query: NormalizedQuery;
  readonly message: RouteMessage | null;
  readonly messages: readonly RouteMessage[];
  readonly replace: boolean;
  readonly changed: boolean;
  readonly changes: readonly UrlChange[];
  readonly migrated: true;
}

const legacyParameters = ['operation', 'account', 'tab', 'section', 'portfolio'] as const;

function isRootPath(pathname: string): boolean {
  return pathname === '' || pathname === '/';
}

function hasAnyLegacyParameter(params: URLSearchParams): boolean {
  return legacyParameters.some((name) => params.has(name));
}

function searchBody(search: string): string {
  return search.startsWith('?') ? search.slice(1) : search;
}

export function hasLegacyLinkParameters(input: string | ScreenUrlParts): boolean {
  const parts = typeof input === 'string' ? splitScreenUrl(input) : input;
  if (!isRootPath(parts.pathname)) return false;
  return hasAnyLegacyParameter(new URLSearchParams(searchBody(parts.search)));
}

function isKnownAccountSection(
  section: string,
  known: readonly AccountSettingsSection[] | undefined,
): section is Exclude<AccountSettingsSection, 'main'> {
  if (section === 'main' || !isAccountSettingsSection(section)) return false;
  const source = known ?? ACCOUNT_SETTINGS_SECTIONS;
  return source.some((key) => key.toLowerCase() === section);
}

function finishLegacy(
  resolved: ReturnType<typeof resolveScreenUrl>,
  warnings: readonly RouteMessage[],
): LegacyLinkResult {
  const messages = [...resolved.messages, ...warnings].filter(
    (message, index, all) => all.indexOf(message) === index,
  );
  return {
    url: resolved.url,
    path: resolved.path,
    search: resolved.search,
    hash: resolved.hash,
    route: resolved.route,
    query: resolved.query,
    message: messages[0] ?? null,
    messages,
    replace: true,
    changed: true,
    changes: resolved.changes,
    migrated: true,
  };
}

function withHash(path: string, hash: string): string {
  return `${path}${hash}`;
}

export function migrateLegacyLink(
  input: string | ScreenUrlParts,
  options: LegacyLinkOptions = {},
): LegacyLinkResult | null {
  const parts = typeof input === 'string' ? splitScreenUrl(input) : input;
  if (!isRootPath(parts.pathname)) return null;
  const params = new URLSearchParams(searchBody(parts.search));
  if (!hasAnyLegacyParameter(params)) return null;

  const hash = parts.hash;
  const warnings: RouteMessage[] = [];
  const resolveOptions = {
    ...(options.availability !== undefined ? { availability: options.availability } : {}),
    ...(options.queryAvailability !== undefined ? { queryAvailability: options.queryAvailability } : {}),
  };

  const hasOperation = params.has('operation');
  const rawOperation = params.get('operation') ?? '';
  const operationId = hasOperation ? normalizeUuid(rawOperation) : undefined;
  if (hasOperation && !operationId) {
    warnings.push(ROUTE_MESSAGES.operationNotFound);
  }

  if (operationId) {
    const query = new URLSearchParams();
    query.set('operation', operationId);
    if (params.has('portfolio')) {
      const rawPortfolio = params.get('portfolio') ?? '';
      const portfolioId = normalizeUuid(rawPortfolio);
      if (portfolioId) query.set('portfolio', portfolioId);
      else warnings.push(ROUTE_MESSAGES.portfolioNotFound);
    }
    const target = `/operations?${query.toString()}${hash}`;
    return finishLegacy(resolveScreenUrl(target, resolveOptions), warnings);
  }

  const hasPortfolio = params.has('portfolio');
  const rawPortfolio = params.get('portfolio') ?? '';
  const portfolioId = hasPortfolio ? normalizeUuid(rawPortfolio) : undefined;
  const hasAccount = params.has('account');
  const rawAccount = params.get('account') ?? '';
  const accountPresent = hasAccount && rawAccount !== '';
  const accountId = accountPresent ? normalizeUuid(rawAccount) : undefined;

  if (portfolioId) {
    if (!accountPresent) {
      const target = withHash(`/accounts/${portfolioId}`, hash);
      return finishLegacy(resolveScreenUrl(target, resolveOptions), warnings);
    }
    if (!accountId) {
      warnings.push(ROUTE_MESSAGES.accountNotFound);
      const target = withHash(`/accounts/${portfolioId}`, hash);
      return finishLegacy(resolveScreenUrl(target, resolveOptions), warnings);
    }

    const rawTab = params.get('tab') ?? '';
    const rawSection = params.get('section') ?? '';
    const tab = rawTab.toLowerCase();
    const section = rawSection.toLowerCase();
    let path: string;

    if (rawTab === '' || tab === 'overview') {
      path = `/accounts/${portfolioId}/${accountId}`;
    } else if (tab === 'settings') {
      if (rawSection === '' || section === 'main') {
        path = `/accounts/${portfolioId}/${accountId}/settings`;
      } else if (isKnownAccountSection(section, options.knownAccountSections)) {
        path = `/accounts/${portfolioId}/${accountId}/settings/${section}`;
      } else {
        path = `/accounts/${portfolioId}/${accountId}/settings`;
        warnings.push(ROUTE_MESSAGES.sectionNotFound);
      }
    } else {
      path = `/accounts/${portfolioId}/${accountId}`;
      warnings.push(ROUTE_MESSAGES.linkExpired);
    }
    return finishLegacy(resolveScreenUrl(withHash(path, hash), resolveOptions), warnings);
  }

  if (accountPresent) {
    warnings.push(ROUTE_MESSAGES.accountMissing);
    return finishLegacy(resolveScreenUrl(withHash('/accounts', hash), resolveOptions), warnings);
  }

  if (hasPortfolio) {
    warnings.push(ROUTE_MESSAGES.portfolioNotFound);
    return finishLegacy(resolveScreenUrl(withHash('/accounts', hash), resolveOptions), warnings);
  }

  const rootInput = `/${parts.search}${hash}`;
  return finishLegacy(resolveScreenUrl(rootInput, resolveOptions), warnings);
}
