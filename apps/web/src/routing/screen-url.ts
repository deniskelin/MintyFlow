import {
  ROUTE_MESSAGES,
  type PathChange,
  type RouteAvailability,
  type RouteMessage,
  type ScreenRoute,
  normalizeUuid,
  resolveScreenPath,
  screenRoutePath,
  type NavigationEffect,
} from './screen-route';
import { hasInviteHash } from './hash-state';

export type QueryParameterName =
  | 'scope'
  | 'portfolio'
  | 'operation'
  | 'launch'
  | 'base'
  | 'tab'
  | 'q'
  | 'category'
  | 'device'
  | 'result'
  | 'actor'
  | 'targetType'
  | 'portfolioMatch'
  | 'from'
  | 'to'
  | 'page'
  | 'event'
  | 'user';

export type DevicesTab = 'offline' | 'journal';

export type QueryChangeReason =
  | 'invalid-uuid'
  | 'unavailable'
  | 'duplicate'
  | 'lowercase'
  | 'sorted'
  | 'order'
  | 'invalid-operation'
  | 'conflicting-operation'
  | 'unavailable-operation'
  | 'invalid-launch'
  | 'invalid-base'
  | 'conflicting'
  | 'disallowed'
  | 'unknown'
  | 'invalid-value';

export interface QueryChange {
  readonly kind: 'query';
  readonly parameter: string;
  readonly reason: QueryChangeReason;
}

export type UrlChange = PathChange | QueryChange;

export interface QueryAvailability {
  readonly activePortfolios?: readonly string[] | ReadonlySet<string>;
  readonly isPortfolioActive?: (portfolioId: string) => boolean;
  readonly isOperationAvailable?: (operationId: string, portfolioIds: readonly string[]) => boolean;
}

export interface ScreenQueryState {
  readonly scope: readonly string[];
  readonly portfolio: readonly string[];
  readonly operation: string | null;
  readonly launch: boolean;
  readonly base: string | null;
  readonly tab: DevicesTab | null;
  readonly event: string | null;
  readonly user: string | null;
  readonly q: string;
  readonly categories: readonly string[];
  readonly devices: readonly string[];
  readonly results: readonly string[];
  readonly actors: readonly string[];
  readonly targetTypes: readonly string[];
  readonly portfolioMatch: 'any' | 'all';
  readonly from: string | null;
  readonly to: string | null;
  readonly page: number;
}

export interface NormalizedQuery {
  readonly search: string;
  readonly state: ScreenQueryState;
  readonly changed: boolean;
  readonly changes: readonly QueryChange[];
  readonly messages: readonly RouteMessage[];
}

export interface ScreenUrlParts {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

const journalQueryParameters = [
  'actor',
  'category',
  'device',
  'event',
  'from',
  'page',
  'portfolio',
  'portfolioMatch',
  'q',
  'result',
  'targetType',
  'to',
] as const satisfies readonly QueryParameterName[];

const modelParameters: ReadonlySet<string> = new Set([
  'scope',
  'portfolio',
  'operation',
  'launch',
  'base',
  'tab',
  'q',
  'category',
  'device',
  'result',
  'actor',
  'targetType',
  'portfolioMatch',
  'from',
  'to',
  'page',
  'event',
  'user',
]);

const targetTypeKeys: ReadonlySet<string> = new Set([
  'operation',
  'account',
  'userAccount',
  'goal',
  'envelope',
  'scenario',
  'snapshot',
  'template',
  'series',
  'credit',
  'loan',
  'transfer',
  'device',
  'passkey',
  'twoFactor',
  'recoveryCodes',
  'invitation',
  'member',
  'type',
  'category',
  'portfolio',
  'calendar',
  'user',
  'registration',
  'telegram',
  'profile',
  'import',
  'entity',
]);

function isJournalRoute(route: ScreenRoute): boolean {
  return (
    (route.key === 'settingsSection' && route.section === 'devices') ||
    (route.key === 'adminSection' && route.section === 'journal') ||
    route.key === 'admin'
  );
}

export function queryParametersForRoute(route: ScreenRoute): readonly QueryParameterName[] {
  switch (route.key) {
    case 'home':
      return ['launch', 'scope'];
    case 'capabilities':
      return ['portfolio'];
    case 'operations':
      return ['operation', 'portfolio'];
    case 'calendar':
    case 'reports':
    case 'report':
      return ['portfolio'];
    case 'newAccount':
      return ['base'];
    case 'admin':
      return ['user', ...journalQueryParameters];
    case 'adminSection':
      return route.section === 'journal' ? [...journalQueryParameters] : [];
    case 'settingsSection':
      return route.section === 'devices' ? ['tab', ...journalQueryParameters] : [];
    case 'notifications':
    case 'accounts':
    case 'newPortfolio':
    case 'portfolio':
    case 'portfolioSettings':
    case 'account':
    case 'accountSettings':
    case 'accountSection':
    case 'settings':
      return [];
  }
}

function normalizeUuidList(
  rawValues: readonly string[],
  parameter: string,
): {
  readonly values: readonly string[];
  readonly changes: readonly QueryChange[];
} {
  const changes: QueryChange[] = [];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of rawValues) {
    const normalized = normalizeUuid(raw);
    if (!normalized) {
      changes.push({ kind: 'query', parameter, reason: 'invalid-uuid' });
      continue;
    }
    if (normalized !== raw) changes.push({ kind: 'query', parameter, reason: 'lowercase' });
    if (seen.has(normalized)) {
      changes.push({ kind: 'query', parameter, reason: 'duplicate' });
      continue;
    }
    seen.add(normalized);
    valid.push(normalized);
  }
  const sorted = [...valid].sort();
  if (valid.some((value, index) => value !== sorted[index])) {
    changes.push({ kind: 'query', parameter, reason: 'sorted' });
  }
  return { values: sorted, changes };
}

