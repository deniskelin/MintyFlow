import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { accountsRu } from '../accounts-ru';
import { sections as cardSectionLabels } from '../card-menu';
import { Dialog } from '../finance';
import { navRu } from '../navigation.ru';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { hasInviteHash, removeInviteFromHash, stripTelegramHash } from './hash-state';
import {
  createHistoryEngine,
  handleBeforeUnload,
  needsBeforeUnload,
  type ConfirmationRequest,
  type HistoryAdapter,
  type HistoryEngine,
  type HistoryRecordState,
  type HistoryTransition,
  type TimerAdapter,
} from './history-engine';
import { migrateLegacyLink } from './legacy-links';
import {
  screenRouteAncestors,
  screenRouteHref,
  type AccountSettingsPathSection,
  type AppSettingsSection,
  type NavigationEffect,
  type ReportPathKey,
  type RouteAvailability,
  type RouteMessage,
  type ScreenRoute,
} from './screen-route';
import {
  normalizeReturnTarget,
  resolveLaunchUrl,
  resolveScreenUrl,
  splitScreenUrl,
  startSectionPath,
  type NormalizedQuery,
  type QueryAvailability,
  type ScreenQueryState,
  type StartSectionAvailability,
  type UrlChange,
} from './screen-url';

export type AppRouterAvailability = RouteAvailability & QueryAvailability;

export interface AppRouterPathLabels {
  readonly portfolios?: Readonly<Record<string, string>> | undefined;
  readonly accounts?: Readonly<Record<string, string>> | undefined;
  readonly accountSections?: Readonly<Record<string, string>> | undefined;
  readonly appSettingsSections?: Readonly<Record<string, string>> | undefined;
  readonly reports?: Readonly<Record<string, string>> | undefined;
}

export interface AppUrlResolution {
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
  readonly launched: boolean;
  readonly pendingLaunch: boolean;
}

export interface ResolveAppUrlOptions {
  readonly availability?: RouteAvailability;
  readonly queryAvailability?: QueryAvailability;
  readonly start?: string | null;
  readonly startAvailability?: StartSectionAvailability;
  readonly hasReturnTarget?: boolean;
  readonly applyStart?: boolean;
}

function uniqueMessages(messages: readonly RouteMessage[]): readonly RouteMessage[] {
  return messages.filter((message, index) => messages.indexOf(message) === index);
}

export function transitionRouteMessages(
  next: readonly RouteMessage[],
  previous: readonly RouteMessage[],
  canonicalizing: boolean,
): readonly RouteMessage[] {
  if (next.length > 0) return next;
  return canonicalizing ? previous : [];
}

export function scheduleTransitionMessages(
  setMessages: (update: (previous: readonly RouteMessage[]) => readonly RouteMessage[]) => void,
  nextMessages: readonly RouteMessage[],
  canonicalizingRef: { readonly current: boolean },
): void {
  const canonicalizing = canonicalizingRef.current;
  setMessages((previous) => transitionRouteMessages(nextMessages, previous, canonicalizing));
}

export function shouldEnableLaunchAfterAuthentication(input: {
  readonly authRequired: boolean;
  readonly pendingLaunch: boolean;
  readonly rootEntry: boolean;
}): boolean {
  return input.pendingLaunch || (input.authRequired && input.rootEntry);
}

/** Canonicalization must wait until the session or offline unlock is confirmed. */
export function authHeldUrlReplacement(
  currentUrl: string,
  resolvedUrl: string,
  authPending: boolean,
): string | null {
  return authPending || resolvedUrl === currentUrl ? null : resolvedUrl;
}