function normalizeQueryList(
  rawValues: readonly string[],
  parameter: string,
  normalizeItem: (value: string) => string | undefined,
): { readonly values: readonly string[]; readonly changes: readonly QueryChange[] } {
  const changes: QueryChange[] = [];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of rawValues) {
    const normalized = normalizeItem(raw);
    if (normalized === undefined) {
      changes.push({ kind: 'query', parameter, reason: 'invalid-value' });
      continue;
    }
    if (normalized !== raw) changes.push({ kind: 'query', parameter, reason: 'invalid-value' });
    if (seen.has(normalized)) {
      changes.push({ kind: 'query', parameter, reason: 'duplicate' });
      continue;
    }
    seen.add(normalized);
    valid.push(normalized);
  }
  const sorted = [...valid].sort();
  if (valid.some((value, index) => value !== sorted[index])) {
    changes.push({ kind: 'query', parameter, reason: 'sorted' });
  }
  return { values: sorted, changes };
}

function normalizeSingleString(
  rawValues: readonly string[],
  parameter: string,
  normalizeItem: (value: string) => string | null,
): { readonly value: string | null; readonly changes: readonly QueryChange[] } {
  if (!rawValues.length) return { value: null, changes: [] };
  const changes: QueryChange[] = [];
  if (rawValues.length > 1) changes.push({ kind: 'query', parameter, reason: 'duplicate' });
  const raw = rawValues[0]!;
  const normalized = normalizeItem(raw);
  if (normalized === null) {
    changes.push({ kind: 'query', parameter, reason: 'invalid-value' });
    return { value: null, changes };
  }
  if (normalized !== raw) changes.push({ kind: 'query', parameter, reason: 'invalid-value' });
  return { value: normalized, changes };
}

function validDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizedJournalTab(value: string): string | null {
  return value === 'offline' || value === 'journal' ? value : null;
}

function normalizedJournalCategory(value: string): string | undefined {
  const normalized = value.trim();
  return /^[a-z][a-z0-9_-]*$/.test(normalized) ? normalized : undefined;
}

function normalizedJournalDevice(value: string): string | undefined {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'none' || normalized === 'forgotten') return normalized;
  return normalizeUuid(normalized);
}

function normalizedJournalResult(value: string): string | undefined {
  const normalized = value.trim().toUpperCase();
  return normalized === 'SUCCESS' || normalized === 'FAILED' || normalized === 'DENIED' ? normalized : undefined;
}

function normalizedJournalActor(value: string): string | undefined {
  const normalized = value.trim();
  if (normalized === 'self' || normalized === 'admins' || normalized === 'system') return normalized;
  return normalizeUuid(normalized);
}

function normalizedJournalTargetType(value: string): string | undefined {
  const normalized = value.trim();
  return targetTypeKeys.has(normalized) ? normalized : undefined;
}

function normalizedPortfolioMatch(value: string): string | null {
  return value === 'all' || value === 'any' ? value : null;
}

function normalizedDate(value: string): string | null {
  const normalized = value.trim();
  return validDateOnly(normalized) ? normalized : null;
}

function normalizedPage(value: string): string | null {
  if (!/^\d+$/.test(value)) return null;
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 100000 ? String(page) : null;
}

function normalizedQuery(value: string): string | null {
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= 200 ? normalized : null;
}

function activePortfolioSet(availability?: QueryAvailability): ReadonlySet<string> | undefined {
  const source = availability?.activePortfolios;
  if (source === undefined) return undefined;
  const set = new Set<string>();
  for (const id of source) {
    const normalized = normalizeUuid(id);
    if (normalized) set.add(normalized);
  }
  return set;
}

function normalizeSelection(
  rawValues: readonly string[],
  parameter: 'scope' | 'portfolio',
  activeSet: ReadonlySet<string> | undefined,
  availability: QueryAvailability | undefined,
): {
  readonly values: readonly string[];
  readonly changes: readonly QueryChange[];
  readonly messages: readonly RouteMessage[];
} {
  const seen = new Set<string>();
  const valid: string[] = [];
  const changes: QueryChange[] = [];
  const messages: RouteMessage[] = [];
  let invalid = false;
  let unavailable = false;
  let duplicate = false;

  for (const raw of rawValues) {
    const normalized = normalizeUuid(raw);
    if (!normalized) {
      invalid = true;
      changes.push({ kind: 'query', parameter, reason: 'invalid-uuid' });
      continue;
    }
    if (normalized !== raw) {
      changes.push({ kind: 'query', parameter, reason: 'lowercase' });
    }
    const activeBySet = activeSet === undefined || activeSet.has(normalized);
    const activeByCallback = availability?.isPortfolioActive?.(normalized) !== false;
    if (!activeBySet || !activeByCallback) {
      unavailable = true;
      changes.push({ kind: 'query', parameter, reason: 'unavailable' });
      continue;
    }
    if (seen.has(normalized)) {
      duplicate = true;
      changes.push({ kind: 'query', parameter, reason: 'duplicate' });
      continue;
    }
    seen.add(normalized);
    valid.push(normalized);
  }

  const sorted = [...valid].sort();
  if (valid.some((value, index) => value !== sorted[index])) {
    changes.push({ kind: 'query', parameter, reason: 'sorted' });
  }
  if (invalid || unavailable) messages.push(ROUTE_MESSAGES.portfolioNotFound);
  if (duplicate) messages.push(ROUTE_MESSAGES.portfolioSelectionChanged);
  return { values: sorted, changes, messages };
}

function normalizeSingleOperation(
  rawValues: readonly string[],
  portfolioIds: readonly string[],
  availability: QueryAvailability | undefined,
): {
  readonly operation: string | null;
  readonly changes: readonly QueryChange[];
  readonly messages: readonly RouteMessage[];
} {
  const changes: QueryChange[] = [];
  const messages: RouteMessage[] = [];
  const ids = new Set<string>();
  let invalid = false;
  let lowercase = false;
  for (const raw of rawValues) {
    const id = normalizeUuid(raw);
    if (!id) {
      invalid = true;
      continue;
    }
    if (id !== raw) lowercase = true;
    ids.add(id);
  }
  if (invalid || ids.size !== 1) {
    changes.push({
      kind: 'query',
      parameter: 'operation',
      reason: invalid ? 'invalid-operation' : 'conflicting-operation',
    });
    messages.push(ROUTE_MESSAGES.operationNotFound);
    return { operation: null, changes, messages };
  }
  const operation = [...ids][0] ?? null;
  if (!operation) {
    changes.push({ kind: 'query', parameter: 'operation', reason: 'invalid-operation' });
    messages.push(ROUTE_MESSAGES.operationNotFound);
    return { operation: null, changes, messages };
  }
  if (availability?.isOperationAvailable?.(operation, portfolioIds) === false) {
    changes.push({ kind: 'query', parameter: 'operation', reason: 'unavailable-operation' });
    messages.push(ROUTE_MESSAGES.operationNotFound);
    return { operation: null, changes, messages };
  }
  if (lowercase) changes.push({ kind: 'query', parameter: 'operation', reason: 'lowercase' });
  if (rawValues.length > 1) changes.push({ kind: 'query', parameter: 'operation', reason: 'duplicate' });
  return { operation, changes, messages };
}