export function resolveAppUrl(input: string, options: ResolveAppUrlOptions = {}): AppUrlResolution {
  const availability = options.availability;
  const queryAvailability = options.queryAvailability;
  const resolveOptions = {
    ...(availability !== undefined ? { availability } : {}),
    ...(queryAvailability !== undefined ? { queryAvailability } : {}),
  };
  const legacy = migrateLegacyLink(input, resolveOptions);
  const raw = legacy ? legacy.url : input;
  const parts = splitScreenUrl(raw);
  const params = new URLSearchParams(parts.search.startsWith('?') ? parts.search.slice(1) : parts.search);
  const launchPresent = params.has('launch');
  let chosenUrl = raw;
  let launched = false;
  let pendingLaunch = false;
  let launchReplace = false;
  let launchMessages: readonly RouteMessage[] = [];

  if (launchPresent) {
    const probe = resolveLaunchUrl(parts, {
      ...resolveOptions,
      ...(options.hasReturnTarget !== undefined ? { hasReturnTarget: options.hasReturnTarget } : {}),
    });
    if (probe.launched) {
      if (options.applyStart === true) {
        const applied = resolveLaunchUrl(parts, {
          ...resolveOptions,
          ...(options.hasReturnTarget !== undefined ? { hasReturnTarget: options.hasReturnTarget } : {}),
          ...(options.start !== undefined ? { start: options.start } : {}),
          ...(options.startAvailability !== undefined ? { startAvailability: options.startAvailability } : {}),
        });
        chosenUrl = applied.url;
        launched = applied.launched;
        launchReplace = true;
        launchMessages = applied.messages;
      } else {
        chosenUrl = raw;
        pendingLaunch = true;
      }
    } else {
      chosenUrl = probe.url;
      launchReplace = probe.replace;
      launchMessages = probe.messages;
    }
  }

  const resolved = resolveScreenUrl(chosenUrl, resolveOptions);
  const messages = uniqueMessages([...(legacy ? legacy.messages : []), ...launchMessages, ...resolved.messages]);
  const replace = legacy !== null || launchReplace || resolved.replace;
  return {
    url: resolved.url,
    path: resolved.path,
    search: resolved.search,
    hash: resolved.hash,
    route: resolved.route,
    query: resolved.query,
    message: messages[0] ?? null,
    messages,
    replace,
    changed: replace,
    changes: resolved.changes,
    effects: resolved.effects,
    launched,
    pendingLaunch,
  };
}

export interface AuthReturnClassification {
  readonly returnTarget: string | null;
  readonly launch: boolean;
}

/** Captures a valid internal return target and separates it from the root launch marker. */
export function classifyAuthReturnTarget(input: string): AuthReturnClassification {
  const normalized = normalizeReturnTarget(input);
  if (!normalized) return { returnTarget: null, launch: false };
  const parts = splitScreenUrl(normalized.url);
  const params = new URLSearchParams(parts.search.startsWith('?') ? parts.search.slice(1) : parts.search);
  const otherParameters = [...params.keys()].some((key) => key !== 'launch');
  const launchValues = params.getAll('launch');
  const launchValid =
    parts.pathname === '/' &&
    launchValues.length > 0 &&
    launchValues.every((value) => value === '1') &&
    !otherParameters &&
    !hasInviteHash(parts.hash);
  if (launchValid) return { returnTarget: null, launch: true };
  if (parts.pathname === '/' && parts.search === '' && parts.hash === '') {
    return { returnTarget: null, launch: false };
  }
  return { returnTarget: normalized.url, launch: false };
}

export interface AppPathNode {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
}

export interface AppPathModel {
  readonly brand: {
    readonly label: string;
    readonly href: string;
    readonly current: boolean;
  };
  readonly nodes: readonly AppPathNode[];
}

function appSettingsSectionLabel(section: AppSettingsSection): string {
  switch (section) {
    case 'account':
      return settingsRu.account;
    case 'security':
      return ru.security;
    case 'devices':
      return settingsRu.devices;
    case 'notifications':
      return settingsRu.notifications.title;
    case 'telegram':
      return settingsRu.telegram;
    case 'data':
      return settingsRu.dataArchive.title;
    case 'appearance':
      return settingsRu.settingsSectionAppearance;
    case 'help':
      return settingsRu.settingsSectionHelp;
    case 'about':
      return settingsRu.settingsSectionAbout;
  }
}

function accountSectionLabel(section: AccountSettingsPathSection): string {
  switch (section) {
    case 'rules':
      return accountsRu.rules;
    case 'forecast':
      return accountsRu.settingsPage.forecast;
    case 'product':
      return accountsRu.settingsPage.terms;
    case 'loan':
      return accountsRu.settingsPage.loan;
    case 'statement':
      return accountsRu.settingsPage.statement;
    case 'balance':
      return accountsRu.settingsPage.reconcile;
    case 'archive':
      return accountsRu.accountList.archive;
    case 'limit':
      return cardSectionLabels.limit;
    case 'grace':
      return cardSectionLabels.grace;
    case 'minimum':
      return cardSectionLabels.minimum;
    case 'interest':
      return cardSectionLabels.interest;
    case 'fees':
      return cardSectionLabels.fees;
    case 'allowance':
      return cardSectionLabels.allowance;
    case 'planning':
      return cardSectionLabels.planning;
    case 'recurring':
      return cardSectionLabels.recurring;
    case 'alerts':
      return cardSectionLabels.alerts;
  }
}