function normalizeCapabilityPortfolio(
  rawValues: readonly string[],
  activeSet: ReadonlySet<string> | undefined,
  availability: QueryAvailability | undefined,
): {
  readonly values: readonly string[];
  readonly changes: readonly QueryChange[];
  readonly messages: readonly RouteMessage[];
} {
  const changes: QueryChange[] = [];
  const messages: RouteMessage[] = [];
  const ids = new Set<string>();
  let invalid = false;
  let unavailable = false;
  let lowercase = false;
  for (const raw of rawValues) {
    const normalized = normalizeUuid(raw);
    if (!normalized) {
      invalid = true;
      changes.push({ kind: 'query', parameter: 'portfolio', reason: 'invalid-uuid' });
      continue;
    }
    if (normalized !== raw) lowercase = true;
    const activeBySet = activeSet === undefined || activeSet.has(normalized);
    const activeByCallback = availability?.isPortfolioActive?.(normalized) !== false;
    if (!activeBySet || !activeByCallback) {
      unavailable = true;
      changes.push({ kind: 'query', parameter: 'portfolio', reason: 'unavailable' });
      continue;
    }
    ids.add(normalized);
  }
  if (invalid || unavailable) {
    messages.push(ROUTE_MESSAGES.portfolioNotFound);
    return { values: [], changes, messages };
  }
  if (ids.size > 1) {
    changes.push({ kind: 'query', parameter: 'portfolio', reason: 'conflicting' });
    messages.push(ROUTE_MESSAGES.portfolioSelectionChanged);
    return { values: [], changes, messages };
  }
  const value = [...ids][0];
  if (!value) {
    changes.push({ kind: 'query', parameter: 'portfolio', reason: 'invalid-uuid' });
    messages.push(ROUTE_MESSAGES.portfolioNotFound);
    return { values: [], changes, messages };
  }
  if (lowercase) changes.push({ kind: 'query', parameter: 'portfolio', reason: 'lowercase' });
  if (rawValues.length > 1) changes.push({ kind: 'query', parameter: 'portfolio', reason: 'duplicate' });
  return { values: [value], changes, messages };
}

function normalizeBaseQuery(rawValues: readonly string[]): {
  readonly base: string | null;
  readonly changes: readonly QueryChange[];
  readonly messages: readonly RouteMessage[];
} {
  if (rawValues.length === 0) return { base: null, changes: [], messages: [] };
  if (rawValues.length === 1 && rawValues[0] === 'LOAN') return { base: 'LOAN', changes: [], messages: [] };
  return {
    base: null,
    changes: [{ kind: 'query', parameter: 'base', reason: 'invalid-base' }],
    messages: [ROUTE_MESSAGES.invalidBase],
  };
}

function normalizeSingleLaunch(rawValues: readonly string[]): {
  readonly launch: boolean;
  readonly changes: readonly QueryChange[];
} {
  const changes: QueryChange[] = [];
  if (!rawValues.every((value) => value === '1')) {
    changes.push({ kind: 'query', parameter: 'launch', reason: 'invalid-launch' });
    return { launch: false, changes };
  }
  if (rawValues.length > 1) {
    changes.push({ kind: 'query', parameter: 'launch', reason: 'duplicate' });
  }
  return { launch: true, changes };
}

export function normalizeScreenQuery(
  route: ScreenRoute,
  search: string,
  availability?: QueryAvailability,
): NormalizedQuery {
  const inputSearch = search === '' ? '' : search.startsWith('?') ? search : `?${search}`;
  const body = inputSearch.startsWith('?') ? inputSearch.slice(1) : inputSearch;
  const entries = [...new URLSearchParams(body).entries()];
  const allowed = new Set<string>(queryParametersForRoute(route));
  const changes: QueryChange[] = [];
  const messages: RouteMessage[] = [];
  const grouped = new Map<string, string[]>();
  for (const [key, value] of entries) {
    if (!modelParameters.has(key)) {
      changes.push({ kind: 'query', parameter: key, reason: 'unknown' });
      continue;
    }
    if (!allowed.has(key)) {
      changes.push({ kind: 'query', parameter: key, reason: 'disallowed' });
      continue;
    }
    const values = grouped.get(key);
    if (values) values.push(value);
    else grouped.set(key, [value]);
  }

  const activeSet = activePortfolioSet(availability);
  const journalRoute = isJournalRoute(route);
  const scopeValues = grouped.get('scope') ?? [];
  const portfolioValues = grouped.get('portfolio') ?? [];
  const operationValues = grouped.get('operation') ?? [];
  const launchValues = grouped.get('launch') ?? [];
  const baseValues = grouped.get('base') ?? [];
  const tabValues = grouped.get('tab') ?? [];
  const eventValues = grouped.get('event') ?? [];
  const userValues = grouped.get('user') ?? [];
  const qValues = grouped.get('q') ?? [];
  const fromValues = grouped.get('from') ?? [];
  const toValues = grouped.get('to') ?? [];
  const pageValues = grouped.get('page') ?? [];
  const portfolioMatchValues = grouped.get('portfolioMatch') ?? [];

  const scope = scopeValues.length
    ? normalizeSelection(scopeValues, 'scope', activeSet, availability)
    : { values: [], changes: [], messages: [] };
  const portfolio = portfolioValues.length
    ? route.key === 'capabilities'
      ? normalizeCapabilityPortfolio(portfolioValues, activeSet, availability)
      : journalRoute
        ? { ...normalizeUuidList(portfolioValues, 'portfolio'), messages: [] }
        : normalizeSelection(portfolioValues, 'portfolio', activeSet, availability)
    : { values: [], changes: [], messages: [] };
  const operation = operationValues.length
    ? normalizeSingleOperation(operationValues, portfolio.values, availability)
    : { operation: null, changes: [], messages: [] };
  const launch = launchValues.length ? normalizeSingleLaunch(launchValues) : { launch: false, changes: [] };
  const base = normalizeBaseQuery(baseValues);
  const tab = normalizeSingleString(tabValues, 'tab', normalizedJournalTab);
  const event = normalizeSingleString(eventValues, 'event', (value) => {
    const normalized = value.trim();
    return /^[A-Za-z0-9_-]{1,64}$/.test(normalized) ? normalized : null;
  });
  const user = normalizeSingleString(userValues, 'user', (value) => normalizeUuid(value.trim()) ?? null);
  const q = normalizeSingleString(qValues, 'q', normalizedQuery);
  const from = normalizeSingleString(fromValues, 'from', normalizedDate);
  const to = normalizeSingleString(toValues, 'to', normalizedDate);
  const page = normalizeSingleString(pageValues, 'page', normalizedPage);
  const portfolioMatch = normalizeSingleString(portfolioMatchValues, 'portfolioMatch', normalizedPortfolioMatch);
  const categories = normalizeQueryList(grouped.get('category') ?? [], 'category', normalizedJournalCategory);
  const devices = normalizeQueryList(grouped.get('device') ?? [], 'device', normalizedJournalDevice);
  const results = normalizeQueryList(grouped.get('result') ?? [], 'result', normalizedJournalResult);
  const actors = normalizeQueryList(grouped.get('actor') ?? [], 'actor', normalizedJournalActor);
  const targetTypes = normalizeQueryList(
    grouped.get('targetType') ?? [],
    'targetType',
    normalizedJournalTargetType,
  );

  const rangeReversed = !!from.value && !!to.value && from.value > to.value;
  const effectiveFrom = rangeReversed ? null : from.value;
  const effectiveTo = rangeReversed ? null : to.value;

  changes.push(
    ...scope.changes,
    ...portfolio.changes,
    ...operation.changes,
    ...launch.changes,
    ...base.changes,
    ...tab.changes,
    ...event.changes,
    ...user.changes,
    ...q.changes,
    ...from.changes,
    ...to.changes,
    ...page.changes,
    ...portfolioMatch.changes,
    ...categories.changes,
    ...devices.changes,
    ...results.changes,
    ...actors.changes,
    ...targetTypes.changes,
  );
  if (rangeReversed) changes.push({ kind: 'query', parameter: 'from', reason: 'invalid-value' });
  messages.push(...scope.messages, ...portfolio.messages, ...operation.messages, ...base.messages);

  const output: { readonly name: QueryParameterName; readonly values: readonly string[] }[] = [];
  if (base.base !== null) output.push({ name: 'base', values: [base.base] });
  if (launch.launch) output.push({ name: 'launch', values: ['1'] });
  if (operation.operation !== null) output.push({ name: 'operation', values: [operation.operation] });
  if (portfolio.values.length > 0) output.push({ name: 'portfolio', values: portfolio.values });
  if (scope.values.length > 0) output.push({ name: 'scope', values: scope.values });
  if (tab.value !== null) output.push({ name: 'tab', values: [tab.value] });
  if (event.value !== null) output.push({ name: 'event', values: [event.value] });
  if (user.value !== null) output.push({ name: 'user', values: [user.value] });
  if (q.value !== null) output.push({ name: 'q', values: [q.value] });
  if (effectiveFrom !== null) output.push({ name: 'from', values: [effectiveFrom] });
  if (effectiveTo !== null) output.push({ name: 'to', values: [effectiveTo] });
  if (page.value !== null && Number(page.value) > 1) output.push({ name: 'page', values: [page.value] });
  if (portfolioMatch.value === 'all') output.push({ name: 'portfolioMatch', values: ['all'] });
  if (categories.values.length > 0) output.push({ name: 'category', values: categories.values });
  if (devices.values.length > 0) output.push({ name: 'device', values: devices.values });
  if (results.values.length > 0) output.push({ name: 'result', values: results.values });
  if (actors.values.length > 0) output.push({ name: 'actor', values: actors.values });
  if (targetTypes.values.length > 0) output.push({ name: 'targetType', values: targetTypes.values });
  output.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

  const parts: string[] = [];
  for (const item of output) {
    for (const value of item.values) {
      parts.push(`${encodeURIComponent(item.name)}=${encodeURIComponent(value)}`);
    }
  }
  const canonicalSearch = parts.length > 0 ? `?${parts.join('&')}` : '';
  const changed = canonicalSearch !== inputSearch;
  if (changed && changes.length === 0) {
    changes.push({ kind: 'query', parameter: '', reason: 'order' });
  }

  return {
    search: canonicalSearch,
    state: {
      scope: scope.values,
      portfolio: portfolio.values,
      operation: operation.operation,
      launch: launch.launch,
      base: base.base,
      tab: tab.value as DevicesTab | null,
      event: event.value,
      user: user.value,
      q: q.value ?? '',
      categories: categories.values,
      devices: devices.values,
      results: results.values,
      actors: actors.values,
      targetTypes: targetTypes.values,
      portfolioMatch: portfolioMatch.value === 'all' ? 'all' : 'any',
      from: effectiveFrom,
      to: effectiveTo,
      page: page.value !== null ? Number(page.value) : 1,
    },
    changed,
    changes,
    messages: [...new Set(messages)],
  };
}