function reportLabel(report: ReportPathKey, labels: AppRouterPathLabels): string {
  return labels.reports?.[report] ?? ru.reports[report];
}

function routeLabel(route: ScreenRoute, labels: AppRouterPathLabels): string {
  switch (route.key) {
    case 'home':
      return 'MintyFlow';
    case 'capabilities':
      return navRu.all;
    case 'notifications':
      return ru.inbox.title;
    case 'operations':
      return ru.operations;
    case 'calendar':
      return navRu.calendar;
    case 'accounts':
      return ru.portfoliosSection;
    case 'newPortfolio':
      return accountsRu.newPortfolioTitle;
    case 'portfolio':
      return (
        labels.portfolios?.[route.portfolioId] ??
        labels.portfolios?.[route.portfolioId.toLowerCase()] ??
        settingsRu.journalUi.metadataLabels.portfolioId
      );
    case 'portfolioSettings':
      return accountsRu.settings;
    case 'newAccount':
      return accountsRu.newAccountTitle;
    case 'account':
      return (
        labels.accounts?.[route.accountId] ??
        labels.accounts?.[route.accountId.toLowerCase()] ??
        settingsRu.journalUi.metadataLabels.accountId
      );
    case 'accountSettings':
      return accountsRu.accountPage.settings;
    case 'accountSection':
      return labels.accountSections?.[route.section] ?? accountSectionLabel(route.section);
    case 'reports':
      return navRu.reports;
    case 'report':
      return reportLabel(route.report, labels);
    case 'admin':
      return settingsRu.settingsAdmin;
    case 'adminSection':
      return settingsRu.adminSections[route.section];
    case 'settings':
      return ru.settingsTitle;
    case 'settingsSection':
      return labels.appSettingsSections?.[route.section] ?? appSettingsSectionLabel(route.section);
  }
}

function portfolioQuery(ids: readonly string[]): string {
  if (ids.length === 0) return '';
  const params = new URLSearchParams();
  for (const id of ids) params.append('portfolio', id);
  return `?${params.toString()}`;
}

function routeHref(route: ScreenRoute, resolution: ResolveAppUrlInput): string {
  const base = screenRouteHref(route);
  if (resolution.route.key === 'report' && (route.key === 'reports' || route.key === 'report')) {
    return `${base}${portfolioQuery(resolution.query.state.portfolio)}`;
  }
  if (
    route.key === 'newAccount' &&
    resolution.route.key === 'newAccount' &&
    resolution.query.state.base === 'LOAN'
  ) {
    return `${base}?base=LOAN`;
  }
  return base;
}

export type ResolveAppUrlInput = Pick<AppUrlResolution, 'route' | 'search' | 'query'>;

export function buildScreenPathModel(
  resolution: ResolveAppUrlInput,
  labels: AppRouterPathLabels = {},
): AppPathModel {
  const brandCurrent = resolution.route.key === 'home';
  const ancestors = screenRouteAncestors(resolution.route);
  const nodes = ancestors
    .filter((node) => node.route.key !== 'home')
    .map((node) => ({
      key: node.key,
      label: routeLabel(node.route, labels),
      href: routeHref(node.route, resolution),
      current: node.current,
    }));
  return {
    brand: { label: 'MintyFlow', href: '/', current: brandCurrent },
    nodes,
  };
}

function readBrowserUrl(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function browserHistoryAdapter(): HistoryAdapter {
  return {
    state: () => window.history.state as unknown,
    location: () => readBrowserUrl(),
    pushState: (state: HistoryRecordState, url: string) => window.history.pushState(state, '', url),
    replaceState: (state: HistoryRecordState, url: string) => window.history.replaceState(state, '', url),
    go: (delta: number) => window.history.go(delta),
    subscribe: (listener: () => void) => {
      const handler = () => listener();
      window.addEventListener('popstate', handler);
      return () => window.removeEventListener('popstate', handler);
    },
  };
}

function browserTimers(): TimerAdapter {
  return {
    setTimeout: (callback: () => void, delayMs: number) => window.setTimeout(callback, delayMs),
    clearTimeout: (handle: unknown) => window.clearTimeout(handle as number),
  };
}

let keySequence = 0;
function createHistoryKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  keySequence += 1;
  return `history-${Date.now().toString(36)}-${keySequence}`;
}