export function pathWithHash(path: string, hash: string): string {
  if (!hash) return path;
  return hash.startsWith('#') ? `${path}${hash}` : `${path}#${hash}`;
}

export function splitScreenUrl(url: string): ScreenUrlParts {
  const hashIndex = url.indexOf('#');
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = beforeHash.indexOf('?');
  const search = queryIndex >= 0 ? beforeHash.slice(queryIndex) : '';
  const pathname = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  return { pathname, search, hash };
}

export interface ScreenUrlBuildOptions {
  readonly query?: string | URLSearchParams;
  readonly hash?: string;
  readonly availability?: QueryAvailability;
}

export interface CanonicalScreenUrl {
  readonly url: string;
  readonly path: string;
  readonly search: string;
  readonly hash: string;
  readonly route: ScreenRoute;
  readonly query: NormalizedQuery;
  readonly changed: boolean;
  readonly changes: readonly UrlChange[];
  readonly message: RouteMessage | null;
  readonly messages: readonly RouteMessage[];
}

function queryString(query: string | URLSearchParams | undefined): string {
  if (query === undefined) return '';
  if (typeof query === 'string') return query;
  const serialized = query.toString();
  return serialized === '' ? '' : `?${serialized}`;
}

function normalizeHashInput(hash: string | undefined): string {
  if (hash === undefined || hash === '') return '';
  return hash.startsWith('#') ? hash : `#${hash}`;
}

export function canonicalScreenUrl(route: ScreenRoute, options: ScreenUrlBuildOptions = {}): CanonicalScreenUrl {
  const path = screenRoutePath(route);
  const hash = normalizeHashInput(options.hash);
  const query = normalizeScreenQuery(route, queryString(options.query), options.availability);
  const url = `${path}${query.search}${hash}`;
  return {
    url,
    path,
    search: query.search,
    hash,
    route,
    query,
    changed: query.changed,
    changes: query.changes,
    message: query.messages[0] ?? null,
    messages: query.messages,
  };
}

export interface ScreenUrlResolveOptions {
  readonly availability?: RouteAvailability;
  readonly queryAvailability?: QueryAvailability;
}

export interface ResolvedScreenUrl {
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
  readonly effects: readonly NavigationEffect[];
}

export function resolveScreenUrl(
  input: string | ScreenUrlParts,
  options: ScreenUrlResolveOptions = {},
): ResolvedScreenUrl {
  const parts = typeof input === 'string' ? splitScreenUrl(input) : input;
  const pathResolution = resolveScreenPath(parts.pathname, options.availability);
  const query = normalizeScreenQuery(pathResolution.route, parts.search, options.queryAvailability);
  const hash = parts.hash;
  const messages = [...(pathResolution.message === null ? [] : [pathResolution.message]), ...query.messages].filter(
    (message, index, all) => all.indexOf(message) === index,
  );
  const url = `${pathResolution.path}${query.search}${hash}`;
  const replace = pathResolution.replace || query.changed;
  const changes: UrlChange[] = [...pathResolution.changes, ...query.changes];
  return {
    url,
    path: pathResolution.path,
    search: query.search,
    hash,
    route: pathResolution.route,
    query,
    message: messages[0] ?? null,
    messages,
    replace,
    changed: replace,
    changes,
    effects: pathResolution.effects,
  };
}

export function normalizeScreenUrl(
  input: string | ScreenUrlParts,
  options: ScreenUrlResolveOptions = {},
): ResolvedScreenUrl {
  return resolveScreenUrl(input, options);
}

export type StartSection = 'overview' | 'accounts' | 'operations' | 'forecast' | 'analytics';

export const START_SECTIONS = ['overview', 'accounts', 'operations', 'forecast', 'analytics'] as const;

export const START_SECTION_PATHS: Readonly<Record<StartSection, string>> = {
  overview: '/',
  accounts: '/accounts',
  operations: '/operations',
  forecast: '/calendar',
  analytics: '/reports',
};

export interface StartSectionAvailability {
  readonly accounts?: boolean;
  readonly operations?: boolean;
  readonly calendar?: boolean;
  readonly reports?: boolean;
}

export function isStartSection(value: string): value is StartSection {
  return (
    value === 'overview' ||
    value === 'accounts' ||
    value === 'operations' ||
    value === 'forecast' ||
    value === 'analytics'
  );
}

export function startSectionPath(
  start: string | null | undefined,
  availability: StartSectionAvailability = {},
): string {
  if (start === null || start === undefined || !isStartSection(start)) return '/';
  switch (start) {
    case 'overview':
      return '/';
    case 'accounts':
      return availability.accounts === false ? '/' : '/accounts';
    case 'operations':
      return availability.operations === false ? '/' : '/operations';
    case 'forecast':
      return availability.calendar === false ? '/' : '/calendar';
    case 'analytics':
      return availability.reports === false ? '/' : '/reports';
  }
}

export interface LaunchUrlOptions extends ScreenUrlResolveOptions {
  readonly start?: string | null;
  readonly startAvailability?: StartSectionAvailability;
  readonly hasReturnTarget?: boolean;
  readonly hasDeepLink?: boolean;
}

export interface LaunchResolution {
  readonly url: string;
  readonly path: string;
  readonly hash: string;
  readonly route: ScreenRoute;
  readonly launched: boolean;
  readonly replace: boolean;
  readonly message: RouteMessage | null;
  readonly messages: readonly RouteMessage[];
}

function queryWithoutLaunch(
  route: ScreenRoute,
  state: ScreenQueryState,
  availability?: QueryAvailability,
): NormalizedQuery {
  const params = new URLSearchParams();
  if (state.base !== null) params.append('base', state.base);
  for (const id of state.scope) params.append('scope', id);
  for (const id of state.portfolio) params.append('portfolio', id);
  if (state.operation !== null) params.append('operation', state.operation);
  if (state.tab !== null) params.append('tab', state.tab);
  if (state.event !== null) params.append('event', state.event);
  if (state.user !== null) params.append('user', state.user);
  if (state.q) params.append('q', state.q);
  for (const value of state.categories) params.append('category', value);
  for (const value of state.devices) params.append('device', value);
  for (const value of state.results) params.append('result', value);
  for (const value of state.actors) params.append('actor', value);
  for (const value of state.targetTypes) params.append('targetType', value);
  if (state.portfolioMatch === 'all') params.append('portfolioMatch', 'all');
  if (state.from !== null) params.append('from', state.from);
  if (state.to !== null) params.append('to', state.to);
  if (state.page > 1) params.append('page', String(state.page));
  const serialized = params.toString();
  return normalizeScreenQuery(route, serialized === '' ? '' : `?${serialized}`, availability);
}