export type AppTransitionCause = 'initial' | HistoryTransition['cause'];

/** Browser history traversal, including guarded and fallback restorations. */
export function isHistoryTraversalCause(cause: AppTransitionCause): boolean {
  return cause === 'popstate' || cause === 'confirm' || cause === 'fallback';
}

export interface AppNavigateOptions {
  readonly onArrival?: () => void;
  readonly replace?: boolean;
  readonly guard?: boolean;
}

export interface AppReplaceOptions {
  readonly guard?: boolean;
  readonly newEpoch?: boolean;
}

export interface AppRouterContextValue {
  readonly url: string;
  readonly path: string;
  readonly search: string;
  readonly hash: string;
  readonly route: ScreenRoute;
  readonly query: ScreenQueryState;
  readonly resolution: AppUrlResolution;
  readonly resolvedQuery: NormalizedQuery;
  readonly message: RouteMessage | null;
  readonly messages: readonly RouteMessage[];
  readonly transitionCause: AppTransitionCause;
  readonly dirty: boolean;
  readonly pathLabels: AppRouterPathLabels;
  readonly pathModel: AppPathModel;
  readonly pendingLaunch: boolean;
  readonly returnTarget: string | null;
  readonly effects: readonly NavigationEffect[];
  readonly consumeEffect: (effect: NavigationEffect) => boolean;
  readonly navigate: (href: string, options?: AppNavigateOptions) => void;
  readonly replace: (href: string, options?: AppReplaceOptions) => void;
  readonly setDirty: (dirty: boolean | ((previous: boolean) => boolean)) => void;
  readonly setAvailability: (
    availability: AppRouterAvailability | ((previous: AppRouterAvailability) => AppRouterAvailability),
  ) => void;
  readonly setPathLabels: (
    labels: AppRouterPathLabels | ((previous: AppRouterPathLabels) => AppRouterPathLabels),
  ) => void;
  readonly applyLaunchStart: (
    start: string | null | undefined,
    startAvailability?: StartSectionAvailability,
  ) => boolean;
  readonly clearMessages: () => void;
  readonly captureReturnTarget: () => void;
  readonly completeAuthentication: () => void;
  readonly clearReturnTarget: () => void;
  readonly signOutToRoot: () => void;
  readonly clearTelegramHash: () => boolean;
  readonly clearInviteHash: (token?: string) => boolean;
}

const AppRouterContext = createContext<AppRouterContextValue | null>(null);

const initialProviderAvailability: AppRouterAvailability = { isAdmin: true };