function routeForCanonicalPath(path: string): ScreenRoute {
  return resolveScreenPath(path, { isAdmin: true }).route;
}

export function resolveLaunchUrl(input: string | ScreenUrlParts, options: LaunchUrlOptions = {}): LaunchResolution {
  const parts = typeof input === 'string' ? splitScreenUrl(input) : input;
  const canonical = resolveScreenUrl(parts, options);
  const rawSearch = parts.search.startsWith('?') ? parts.search.slice(1) : parts.search;
  const params = new URLSearchParams(rawSearch);
  const launchValues = params.getAll('launch');
  const launchPresent = params.has('launch');
  const rootPath = parts.pathname === '/' || parts.pathname === '';
  const launchValid = rootPath && launchValues.length > 0 && launchValues.every((value) => value === '1');

  if (!launchPresent) {
    return {
      url: canonical.url,
      path: canonical.path,
      hash: canonical.hash,
      route: canonical.route,
      launched: false,
      replace: canonical.replace,
      message: canonical.message,
      messages: canonical.messages,
    };
  }

  if (!launchValid) {
    if (rootPath) {
      return {
        url: canonical.url,
        path: canonical.path,
        hash: canonical.hash,
        route: canonical.route,
        launched: false,
        replace: true,
        message: canonical.message,
        messages: canonical.messages,
      };
    }
    const query = queryWithoutLaunch(canonical.route, canonical.query.state, options.queryAvailability);
    return {
      url: `${canonical.path}${query.search}${canonical.hash}`,
      path: canonical.path,
      hash: canonical.hash,
      route: canonical.route,
      launched: false,
      replace: true,
      message: canonical.message,
      messages: canonical.messages,
    };
  }

  const deepLink = options.hasDeepLink ?? (canonical.query.state.scope.length > 0 || hasInviteHash(parts.hash));
  const blocked = options.hasReturnTarget === true || deepLink;
  if (blocked) {
    const query = queryWithoutLaunch(canonical.route, canonical.query.state, options.queryAvailability);
    const url = `${canonical.path}${query.search}${parts.hash}`;
    return {
      url,
      path: canonical.path,
      hash: parts.hash,
      route: canonical.route,
      launched: false,
      replace: true,
      message: canonical.message,
      messages: canonical.messages,
    };
  }

  const path = startSectionPath(options.start, options.startAvailability);
  const route = routeForCanonicalPath(path);
  return {
    url: `${path}${parts.hash}`,
    path,
    hash: parts.hash,
    route,
    launched: true,
    replace: true,
    message: canonical.message,
    messages: canonical.messages,
  };
}

export interface ReturnTarget {
  readonly path: string;
  readonly search: string;
  readonly hash: string;
  readonly url: string;
  readonly changed: boolean;
}

const returnBase = 'https://mintyflow.invalid';

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function normalizeReturnTarget(value: unknown): ReturnTarget | null {
  if (typeof value !== 'string' || value === '') return null;
  if (hasControlCharacter(value)) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  const hashIndex = value.indexOf('#');
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : '';
  const beforeHash = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const queryIndex = beforeHash.indexOf('?');
  const search = queryIndex >= 0 ? beforeHash.slice(queryIndex) : '';
  const pathname = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  if (pathname === '' || !pathname.startsWith('/') || pathname.startsWith('//')) return null;
  if (pathname.includes('\\')) return null;
  let parsed: URL;
  try {
    parsed = new URL(pathname, returnBase);
  } catch {
    return null;
  }
  if (parsed.origin !== returnBase || parsed.pathname.startsWith('//')) return null;
  const path = parsed.pathname;
  const url = `${path}${search}${hash}`;
  return { path, search, hash, url, changed: url !== value };
}

export function isInternalReturnTarget(value: unknown): boolean {
  return normalizeReturnTarget(value) !== null;
}