export function AppRouterProvider({ children }: { children?: ReactNode }) {
  const initialResolutionRef = useRef<AppUrlResolution | null>(null);
  if (initialResolutionRef.current === null) {
    initialResolutionRef.current = resolveAppUrl(readBrowserUrl(), {
      availability: initialProviderAvailability,
      queryAvailability: initialProviderAvailability,
    });
  }
  const initialResolution = initialResolutionRef.current;

  const [resolution, setResolution] = useState<AppUrlResolution>(initialResolution);
  const resolutionRef = useRef(resolution);
  const [effects, setEffectsState] = useState<readonly NavigationEffect[]>([]);
  const effectsRef = useRef<readonly NavigationEffect[]>([]);
  const enqueueEffects = useCallback((incoming: readonly NavigationEffect[]) => {
    if (incoming.length === 0) return;
    const current = effectsRef.current;
    let next = current;
    for (const effect of incoming) {
      if (!next.includes(effect)) next = [...next, effect];
    }
    if (next !== current) {
      effectsRef.current = next;
      setEffectsState(next);
    }
  }, []);
  const consumeEffect = useCallback((effect: NavigationEffect) => {
    const current = effectsRef.current;
    if (!current.includes(effect)) return false;
    const next = current.filter((item) => item !== effect);
    effectsRef.current = next;
    setEffectsState(next);
    return true;
  }, []);
  const [availability, setAvailabilityState] = useState<AppRouterAvailability>(initialProviderAvailability);
  const availabilityRef = useRef(availability);
  const [pathLabels, setPathLabelsState] = useState<AppRouterPathLabels>({});
  const pathLabelsRef = useRef(pathLabels);
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const confirmationRef = useRef<ConfirmationRequest | null>(null);
  const confirmationFocusRef = useRef<HTMLElement | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const [messages, setMessages] = useState<readonly RouteMessage[]>(initialResolution.messages);
  const [transitionCause, setTransitionCause] = useState<AppTransitionCause>('initial');
  const [pendingLaunch, setPendingLaunchState] = useState(initialResolution.pendingLaunch);
  const pendingLaunchRef = useRef(initialResolution.pendingLaunch);
  const [returnTarget, setReturnTargetState] = useState<string | null>(null);
  const returnTargetRef = useRef<string | null>(null);
  const authPendingRef = useRef(true);
  const authRequiredRef = useRef(false);
  const engineRef = useRef<HistoryEngine | null>(null);
  const startedRef = useRef(false);
  const normalizingRef = useRef(false);

  const resolveOptions = useCallback(
    (
      extra: {
        readonly start?: string | null;
        readonly startAvailability?: StartSectionAvailability;
        readonly applyStart?: boolean;
      } = {},
    ): ResolveAppUrlOptions => {
      const currentAvailability = availabilityRef.current;
      return {
        availability: currentAvailability,
        queryAvailability: currentAvailability,
        ...(returnTargetRef.current !== null ? { hasReturnTarget: true } : {}),
        ...(extra.applyStart === true ? { applyStart: true } : {}),
        ...(extra.start !== undefined ? { start: extra.start } : {}),
        ...(extra.startAvailability !== undefined ? { startAvailability: extra.startAvailability } : {}),
      };
    },
    [],
  );

  const updatePendingLaunch = useCallback((value: boolean) => {
    pendingLaunchRef.current = value;
    setPendingLaunchState(value);
  }, []);

  const withNormalizing = useCallback((action: () => void) => {
    const previous = normalizingRef.current;
    normalizingRef.current = true;
    try {
      action();
    } finally {
      normalizingRef.current = previous;
    }
  }, []);

  const arrival = useRef<{ url: string; run: () => void } | null>(null);
  const handleTransition = useCallback(
    (transition: HistoryTransition) => {
      const next = resolveAppUrl(transition.url, resolveOptions());
      enqueueEffects(next.effects);
      const pending = arrival.current;
      arrival.current = null;
      if (pending?.url === next.url && !next.messages.length) pending.run();
      const previous = resolutionRef.current;
      resolutionRef.current = next;
      setResolution(next);
      setTransitionCause(transition.cause);
      scheduleTransitionMessages(setMessages, next.messages, normalizingRef);
      if (next.pendingLaunch) {
        updatePendingLaunch(true);
      } else if (transition.cause === 'push' || transition.cause === 'popstate') {
        updatePendingLaunch(false);
      } else if (
        transition.cause === 'replace' &&
        !next.query.state.launch &&
        previous.query.state.launch &&
        !authPendingRef.current
      ) {
        updatePendingLaunch(false);
      }
      const replacement = authHeldUrlReplacement(transition.url, next.url, authPendingRef.current);
      if (replacement) {
        const engine = engineRef.current;
        if (engine) {
          withNormalizing(() => engine.replace(replacement, { guard: false }));
        }
      }
    },
    [enqueueEffects, resolveOptions, updatePendingLaunch, withNormalizing],
  );

  useEffect(() => {
    if (typeof window === 'undefined' || startedRef.current) return undefined;
    const initial = initialResolutionRef.current;
    if (!initial) return undefined;
    const currentUrl = readBrowserUrl();
    const replacement = authHeldUrlReplacement(currentUrl, initial.url, authPendingRef.current);
    if (replacement) {
      window.history.replaceState(window.history.state, '', replacement);
    }
    const engine = createHistoryEngine({
      history: browserHistoryAdapter(),
      timers: browserTimers(),
      createKey: createHistoryKey,
      isDirty: () => dirtyRef.current,
      requestConfirmation: (request) => {
        if (confirmationRef.current !== null) return;
        const active = document.activeElement;
        confirmationFocusRef.current =
          active instanceof HTMLElement && active !== document.body ? active : lastFocusRef.current;
        confirmationRef.current = request;
        setConfirmation(request);
      },
      onTransition: handleTransition,
    });
    engineRef.current = engine;
    engine.start();
    startedRef.current = true;
    resolutionRef.current = initial;
    setResolution(initial);
    setMessages(initial.messages);
    enqueueEffects(initial.effects);
    updatePendingLaunch(initial.pendingLaunch);
    return () => {
      startedRef.current = false;
      if (engineRef.current === engine) engineRef.current = null;
      confirmationRef.current = null;
      setConfirmation(null);
      engine.dispose();
    };
  }, [enqueueEffects, handleTransition, updatePendingLaunch]);

  const syncCurrent = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || !startedRef.current) return;
    const currentUrl = readBrowserUrl();
    const next = resolveAppUrl(currentUrl, resolveOptions());
    enqueueEffects(next.effects);
    resolutionRef.current = next;
    setResolution(next);
    if (next.messages.length > 0) setMessages(next.messages);
    if (next.pendingLaunch) updatePendingLaunch(true);
    const replacement = authHeldUrlReplacement(currentUrl, next.url, authPendingRef.current);
    if (replacement) {
      withNormalizing(() => engine.replace(replacement, { guard: false }));
    }
  }, [enqueueEffects, resolveOptions, updatePendingLaunch, withNormalizing]);

  useEffect(() => {
    availabilityRef.current = availability;
    syncCurrent();
  }, [availability, syncCurrent]);

  useEffect(() => {
    pathLabelsRef.current = pathLabels;
  }, [pathLabels]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onHashChange = () => {
      const engine = engineRef.current;
      if (!engine || !startedRef.current) return;
      const currentUrl = readBrowserUrl();
      const next = resolveAppUrl(currentUrl, resolveOptions());
      enqueueEffects(next.effects);
      resolutionRef.current = next;
      setResolution(next);
      if (next.messages.length > 0) setMessages(next.messages);
      if (next.pendingLaunch) updatePendingLaunch(true);
      const replacement = authHeldUrlReplacement(currentUrl, next.url, authPendingRef.current);
      if (replacement && (!engine.isManaged(window.history.state, currentUrl) || replacement !== currentUrl)) {
        withNormalizing(() => engine.replace(replacement, { guard: false }));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [enqueueEffects, resolveOptions, updatePendingLaunch, withNormalizing]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const track = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest('dialog')) return;
      lastFocusRef.current = target;
    };
    document.addEventListener('focusin', track);
    return () => document.removeEventListener('focusin', track);
  }, []);

  useLayoutEffect(() => {
    if (typeof window === 'undefined' || !needsBeforeUnload(dirty)) return undefined;
    const handler = (event: BeforeUnloadEvent) => {
      handleBeforeUnload(event, dirtyRef.current);
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const setDirty = useCallback((value: boolean | ((previous: boolean) => boolean)) => {
    const next = typeof value === 'function' ? value(dirtyRef.current) : value;
    dirtyRef.current = next;
    setDirtyState(next);
  }, []);

  const setAvailability = useCallback(
    (value: AppRouterAvailability | ((previous: AppRouterAvailability) => AppRouterAvailability)) => {
      setAvailabilityState((previous) => {
        const next = typeof value === 'function' ? value(previous) : { ...previous, ...value };
        availabilityRef.current = next;
        return next;
      });
    },
    [],
  );

  const setPathLabels = useCallback(
    (value: AppRouterPathLabels | ((previous: AppRouterPathLabels) => AppRouterPathLabels)) => {
      setPathLabelsState((previous) => {
        const next = typeof value === 'function' ? value(previous) : { ...previous, ...value };
        pathLabelsRef.current = next;
        return next;
      });
    },
    [],
  );

  const navigate = useCallback(
    (href: string, options: AppNavigateOptions = {}) => {
      const engine = engineRef.current;
      if (!engine) return;
      const target = normalizeReturnTarget(href);
      if (!target) return;
      const next = resolveAppUrl(target.url, resolveOptions());
      enqueueEffects(next.effects);
      if (next.url === resolutionRef.current.url || next.url === readBrowserUrl()) return;
      if (next.messages.length > 0) setMessages(next.messages);
      arrival.current =
        options.onArrival && !next.messages.length ? { url: next.url, run: options.onArrival } : null;
      if (options.replace === true) {
        engine.replace(next.url, { guard: options.guard !== false });
      } else {
        engine.push(next.url);
      }
      if (next.messages.length > 0) setMessages(next.messages);
    },
    [enqueueEffects, resolveOptions],
  );

  const replace = useCallback(
    (href: string, options: AppReplaceOptions = {}) => {
      const engine = engineRef.current;
      if (!engine) return;
      const target = normalizeReturnTarget(href);
      if (!target) return;
      const next = resolveAppUrl(target.url, resolveOptions());
      enqueueEffects(next.effects);
      const guard = options.guard !== false;
      const newEpoch = options.newEpoch === true;
      if (!newEpoch && next.url === readBrowserUrl()) return;
      if (next.messages.length > 0) setMessages(next.messages);
      engine.replace(next.url, {
        ...(guard ? {} : { guard: false }),
        ...(newEpoch ? { newEpoch: true } : {}),
      });
      if (next.messages.length > 0) setMessages(next.messages);
    },
    [enqueueEffects, resolveOptions],
  );

  const clearMessages = useCallback(() => setMessages([]), []);

  const clearReturnTarget = useCallback(() => {
    returnTargetRef.current = null;
    setReturnTargetState(null);
  }, []);

  const captureReturnTarget = useCallback(() => {
    authPendingRef.current = true;
    authRequiredRef.current = true;
    const classification = classifyAuthReturnTarget(readBrowserUrl());
    if (classification.launch) updatePendingLaunch(true);
    returnTargetRef.current = classification.returnTarget;
    setReturnTargetState(classification.returnTarget);
  }, [updatePendingLaunch]);

  const completeAuthentication = useCallback(() => {
    const engine = engineRef.current;
    const wasAuthPending = authPendingRef.current;
    const authRequired = authRequiredRef.current;
    authPendingRef.current = false;
    authRequiredRef.current = false;
    const stored = returnTargetRef.current;
    const target = stored ? normalizeReturnTarget(stored) : null;
    if (target) {
      clearReturnTarget();
      updatePendingLaunch(false);
      const currentUrl = readBrowserUrl();
      const next = resolveAppUrl(target.url, resolveOptions());
      enqueueEffects(next.effects);
      setMessages(next.messages);
      if (!engine) return;
      if (next.url !== currentUrl) {
        withNormalizing(() => engine.replace(next.url, { guard: false }));
      }
      return;
    }
    if (!wasAuthPending) return;
    const currentUrl = readBrowserUrl();
    const current = resolveAppUrl(currentUrl, resolveOptions());
    enqueueEffects(current.effects);
    if (current.url !== currentUrl && engine) {
      setMessages(current.messages);
      withNormalizing(() => engine.replace(current.url, { guard: false }));
    }
    const rootEntry =
      current.route.key === 'home' && current.path === '/' && current.search === '' && !hasInviteHash(current.hash);
    if (shouldEnableLaunchAfterAuthentication({ authRequired, pendingLaunch: current.pendingLaunch, rootEntry })) {
      updatePendingLaunch(true);
    }
  }, [clearReturnTarget, enqueueEffects, resolveOptions, updatePendingLaunch, withNormalizing]);

  const applyLaunchStart = useCallback(
    (start: string | null | undefined, startAvailability?: StartSectionAvailability): boolean => {
      const engine = engineRef.current;
      if (!engine || !pendingLaunchRef.current) return false;
      const currentUrl = readBrowserUrl();
      const current = resolveAppUrl(currentUrl, resolveOptions());
      const launchInUrl = current.query.state.launch;
      let targetUrl: string;
      if (launchInUrl) {
        const applied = resolveAppUrl(currentUrl, {
          ...resolveOptions(),
          applyStart: true,
          start: start ?? null,
          ...(startAvailability !== undefined ? { startAvailability } : {}),
        });
        targetUrl = applied.url;
      } else if (current.route.key === 'home' && current.search === '' && !hasInviteHash(current.hash)) {
        const path = startSectionPath(start, startAvailability ?? {});
        targetUrl = resolveAppUrl(path, resolveOptions()).url;
      } else {
        updatePendingLaunch(false);
        return false;
      }
      updatePendingLaunch(false);
      if (targetUrl !== currentUrl) {
        engine.replace(targetUrl, { guard: false });
      }
      return true;
    },
    [resolveOptions, updatePendingLaunch],
  );

  const signOutToRoot = useCallback(() => {
    authPendingRef.current = false;
    authRequiredRef.current = false;
    clearReturnTarget();
    effectsRef.current = [];
    setEffectsState([]);
    updatePendingLaunch(false);
    const engine = engineRef.current;
    if (confirmationRef.current !== null) {
      confirmationRef.current = null;
      setConfirmation(null);
      arrival.current = null;
      engine?.cancel();
    }
    setMessages([]);
    dirtyRef.current = false;
    setDirtyState(false);
    if (!engine) return;
    const currentUrl = readBrowserUrl();
    if (currentUrl !== '/') {
      engine.replace('/', { guard: false });
    } else {
      const next = resolveAppUrl('/', resolveOptions());
      resolutionRef.current = next;
      setResolution(next);
      if (!engine.isManaged(window.history.state, '/')) {
        engine.replace('/', { guard: false });
      }
    }
  }, [clearReturnTarget, resolveOptions, updatePendingLaunch]);

  const updateHash = useCallback(
    (transform: (hash: string) => string): boolean => {
      const currentUrl = readBrowserUrl();
      const parts = splitScreenUrl(currentUrl);
      const nextHash = transform(parts.hash);
      if (nextHash === parts.hash) return false;

      const stored = returnTargetRef.current;
      if (stored) {
        const storedParts = splitScreenUrl(stored);
        const nextStored = normalizeReturnTarget(
          `${storedParts.pathname}${storedParts.search}${transform(storedParts.hash)}`,
        );
        const classified = nextStored
          ? classifyAuthReturnTarget(nextStored.url)
          : { returnTarget: null, launch: false };
        returnTargetRef.current = classified.returnTarget;
        setReturnTargetState(classified.returnTarget);
      }

      const nextUrl = `${parts.pathname}${parts.search}${nextHash}`;
      const engine = engineRef.current;
      if (!engine) {
        if (typeof window !== 'undefined') {
          window.history.replaceState(window.history.state, '', nextUrl);
        }
        return true;
      }
      withNormalizing(() => engine.replace(nextUrl, { guard: false }));
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('hashchange'));
      return true;
    },
    [withNormalizing],
  );

  const clearTelegramHash = useCallback(() => updateHash(stripTelegramHash), [updateHash]);
  const clearInviteHash = useCallback(
    (token?: string) => updateHash((hash) => removeInviteFromHash(hash, token)),
    [updateHash],
  );

  const confirm = useCallback(() => {
    const engine = engineRef.current;
    confirmationRef.current = null;
    setConfirmation(null);
    engine?.confirm();
  }, []);

  const cancel = useCallback(() => {
    const engine = engineRef.current;
    confirmationRef.current = null;
    setConfirmation(null);
    arrival.current = null;
    engine?.cancel();
  }, []);

  const pathModel = useMemo(() => buildScreenPathModel(resolution, pathLabels), [resolution, pathLabels]);

  const value = useMemo<AppRouterContextValue>(
    () => ({
      url: resolution.url,
      path: resolution.path,
      search: resolution.search,
      hash: resolution.hash,
      route: resolution.route,
      query: resolution.query.state,
      resolution,
      resolvedQuery: resolution.query,
      message: resolution.message,
      messages,
      transitionCause,
      dirty,
      pathLabels,
      pathModel,
      pendingLaunch,
      returnTarget,
      effects,
      consumeEffect,
      navigate,
      replace,
      setDirty,
      setAvailability,
      setPathLabels,
      applyLaunchStart,
      clearMessages,
      captureReturnTarget,
      completeAuthentication,
      clearReturnTarget,
      signOutToRoot,
      clearTelegramHash,
      clearInviteHash,
    }),
    [
      resolution,
      messages,
      transitionCause,
      dirty,
      pathLabels,
      pathModel,
      pendingLaunch,
      returnTarget,
      effects,
      consumeEffect,
      navigate,
      replace,
      setDirty,
      setAvailability,
      setPathLabels,
      applyLaunchStart,
      clearMessages,
      captureReturnTarget,
      completeAuthentication,
      clearReturnTarget,
      signOutToRoot,
      clearTelegramHash,
      clearInviteHash,
    ],
  );

  return (
    <AppRouterContext value={value}>
      {children}
      {confirmation !== null && (
        <Dialog
          close={cancel}
          title={accountsRu.settingsPage.unsavedTitle}
          description={accountsRu.settingsPage.confirmLoss}
          initialFocus=".settings-dialog-actions .secondary"
          returnFocus={confirmationFocusRef.current}
        >
          <div className="settings-dialog-actions">
            <button type="button" className="secondary" autoFocus onClick={cancel}>
              {accountsRu.settingsPage.stay}
            </button>
            <button type="button" onClick={confirm}>
              {accountsRu.settingsPage.leave}
            </button>
          </div>
        </Dialog>
      )}
    </AppRouterContext>
  );
}

export function useAppRouter(): AppRouterContextValue {
  const value = useContext(AppRouterContext);
  if (!value) throw new Error('useAppRouter must be used inside AppRouterProvider');
  return value;
}
