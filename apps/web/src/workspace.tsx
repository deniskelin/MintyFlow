import { startSystemNotifications } from './system-notifications';
import type { FinancialTarget } from './notification-feed';
import type { Memory as InboxMemory } from './notification-center';
import { lazySection } from './lazy-section';
import type { PortfolioFocus } from './portfolio-details';
import { IconPicker, useAppearance } from './icon-picker';
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
const CapabilitiesScreen = lazySection(async () => (await import('./capabilities-screen')).CapabilitiesScreen);
const NewAccountScreen = lazySection(async () => (await import('./new-account-screen')).NewAccountScreen);
const NewPortfolioScreen = lazySection(async () => (await import('./new-portfolio-screen')).NewPortfolioScreen);
const PortfolioSettingsScreen = lazySection(
  async () => (await import('./portfolio-settings-screen')).PortfolioSettingsScreen,
);
import { Introduction, ContextHint, InvitedWelcome, Tour } from './onboarding';
import type { TourStepId } from './onboarding/tour-steps';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog, isAppearancePickerTarget, isFormDirty, kopecks, requestDialogClose, rubles } from './finance';
import { explicitSelectionIds, workspaceScope } from './workspace-scope';
import { MoneyInput } from './money-input';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import type { Bank, Category, Hint, Portfolio, WorkspaceData } from '@mintyflow/contracts';
import { formValues } from './api';
import { Accept } from './sharing';
import { accountSectionAvailable, accountSettingsAvailable, type AccountRoute } from './account-sections';
import { today } from './account-shared';
import { Overview, Bin } from './overview';
import { Journal, PortfolioNavigation } from './journal';
import { useHome, type Jump } from './dashboard';
import { HomeContext } from './home-context';
import { WorkspaceSidebar } from './workspace-sidebar';
import { ConfirmProvider } from './confirm';
import { NavigationContext, type Destination, type SidebarPages } from './navigation-context';
import { useWorkingPeriod } from './working-period';
import { AccountsRoot, type AccountsRootFocus, type AccountsRootPortfolio } from './accounts-root';
import type { SettingsRootFocus } from './settings-root';
import { PwaUpdateProvider } from './pwa-update-context';
import { isHistoryTraversalCause, useAppRouter, type AppRouterAvailability } from './routing/app-router';
import { pathWithHash } from './routing/screen-url';
import { initialDocumentFocusSuppressed } from './workspace-focus';
import type { ReportKey, ScreenRoute } from './routing/screen-route';
import { settingsSectionAvailable } from './settings-availability';

const Bell = lazySection(async () => (await import('./notification-bell')).Bell, null);
const Inbox = lazySection(async () => (await import('./notification-center')).Inbox);
const Details = lazySection(async () => (await import('./portfolio-details')).Details);
const AccountPage = lazySection(async () => (await import('./account-page')).AccountPage);
const AdminPanel = lazySection(async () => (await import('./admin')).AdminPanel);
const SettingsPanel = lazySection(async () => (await import('./settings')).Settings);
const SettingsRoot = lazySection(async () => (await import('./settings-root')).SettingsRoot);

export type { Category, Portfolio };
export type Data = WorkspaceData;

export type Editor =
  | { type: 'portfolio'; item?: Portfolio }
  | { type: 'category'; parent: Portfolio; item?: Category }
  | { type: 'bank'; parent: Portfolio; item?: Bank };

function Edit({ editor, close, saved }: { editor: Editor; close: () => void; saved: (id?: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldsDirty, setFieldsDirty] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const appearance = useAppearance(
    editor.type === 'bank' ? undefined : editor.item,
    editor.type === 'portfolio',
    editor.type === 'bank' ? 'category' : editor.type,
  );
  const dirty = isFormDirty(fieldsDirty, appearance.changed);
  const title =
    editor.type === 'portfolio'
      ? editor.item
        ? accountsRu.settings
        : accountsRu.newPortfolio
      : editor.type === 'bank'
        ? editor.item
          ? accountsRu.editBank
          : accountsRu.addBank
        : editor.item
          ? accountsRu.editCategory
          : accountsRu.addCategory;
  async function save(form: HTMLFormElement, archive = false) {
    const fields = formValues(new FormData(form));
    setBusy(true);
    try {
      if (editor.type === 'bank') {
        const input = { name: fields.name };
        if (editor.item) await portfolioClient.updateBank(editor.parent.id, editor.item.id, input);
        else await portfolioClient.createBank(editor.parent.id, input);
        saved();
      } else if (editor.type === 'category') {
        const item = editor.item;
        await portfolioClient.saveCategory(editor.parent.id, item?.id, {
          ...fields,
          ...appearance.fields,
          archived: archive ? !item?.archived : item?.archived,
        });
        appearance.remember();
        saved();
      } else {
        const body = { ...fields, ...appearance.fields, minimum: kopecks(String(fields.minimum)) };
        if (editor.item) {
          await portfolioClient.updatePortfolio(editor.item.id, body);
          appearance.remember();
          saved(editor.item.id);
        } else {
          const result = await portfolioClient.createPortfolio(body);
          appearance.remember();
          saved(result.id);
        }
      }
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  async function removeBank() {
    if (editor.type !== 'bank' || !editor.item) return;
    setBusy(true);
    try {
      await portfolioClient.removeBank(editor.parent.id, editor.item.id);
      setConfirmDelete(false);
      close();
      saved();
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setConfirmDelete(false);
      setBusy(false);
    }
  }
  useEffect(() => {
    if (leaving) close();
  }, [leaving, close]);

  function requestClose() {
    if (busy) return;
    requestDialogClose(dirty, () => setConfirmLeave(true), close);
  }

  return (
    <>
      <Dialog close={close} onRequestClose={requestClose}>
        <form
          onChange={(event) => {
            if (isAppearancePickerTarget(event.target)) return;
            setFieldsDirty(true);
          }}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void save(event.currentTarget);
          }}
        >
          <h2>{title}</h2>
          <label>
            {editor.type === 'portfolio'
              ? accountsRu.portfolioName
              : editor.type === 'bank'
                ? accountsRu.bankName
                : accountsRu.categoryName}
            <input
              autoFocus
              required
              maxLength={80}
              name="name"
              defaultValue={editor.item?.name}
              placeholder={
                editor.type === 'portfolio'
                  ? ru.family
                  : editor.type === 'bank'
                    ? accountsRu.bankNameHint
                    : undefined
              }
            />
          </label>
          {editor.type === 'portfolio' && (
            <>
              <label>
                {ru.minimum}
                <MoneyInput name="minimum" required defaultValue={rubles(editor.item?.minimum ?? '0', false)} />
              </label>
              <small>{accountsRu.minimumHint}</small>
              <IconPicker value={appearance} label={accountsRu.portfolioIcon} />
            </>
          )}
          {editor.type === 'category' && <IconPicker value={appearance} label={accountsRu.categoryIcon} />}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button disabled={busy}>{ru.save}</button>
          {editor.type === 'category' && editor.item && (
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={(e) => save(e.currentTarget.form!, true)}
            >
              {editor.item.archived ? ru.restore : accountsRu.archive}
            </button>
          )}
          {editor.type === 'bank' && editor.item && (
            <button type="button" className="plain" disabled={busy} onClick={() => setConfirmDelete(true)}>
              {accountsRu.removeBank}
            </button>
          )}
        </form>
      </Dialog>
      {confirmDelete && editor.type === 'bank' && editor.item && (
        <Dialog
          close={() => setConfirmDelete(false)}
          title={accountsRu.removeBank}
          description={accountsRu.removeBankHint}
          initialFocus=".settings-dialog-actions .secondary"
        >
          <div className="settings-dialog-actions">
            <button type="button" className="secondary" autoFocus onClick={() => setConfirmDelete(false)}>
              {ru.cancel}
            </button>
            <button type="button" disabled={busy} onClick={() => void removeBank()}>
              {accountsRu.removeBank}
            </button>
          </div>
        </Dialog>
      )}
      {confirmLeave && (
        <Dialog
          close={() => setConfirmLeave(false)}
          title={accountsRu.settingsPage.unsavedTitle}
          description={accountsRu.settingsPage.confirmLoss}
          initialFocus=".settings-dialog-actions .secondary"
        >
          <div className="settings-dialog-actions">
            <button type="button" className="secondary" autoFocus onClick={() => setConfirmLeave(false)}>
              {accountsRu.settingsPage.stay}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmLeave(false);
                setLeaving(true);
              }}
            >
              {accountsRu.settingsPage.leave}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function compareEntryRows(left: Data['rows'][number], right: Data['rows'][number]): number {
  const byDate = left.at.localeCompare(right.at);
  if (byDate) return byDate;
  const leftPosition = BigInt(left.position);
  const rightPosition = BigInt(right.position);
  if (leftPosition !== rightPosition) return leftPosition < rightPosition ? -1 : 1;
  const byKind = left.kind.localeCompare(right.kind);
  if (byKind) return byKind;
  return left.id.localeCompare(right.id) || left.date.localeCompare(right.date);
}

function withWorkspaceSelection(data: Data, explicitIds: readonly string[]): Data {
  const active = data.portfolios.filter((portfolio) => !portfolio.archived);
  const byId = new Map(active.map((portfolio) => [portfolio.id, portfolio]));
  const ids = [...new Set(explicitIds.map((id) => id.toLowerCase()))].filter((id) => byId.has(id)).sort();
  const selected = ids.length ? ids.map((id) => byId.get(id)!) : active;
  const summary = selected.reduce(
    (total, portfolio) => ({
      free: (BigInt(total.free) + BigInt(portfolio.totals.free)).toString(),
      net: (BigInt(total.net) + BigInt(portfolio.totals.net)).toString(),
      savings: (BigInt(total.savings) + BigInt(portfolio.totals.savings)).toString(),
      borrowed: (BigInt(total.borrowed) + BigInt(portfolio.totals.borrowed)).toString(),
    }),
    { free: '0', net: '0', savings: '0', borrowed: '0' },
  );
  const rows = selected.flatMap((portfolio) => portfolio.rows).sort(compareEntryRows);
  return {
    ...data,
    selection: selected.map((portfolio) => portfolio.id),
    allSelected: ids.length === 0,
    summary,
    rows,
  };
}

export type WorkspaceSettingsSession = {
  user: { id: string; email: string | null; isAdmin: boolean; timezone: string };
  trust: boolean;
  busy: boolean;
  error: string;
  refresh: () => Promise<void>;
  lock: () => Promise<void>;
  logout: () => void;
  forgetCurrent: () => Promise<void>;
  onIntro: () => void;
  onTour: () => void;
  onDeleted: () => Promise<void> | void;
};

type WorkspaceProps = {
  introRequested?: boolean;
  consumeIntro?: () => void;
  tourRequested?: boolean;
  consumeTour?: () => void;
  settingsSession?: WorkspaceSettingsSession | undefined;
  onLogout?: (() => void) | undefined;
  invite: string;
  viewerId: string;
  timezone?: string | undefined;
  offline?: boolean;
  demo?: boolean | undefined;
};
export function Workspace(props: WorkspaceProps) {
  useEffect(() => {
    if (props.demo) return;
    return startSystemNotifications(props.viewerId);
  }, [props.viewerId, props.demo]);
  const home = useHome(props.viewerId, props.offline);
  if (!home.ready) return null;
  return (
    <ConfirmProvider>
      <PwaUpdateProvider>
        <HomeContext value={home}>
          <WorkspaceContent {...props} home={home} />
        </HomeContext>
      </PwaUpdateProvider>
    </ConfirmProvider>
  );
}

function WorkspaceContent({
  introRequested,
  consumeIntro,
  tourRequested,
  consumeTour,
  offline,
  invite,
  viewerId,
  timezone,
  home,
  settingsSession,
  onLogout,
  demo,
}: WorkspaceProps & { home: ReturnType<typeof useHome> }) {
  const router = useAppRouter();
  const route = router.route;
  const query = router.query;
  const adminRoute = !demo && (route.key === 'admin' || route.key === 'adminSection');
  const settingsRoute = route.key === 'settings' || route.key === 'settingsSection';
  const explicitSelection: readonly string[] =
    route.key === 'home'
      ? query.scope
      : route.key === 'operations' || route.key === 'calendar' || route.key === 'reports' || route.key === 'report'
        ? query.portfolio
        : [];
  const [data, setData] = useState<Data>();
  const [localHints, setLocalHints] = useState(() => new Set<Hint>());
  const [error, setError] = useState('');
  const [tourOpen, setTourOpen] = useState(false);
  const [hintTopic, setHintTopic] = useState<Exclude<Hint, 'disabled'> | undefined>();
  const [offlineNotice, setOfflineNotice] = useState('');
  const working = useWorkingPeriod(viewerId);
  const [date, changeDate] = useState(today);
  const [loadedDate, setLoadedDate] = useState(date);
  const [editor, edit] = useState<Editor>();
  const revision = useRef(0);
  const dataSignature = useRef('');
  const [journalKey, resetJournal] = useState(0);
  const [financialTarget, setFinancialTarget] = useState<FinancialTarget>();
  const [pending, requestDestination] = useState<Destination>();
  const [jump, setJump] = useState<Jump>();
  const [welcomeId, showWelcome] = useState<string>();
  const pendingPortfolio = useRef<string | null>(null);
  const pendingAccount = useRef<{ portfolioId: string; accountId: string } | null>(null);
  const [portfolioFocus, setPortfolioFocus] = useState<PortfolioFocus>();
  const previousRoute = useRef<{ path: string; route: ScreenRoute } | null>(null);
  const focusSequence = useRef(0);
  const [entryFocus, setEntryFocus] = useState<{
    key: number;
    accounts: AccountsRootFocus;
    settings: SettingsRootFocus;
  }>({
    key: 0,
    accounts: { target: 'heading' },
    settings: { target: 'heading' },
  });
  const launchApplied = useRef(false);
  const welcomeHandled = useRef<string | undefined>(undefined);
  const wasSettingsRoute = useRef(settingsRoute);
  const activeIds = data
    ? data.portfolios.filter((portfolio) => !portfolio.archived).map((portfolio) => portfolio.id)
    : [];
  const explicitSelectionKey = explicitSelection.join(',');
  const viewData = useMemo(
    () =>
      data ? withWorkspaceSelection(data, explicitSelectionKey ? explicitSelectionKey.split(',') : []) : undefined,
    [data, explicitSelectionKey],
  );

  async function reload(id?: string): Promise<boolean> {
    const next = ++revision.current;
    setError('');
    try {
      const result = await portfolioClient.workspace(date, today());
      if (next !== revision.current) return false;
      const serialized = JSON.stringify(result);
      if (serialized !== dataSignature.current) {
        dataSignature.current = serialized;
        setData(result);
      }
      setLoadedDate(date);
      edit((previous) => {
        const itemId = previous?.type === 'category' ? previous.parent.id : previous?.item?.id;
        return itemId && !result.portfolios.some((p) => p.id === itemId && p.role !== 'VIEWER' && !p.archived)
          ? undefined
          : previous;
      });
      void id;
      return true;
    } catch (error) {
      if (error instanceof PortfolioClientError && error.kind === 'session-expired') return false;
      if (next === revision.current) setError(ru.connectionError);
      return false;
    }
  }
  useEffect(() => {
    void reload();
    const refresh = () => {
      if (!document.hidden) void reload();
    };
    const timer = setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('mintyflow-sync', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('mintyflow-sync', refresh);
    };
  }, [date]);
  useEffect(() => {
    const was = wasSettingsRoute.current;
    wasSettingsRoute.current = settingsRoute;
    if (was && !settingsRoute) {
      setLocalHints(new Set());
      void reload();
    }
  }, [settingsRoute]);
  const routeSettingsSection = route.key === 'settingsSection' ? route.section : null;
  useEffect(() => {
    if (!offline) return;
    const offlineRoot = route.key === 'settings';
    const offlineSection = route.key === 'settingsSection' && route.section === 'data';
    if ((settingsRoute || adminRoute) && !offlineRoot && !offlineSection) {
      setOfflineNotice(ru.offlineUnavailable);
      router.replace(pathWithHash('/settings', router.hash), { guard: false });
    }
  }, [offline, route.key, routeSettingsSection, router.replace, router.hash]);
  useEffect(() => {
    if (offline && router.messages.length > 0) setOfflineNotice(ru.offlineUnavailable);
  }, [offline, router.messages]);
  const activeTimezone = useRef(timezone);
  useEffect(() => {
    if (!timezone || activeTimezone.current === timezone) return;
    activeTimezone.current = timezone;
    changeDate(today());
  }, [timezone]);
  useEffect(() => {
    if (!data) return;
    const config: AppRouterAvailability = {
      activePortfolios: activeIds,
      isPortfolioActive: (id) => activeIds.includes(id.toLowerCase()),
      isPortfolioAvailable: (id) =>
        pendingPortfolio.current === id.toLowerCase() ||
        data.portfolios.some((portfolio) => portfolio.id === id.toLowerCase()),
      isAccountAvailable: (portfolioId, accountId) => {
        const pending = pendingAccount.current;
        if (
          pending &&
          pending.portfolioId === portfolioId.toLowerCase() &&
          pending.accountId === accountId.toLowerCase()
        )
          return true;
        const portfolio = data.portfolios.find((item) => item.id === portfolioId.toLowerCase());
        return portfolio?.accounts.some((account) => account.id === accountId.toLowerCase()) ?? false;
      },
      isAccountSettingsAvailable: (portfolioId, accountId) => {
        const portfolio = data.portfolios.find((item) => item.id === portfolioId.toLowerCase());
        const account = portfolio?.accounts.find((item) => item.id === accountId.toLowerCase());
        const pending = pendingAccount.current;
        if (
          pending &&
          pending.portfolioId === portfolioId.toLowerCase() &&
          pending.accountId === accountId.toLowerCase()
        )
          return true;
        return !!(portfolio && account && accountSettingsAvailable(account, portfolio));
      },
      isAccountSectionAvailable: (portfolioId, accountId, section) => {
        const portfolio = data.portfolios.find((item) => item.id === portfolioId.toLowerCase());
        const account = portfolio?.accounts.find((item) => item.id === accountId.toLowerCase());
        if (!portfolio || !account) return false;
        if (offline && section === 'statement') return false;
        return accountSectionAvailable(account, portfolio, section);
      },
      isSettingsSectionAvailable: (section) =>
        demo
          ? section === 'appearance' || section === 'help' || section === 'about'
          : settingsSectionAvailable(section, offline === true),
      isReportAvailable: () => true,
      isOperationAvailable: (operationId, portfolioIds) => {
        const id = operationId.toLowerCase();
        const allowed = new Set(portfolioIds.length ? portfolioIds : activeIds);
        return data.portfolios.some(
          (portfolio) =>
            allowed.has(portfolio.id) && portfolio.rows.some((row) => row.id === id && row.kind !== 'TRANSFER_IN'),
        );
      },
    };
    router.setAvailability(config);
    if (
      pendingPortfolio.current &&
      data.portfolios.some((portfolio) => portfolio.id === pendingPortfolio.current)
    ) {
      pendingPortfolio.current = null;
    }
    const pending = pendingAccount.current;
    if (
      pending &&
      data.portfolios
        .find((portfolio) => portfolio.id === pending.portfolioId)
        ?.accounts.some((account) => account.id === pending.accountId)
    ) {
      pendingAccount.current = null;
    }
  }, [data, offline, demo, router.setAvailability]);
  useEffect(() => {
    if (!data) {
      router.setPathLabels({});
      return;
    }
    router.setPathLabels({
      portfolios: Object.fromEntries(data.portfolios.map((portfolio) => [portfolio.id, portfolio.name])),
      accounts: Object.fromEntries(
        data.portfolios.flatMap((portfolio) => portfolio.accounts.map((account) => [account.id, account.name])),
      ),
    });
  }, [data, router.setPathLabels]);
  useEffect(() => {
    if (!router.pendingLaunch || launchApplied.current) return;
    launchApplied.current = true;
    router.applyLaunchStart(home.settings.start, {
      accounts: true,
      operations: true,
      calendar: true,
      reports: true,
    });
  }, [router.pendingLaunch, router.applyLaunchStart, home.settings.start]);
  const pendingWelcome = data?.welcomeId;
  useEffect(() => {
    if (invite || !pendingWelcome || offline || !data) return;
    if (welcomeHandled.current === pendingWelcome) return;
    welcomeHandled.current = pendingWelcome;
    showWelcome(pendingWelcome);
    if (route.key === 'home' && query.scope.length === 0 && query.operation === null && !query.launch) {
      router.replace(`/accounts/${pendingWelcome}`);
    }
  }, [
    invite,
    pendingWelcome,
    offline,
    data,
    route.key,
    query.scope.length,
    query.operation,
    query.launch,
    router.replace,
  ]);
  const portfolioForRoute =
    route.key === 'portfolio' ||
    route.key === 'portfolioSettings' ||
    route.key === 'newAccount' ||
    route.key === 'account' ||
    route.key === 'accountSettings' ||
    route.key === 'accountSection'
      ? data?.portfolios.find((portfolio) => portfolio.id === route.portfolioId)
      : undefined;
  useEffect(() => {
    if (!welcomeId) return;
    if (route.key !== 'home' && portfolioForRoute?.id !== welcomeId) showWelcome(undefined);
  }, [welcomeId, route.key, portfolioForRoute?.id]);
  useEffect(() => {
    if (!tourRequested || !data || settingsRoute) return;
    consumeTour?.();
    setTourOpen(true);
  }, [tourRequested, data, settingsRoute, consumeTour]);
  useEffect(() => {
    if (pending !== 'exchange') return;
    const element = document.querySelector<HTMLElement>('.journal-tools');
    if (element) {
      requestDestination(undefined);
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'start' });
    }
  }, [pending, router.path, data]);
  useLayoutEffect(() => {
    if (!data) return;
    const previous = previousRoute.current;
    const changed = !previous || previous.path !== router.path || previous.route.key !== router.route.key;
    if (!changed) return;
    previousRoute.current = { path: router.path, route: router.route };
    window.scrollTo(0, 0);
    const traversal = isHistoryTraversalCause(router.transitionCause);
    const current = router.route;
    // Первичная загрузка не перехватывает Tab у ссылки перехода к содержимому.
    // Исключение — список счетов портфеля: его матрица фокуса требует заголовок и при открытии.
    if (initialDocumentFocusSuppressed(current.key, router.transitionCause)) return;
    if (!previous && current.key !== 'portfolio') return;
    if (current.key !== 'portfolio') setPortfolioFocus(undefined);
    if (current.key === 'accounts') {
      let target: AccountsRootFocus = { target: 'heading' };
      if (traversal && previous) {
        const source = previous.route;
        if (
          source.key === 'portfolio' ||
          source.key === 'account' ||
          source.key === 'accountSettings' ||
          source.key === 'accountSection'
        ) {
          target = { target: 'portfolio', portfolioId: source.portfolioId };
        }
      }
      focusSequence.current += 1;
      setEntryFocus((state) => ({ ...state, key: focusSequence.current, accounts: target }));
      return;
    }
    if (current.key === 'settings') {
      const target: SettingsRootFocus =
        previous?.route.key === 'settingsSection'
          ? { target: 'section', key: previous.route.section }
          : { target: 'heading' };
      focusSequence.current += 1;
      setEntryFocus((state) => ({ ...state, key: focusSequence.current, settings: target }));
      return;
    }
    if (current.key === 'portfolio') {
      let accountId: string | undefined;
      if (traversal && previous) {
        const source = previous.route;
        if (
          (source.key === 'account' || source.key === 'accountSettings' || source.key === 'accountSection') &&
          source.portfolioId === current.portfolioId
        ) {
          accountId = source.accountId;
        }
      }
      setPortfolioFocus({ portfolioId: current.portfolioId, accountId });
      return;
    }
    if (
      current.key === 'account' ||
      current.key === 'accountSettings' ||
      current.key === 'accountSection' ||
      current.key === 'admin' ||
      current.key === 'adminSection' ||
      current.key === 'settingsSection' ||
      current.key === 'newPortfolio' ||
      current.key === 'newAccount'
    ) {
      return;
    }
    const heading = document.querySelector<HTMLElement>('#workspace-content h1');
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [data, router.path, router.route, router.transitionCause]);
  const titleLabel = router.pathModel.nodes.at(-1)?.label ?? 'MintyFlow';
  useEffect(() => {
    document.title = route.key === 'home' ? 'MintyFlow' : `${titleLabel} — MintyFlow`;
  }, [route.key, titleLabel]);

  function withHash(href: string): string {
    return pathWithHash(href, router.hash);
  }
  function followHref(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
    if (
      event.button !== 0 ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (event.currentTarget.target && event.currentTarget.target !== '_self')
    )
      return;
    event.preventDefault();
    router.navigate(withHash(href));
  }
  function selectionUrl(path: string, ids: readonly string[]): string {
    const allowed =
      path === '/' ||
      path === '/operations' ||
      path === '/calendar' ||
      path === '/reports' ||
      path.startsWith('/reports/');
    if (!allowed) return path;
    const unique = explicitSelectionIds(ids);
    if (!unique.length) return path;
    const parameter = path === '/' ? 'scope' : 'portfolio';
    const params = new URLSearchParams();
    for (const id of unique) params.append(parameter, id);
    return `${path}?${params.toString()}`;
  }
  function navigateSelection(path: string, ids: readonly string[] = explicitSelection) {
    router.navigate(withHash(selectionUrl(path, ids)));
  }
  function onSelectionChange(ids: readonly string[]) {
    navigateSelection(router.path, ids);
  }
  function navigateReportMode(mode: ReportKey) {
    navigateSelection(mode === 'summary' ? '/reports' : `/reports/${mode}`, explicitSelection);
  }
  const sidebarRoutes: SidebarPages = {
    overview: () => {
      setHintTopic(undefined);
      setJump(undefined);
      navigateSelection('/', explicitSelection);
    },
    operations: () => {
      setHintTopic(undefined);
      setJump(undefined);
      navigateSelection('/operations', explicitSelection);
    },
    forecast: () => {
      setHintTopic(undefined);
      setJump(undefined);
      navigateSelection('/calendar', explicitSelection);
    },
    accounts: () => {
      setHintTopic(undefined);
      setJump(undefined);
      router.navigate(withHash('/accounts'));
    },
    analytics: () => {
      setHintTopic(undefined);
      setJump(undefined);
      navigateSelection('/reports', explicitSelection);
    },
  };
  function selectPortfolio(id: string) {
    if (id === 'analytics') {
      navigateSelection('/reports', explicitSelection);
      return;
    }
    if (id === 'overview') {
      navigateSelection('/', explicitSelection);
      return;
    }
    if (data?.portfolios.some((portfolio) => portfolio.id === id)) {
      router.navigate(withHash(`/accounts/${id}`));
    }
  }
  function go(target: Jump) {
    setHintTopic(undefined);
    setJump(target);
    if (target.entry || target.expenses) {
      const portfolioId = target.entry?.portfolioId;
      const ids =
        portfolioId &&
        data?.portfolios.some((portfolio) => portfolio.id === portfolioId && !portfolio.archived) === true
          ? [portfolioId]
          : explicitSelection;
      navigateSelection('/operations', ids);
    } else {
      navigateSelection('/calendar', explicitSelection);
    }
  }
  function visit(target: Destination, id: string) {
    const topics: Partial<Record<Destination, Exclude<Hint, 'disabled'>>> = {
      loans: 'credits',
      newLoan: 'credits',
      credit: 'credits',
      series: 'recurring',
      envelopes: 'budgets',
      goals: 'savings',
      members: 'family',
      exchange: 'import',
    };
    setHintTopic(topics[target]);
    setJump(undefined);
    const routePortfolioId =
      route.key === 'portfolio' ||
      route.key === 'account' ||
      route.key === 'accountSettings' ||
      route.key === 'accountSection'
        ? route.portfolioId
        : '';
    const selectedPortfolioId = data && viewData ? workspaceScope(viewData).selected[0]?.id : undefined;
    const firstPortfolioId =
      data?.portfolios.find((portfolio) => !portfolio.archived)?.id ?? data?.portfolios[0]?.id;
    const portfolioId =
      id ||
      routePortfolioId ||
      (explicitSelection.length === 1 ? explicitSelection[0]! : '') ||
      selectedPortfolioId ||
      firstPortfolioId ||
      '';
    if (target === 'newAccount' || target === 'newLoan') {
      requestDestination(undefined);
      if (portfolioId)
        router.navigate(withHash(`/accounts/${portfolioId}/new${target === 'newLoan' ? '?base=LOAN' : ''}`));
      return;
    }
    if (target === 'settings') {
      requestDestination(undefined);
      router.navigate('/settings');
      return;
    }
    if (target === 'security' || target === 'telegram') {
      requestDestination(undefined);
      router.navigate(`/settings/${target}`);
      return;
    }
    if (target === 'plan' || target === 'credit' || target === 'capital') {
      requestDestination(undefined);
      navigateSelection(`/reports/${target}`, id ? [id] : explicitSelection);
      return;
    }
    if (target === 'calendar') {
      requestDestination('calendar');
      navigateSelection('/calendar', id ? [id] : explicitSelection);
      return;
    }
    if (target === 'series' || target === 'history' || target === 'exchange') {
      requestDestination(target);
      resetJournal((value) => value + 1);
      navigateSelection('/operations', portfolioId ? [portfolioId] : explicitSelection);
      return;
    }
    if (target === 'scenarios') {
      requestDestination('scenarios');
      navigateSelection('/calendar', portfolioId ? [portfolioId] : explicitSelection);
      return;
    }
    requestDestination(target);
    if (portfolioId) router.navigate(withHash(`/accounts/${portfolioId}`));
    else router.navigate(withHash('/accounts'));
  }
  function clearOperation() {
    router.replace(withHash(selectionUrl('/operations', router.query.portfolio)));
  }
  function startTour() {
    setTourOpen(true);
  }
  function navigateTour(stepId: TourStepId) {
    setHintTopic(undefined);
    setJump(undefined);
    if (stepId === 'overview') {
      navigateSelection('/', explicitSelection);
    } else if (stepId === 'calendar') {
      navigateSelection('/calendar', explicitSelection);
    } else if (stepId === 'accounts') {
      const portfolioId =
        route.key === 'portfolio'
          ? route.portfolioId
          : (data?.portfolios.find((portfolio) => !portfolio.archived)?.id ?? data?.portfolios[0]?.id);
      if (portfolioId) router.navigate(withHash(`/accounts/${portfolioId}`));
      else router.navigate(withHash('/accounts'));
    } else if (stepId === 'analytics') {
      navigateSelection('/reports', explicitSelection);
    }
  }
  async function finishTour(status: 'completed' | 'skipped') {
    setTourOpen(false);
    try {
      await portfolioClient.intro({ action: 'tour', status });
    } catch {
      /* Тур не должен блокировать приложение при ошибке сохранения. */
    }
    void reload();
  }
  async function openPortfolioAfterReload(id: string) {
    pendingPortfolio.current = id;
    const ok = await reload(id);
    if (!ok) {
      pendingPortfolio.current = null;
      return;
    }
    router.navigate(withHash(`/accounts/${id}`));
  }
  const add = (
    <a
      className="new-portfolio"
      href="/accounts/new"
      title={accountsRu.newPortfolio}
      aria-label={accountsRu.newPortfolio}
      onClick={(event) => followHref(event, '/accounts/new')}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
        <path d="M12 11v5M9.5 13.4h5" />
      </svg>
      <span>{accountsRu.newPortfolio}</span>
    </a>
  );
  const bin = data ? (
    <Bin
      trash={data.trash}
      reload={(id) => {
        void reload(id);
      }}
    />
  ) : null;
  const editorDialog = editor && (
    <Edit
      editor={editor}
      close={() => edit(undefined)}
      saved={(id) => {
        const created = editor.type === 'portfolio' && !editor.item;
        edit(undefined);
        if (created && id) void openPortfolioAfterReload(id);
        else void reload(id);
      }}
    />
  );
  const routeMessages =
    router.messages.length > 0 ? (
      <section className="sheet route-messages" role="status" aria-live="polite">
        {router.messages.map((message) => (
          <p key={message}>{ru.routeErrors[message]}</p>
        ))}
        <button type="button" className="plain" aria-label={ru.close} onClick={() => router.clearMessages()}>
          {ru.close}
        </button>
      </section>
    ) : null;
  const offlineMessage = offlineNotice ? (
    <section className="sheet route-messages" role="status">
      <p>{offlineNotice}</p>
      <button type="button" className="plain" aria-label={ru.close} onClick={() => setOfflineNotice('')}>
        {ru.close}
      </button>
    </section>
  ) : null;
  const notices = (extra?: ReactNode) => (
    <div className="workspace-notices">
      {routeMessages}
      {offlineMessage}
      {extra}
    </div>
  );
  const navigation = {
    open: visit,
    navigate: (href: string) => router.navigate(withHash(href)),
    pending,
    settingsAvailable: !!settingsSession,
    demo: !!demo,
    complete: () => {
      requestDestination(undefined);
      setFinancialTarget(undefined);
    },
  };
  const inboxProps = {
    portfolios: data?.portfolios ?? [],
    timezone: timezone ?? 'UTC',
    reload,
    setJump,
    showFinancial: (target: FinancialTarget) => {
      setFinancialTarget(target);
      requestDestination(target.kind === 'goal' ? 'goals' : 'envelopes');
    },
    showActivity: requestDestination,
  };
  const inboxMemory = useRef<InboxMemory>({});
  const overlays = (
    <Fragment key="workspace-overlays">
      {!offline && data && <Bell {...inboxProps} />}
      {invite && (
        <Accept
          token={invite}
          joined={(id) => {
            void openPortfolioAfterReload(id);
          }}
        />
      )}
      {editorDialog}
      {tourOpen && data && (
        <Tour key="workspace-tour" onNavigate={navigateTour} onFinish={(status) => void finishTour(status)} />
      )}
    </Fragment>
  );

  const offlineDataSettings = offline && route.key === 'settingsSection' && route.section === 'data';
  const offlineRootSettings = offline && route.key === 'settings';
  const offlineSettingsSession: WorkspaceSettingsSession | undefined =
    offlineDataSettings || offlineRootSettings
      ? {
          user: { id: viewerId, email: null, isAdmin: false, timezone: timezone ?? 'UTC' },
          trust: false,
          busy: false,
          error: '',
          refresh: () => Promise.resolve(),
          lock: () => Promise.resolve(),
          logout: () => onLogout?.(),
          forgetCurrent: () => Promise.resolve(),
          onIntro: () => undefined,
          onTour: () => undefined,
          onDeleted: () => undefined,
        }
      : undefined;
  const effectiveSettingsSession = settingsSession ?? offlineSettingsSession;
  if (
    effectiveSettingsSession &&
    ((settingsRoute && (!offline || offlineRootSettings || offlineDataSettings)) ||
      (adminRoute && !offline && effectiveSettingsSession.user.isAdmin))
  ) {
    const sidebar =
      data && viewData ? (
        <PortfolioNavigation
          data={viewData}
          active={adminRoute ? 'admin' : 'settings'}
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          onPortfolio={(id) => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash(`/accounts/${id}`));
          }}
          onLogout={onLogout}
        />
      ) : (
        <WorkspaceSidebar
          data={data}
          active={adminRoute ? 'admin' : 'settings'}
          navigate={sidebarRoutes}
          addOperation={undefined}
          combinedPressed
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          portfolioPressed={() => false}
          onPortfolio={(id) => router.navigate(withHash(`/accounts/${id}`))}
          createPortfolio={add}
          bin={bin}
          onLogout={onLogout}
        />
      );
    return (
      <NavigationContext value={navigation}>
        {notices()}
        {sidebar}
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          {!demo && (route.key === 'admin' || route.key === 'adminSection') ? (
            <AdminPanel
              currentUserId={effectiveSettingsSession.user.id}
              section={route.key === 'admin' ? 'users' : route.section}
              navigate={router.navigate}
            />
          ) : route.key === 'settings' ? (
            <SettingsRoot
              offline={offline === true}
              demo={demo === true}
              onNavigate={(href) => router.navigate(href)}
              focus={entryFocus.settings}
              focusKey={entryFocus.key}
            />
          ) : route.key === 'settingsSection' ? (
            <SettingsPanel
              portfolios={data?.portfolios.filter((p) => !p.archived) ?? []}
              user={effectiveSettingsSession.user}
              section={route.section}
              trust={effectiveSettingsSession.trust}
              busy={effectiveSettingsSession.busy}
              error={effectiveSettingsSession.error}
              refresh={effectiveSettingsSession.refresh}
              lock={effectiveSettingsSession.lock}
              logout={effectiveSettingsSession.logout}
              forgetCurrent={effectiveSettingsSession.forgetCurrent}
              onIntro={effectiveSettingsSession.onIntro}
              onTour={effectiveSettingsSession.onTour}
              onDeleted={effectiveSettingsSession.onDeleted}
              offline={offline === true}
              demo={demo === true}
            />
          ) : null}
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (error && !data)
    return (
      <NavigationContext value={navigation}>
        {notices()}
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <section className="sheet welcome">
            <p role="alert" className="error">
              {error}
            </p>
            <button onClick={() => void reload()}>{ru.retry}</button>
          </section>
        </div>
        {overlays}
      </NavigationContext>
    );
  if (!data)
    return (
      <NavigationContext value={navigation}>
        {notices()}
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <p role="status">{ru.wait}</p>
        </div>
        {overlays}
      </NavigationContext>
    );
  if (!viewData) return null;
  const selectedForHint =
    portfolioForRoute ?? data.portfolios.find((portfolio) => !portfolio.archived) ?? data.portfolios[0];
  const accountForRoute =
    route.key === 'account' || route.key === 'accountSettings' || route.key === 'accountSection'
      ? portfolioForRoute?.accounts.find((account) => account.id === route.accountId)
      : undefined;
  const invited =
    !!welcomeId &&
    portfolioForRoute?.id === welcomeId &&
    !portfolioForRoute.archived &&
    portfolioForRoute.role !== 'OWNER';
  const baseHint: Exclude<Hint, 'disabled'> | undefined =
    route.key === 'operations'
      ? 'operations'
      : route.key === 'calendar'
        ? 'forecast'
        : route.key === 'reports' || route.key === 'report'
          ? 'analytics'
          : route.key === 'portfolio' ||
              route.key === 'account' ||
              route.key === 'accountSettings' ||
              route.key === 'accountSection' ||
              route.key === 'accounts'
            ? 'accounts'
            : undefined;
  const topic = hintTopic ?? baseHint;
  const hint =
    !offline && !invite && !invited && selectedForHint && !selectedForHint.archived && topic && !settingsRoute ? (
      <ContextHint
        key={topic}
        hint={topic}
        seen={data.seenHints ?? []}
        local={localHints}
        reload={async () => {
          await reload();
        }}
      />
    ) : null;
  const commonNotices = notices(
    <>
      {invited && portfolioForRoute && (
        <InvitedWelcome key={portfolioForRoute.id} item={portfolioForRoute} close={() => showWelcome(undefined)} />
      )}
      {!offline && !invite && !demo && (
        <Introduction
          data={data}
          requested={!!introRequested}
          consume={consumeIntro}
          reload={async () => {
            await reload();
          }}
          onHome={() => router.navigate('/')}
          onTour={startTour}
          showCard={route.key === 'home'}
        />
      )}
    </>,
  );

  if (route.key === 'capabilities' || route.key === 'notifications') {
    const selectedId = query.portfolio.length === 1 ? query.portfolio[0] : undefined;
    const selected = selectedId ? data.portfolios.find((portfolio) => portfolio.id === selectedId) : undefined;
    const sidebar = (
      <PortfolioNavigation
        content={(addOperation) => (
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            {route.key === 'notifications' ? (
              offline ? (
                <p role="status">{ru.offlineUnavailable}</p>
              ) : (
                <Inbox {...inboxProps} memory={inboxMemory.current} />
              )
            ) : (
              <CapabilitiesScreen
                addOperation={addOperation}
                portfolios={data.portfolios}
                selectedId={selected?.id}
                routes={sidebarRoutes}
                onSelectPortfolio={(id) =>
                  router.replace(withHash(id ? `/capabilities?portfolio=${id}` : '/capabilities'))
                }
                onLogout={onLogout}
                offline={offline}
              />
            )}
          </div>
        )}
        data={viewData}
        active="capabilities"
        single={selected}
        date={loadedDate}
        routes={sidebarRoutes}
        reload={() => {
          void reload();
        }}
        createPortfolio={add}
        bin={bin}
        onCombined={() => router.navigate(withHash('/'))}
        onPortfolio={(id) => router.navigate(withHash(`/accounts/${id}`))}
        onLogout={onLogout}
      />
    );
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        {sidebar}
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'newPortfolio') {
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="accounts"
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={null}
          bin={null}
          onCombined={() => router.navigate(withHash('/'))}
          onPortfolio={(id) => router.navigate(withHash(`/accounts/${id}`))}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <NewPortfolioScreen
            onCreated={async (id) => {
              pendingPortfolio.current = id;
              const ok = await reload(id);
              if (ok) router.replace(withHash(`/accounts/${id}`));
            }}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'portfolioSettings') {
    if (!portfolioForRoute) {
      return (
        <NavigationContext value={navigation}>
          {commonNotices}
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            <p role="status">{ru.wait}</p>
          </div>
          {overlays}
        </NavigationContext>
      );
    }
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="accounts"
          single={portfolioForRoute}
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => router.navigate(withHash('/'))}
          onPortfolio={(id) => router.navigate(withHash(`/accounts/${id}`))}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <PortfolioSettingsScreen
            key={portfolioForRoute.id}
            item={portfolioForRoute}
            reload={(id) => reload(id)}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'newAccount') {
    if (!portfolioForRoute) {
      return (
        <NavigationContext value={navigation}>
          {commonNotices}
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            <p role="status">{ru.wait}</p>
          </div>
          {overlays}
        </NavigationContext>
      );
    }
    const writable = portfolioForRoute.role !== 'VIEWER' && !portfolioForRoute.archived;
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="accounts"
          single={portfolioForRoute}
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => router.navigate(withHash('/'))}
          onPortfolio={(id) => router.navigate(withHash(`/accounts/${id}`))}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          {writable ? (
            <NewAccountScreen
              key={portfolioForRoute.id}
              item={portfolioForRoute}
              date={loadedDate}
              baseParam={query.base}
              onCreated={async (accountId) => {
                pendingAccount.current = { portfolioId: portfolioForRoute.id, accountId };
                const ok = await reload();
                if (ok) router.replace(withHash(`/accounts/${portfolioForRoute.id}/${accountId}`));
              }}
            />
          ) : (
            <p role="status">{ru.denied}</p>
          )}
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'home') {
    if (data.portfolios.length === 0) {
      return (
        <NavigationContext value={navigation}>
          {commonNotices}
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            <section className="sheet welcome">
              <svg width="66" height="66" viewBox="0 0 64 64" aria-hidden="true">
                <rect width="64" height="64" rx="18" fill="var(--accent-soft)" />
                <g stroke="var(--accent)" strokeWidth="2.4" fill="none" strokeLinejoin="round">
                  <path d="M16 27V21L41 15V24M48 30V24H16V47H48V40" />
                  <rect x="36" y="30" width="14" height="10" rx="3" />
                  <circle cx="41" cy="35" r="1" />
                </g>
              </svg>
              <h1 tabIndex={-1}>{data.onboarded ? ru.empty : accountsRu.portfolioSetup}</h1>
              <p>{accountsRu.portfolioHint}</p>
              {add}
              {bin}
            </section>
          </div>
          {overlays}
        </NavigationContext>
      );
    }
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="overview"
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          onPortfolio={(id) => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash(`/accounts/${id}`));
          }}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <Overview
            hint={hint}
            analytics={false}
            home={home}
            go={go}
            data={viewData}
            date={loadedDate}
            changeDate={changeDate}
            reload={() => {
              void reload();
            }}
            select={selectPortfolio}
            onSelectionChange={onSelectionChange}
            reportMode="summary"
            onReportModeChange={navigateReportMode}
            workingPeriod={working.period}
            applyWorkingPeriod={working.applyPeriod}
            resetWorkingPeriod={working.resetPeriod}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'accounts') {
    const accountsRootPortfolios: AccountsRootPortfolio[] = data.portfolios.map((portfolio) => ({
      id: portfolio.id,
      name: portfolio.name,
      role: portfolio.role,
      archived: portfolio.archived,
      icon: portfolio.icon,
      color: portfolio.color,
    }));
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="accounts"
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={null}
          bin={null}
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          onPortfolio={(id) => router.navigate(withHash(`/accounts/${id}`))}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          {hint}
          <AccountsRoot
            portfolios={accountsRootPortfolios}
            onNavigate={(href) => router.navigate(withHash(href))}
            canCreate={!offline}
            onCreate={() => router.navigate(withHash('/accounts/new'))}
            basket={data.trash.length ? bin : undefined}
            focus={entryFocus.accounts}
            focusKey={entryFocus.key}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'portfolio') {
    if (!portfolioForRoute) {
      return (
        <NavigationContext value={navigation}>
          {commonNotices}
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            <p role="status">{ru.wait}</p>
          </div>
          {overlays}
        </NavigationContext>
      );
    }
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="accounts"
          single={portfolioForRoute}
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          onPortfolio={(id) => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash(`/accounts/${id}`));
          }}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <Details
            financialTarget={financialTarget}
            focus={portfolioFocus}
            budgetMonth={(working.period?.from ?? date).slice(0, 7)}
            selectPortfolio={(id) => {
              setHintTopic(undefined);
              setJump(undefined);
              if (id === 'overview') router.navigate(withHash('/'));
              else router.navigate(withHash(`/accounts/${id}`));
            }}
            bin={bin}
            openAccount={(account, settings, section) => {
              const base = `/accounts/${portfolioForRoute.id}/${account.id}`;
              router.navigate(
                withHash(settings ? `${base}/settings${section && section !== 'main' ? `/${section}` : ''}` : base),
              );
            }}
            hint={hint}
            key={portfolioForRoute.id + portfolioForRoute.role + portfolioForRoute.archived}
            item={portfolioForRoute}
            edit={edit}
            reload={() => {
              void reload();
            }}
            date={loadedDate}
            changeDate={changeDate}
            all={data.portfolios}
            onTopic={setHintTopic}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'account' || route.key === 'accountSettings' || route.key === 'accountSection') {
    if (!portfolioForRoute || !accountForRoute) {
      return (
        <NavigationContext value={navigation}>
          {commonNotices}
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            <p role="status">{ru.wait}</p>
          </div>
          {overlays}
        </NavigationContext>
      );
    }
    const accountRoute: AccountRoute =
      route.key === 'account'
        ? { id: accountForRoute.id, settings: false }
        : route.key === 'accountSection'
          ? { id: accountForRoute.id, settings: true, section: route.section }
          : { id: accountForRoute.id, settings: true };
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="accounts"
          single={portfolioForRoute}
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          onPortfolio={(id) => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash(`/accounts/${id}`));
          }}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <AccountPage
            key={accountForRoute.id + portfolioForRoute.role + portfolioForRoute.archived}
            item={portfolioForRoute}
            account={accountForRoute}
            all={data.portfolios}
            date={loadedDate}
            reload={() => reload()}
            route={accountRoute}
            navigate={(href) => router.navigate(withHash(href))}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'operations' || route.key === 'calendar') {
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <Journal
          hint={hint}
          key={journalKey}
          viewerId={viewerId}
          page={route.key === 'calendar' ? 'forecast' : 'operations'}
          jump={jump}
          data={viewData}
          selection={explicitSelection}
          onSelectionChange={onSelectionChange}
          operationId={route.key === 'operations' ? query.operation : null}
          onClearOperation={clearOperation}
          onJumpConsumed={() => setJump(undefined)}
          routes={sidebarRoutes}
          date={loadedDate}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          period={working.period}
          applyPeriod={working.applyPeriod}
          resetPeriod={working.resetPeriod}
          onTopic={setHintTopic}
          onLogout={onLogout}
        />
        {overlays}
      </NavigationContext>
    );
  }
  if (route.key === 'reports' || route.key === 'report') {
    const reportMode: ReportKey = route.key === 'report' ? route.report : 'summary';
    return (
      <NavigationContext value={navigation}>
        {commonNotices}
        <PortfolioNavigation
          data={viewData}
          active="analytics"
          date={loadedDate}
          routes={sidebarRoutes}
          reload={() => {
            void reload();
          }}
          createPortfolio={add}
          bin={bin}
          onCombined={() => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash('/'));
          }}
          onPortfolio={(id) => {
            setHintTopic(undefined);
            setJump(undefined);
            router.navigate(withHash(`/accounts/${id}`));
          }}
          onLogout={onLogout}
        />
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <Overview
            hint={hint}
            analytics
            home={home}
            go={go}
            data={viewData}
            date={loadedDate}
            changeDate={changeDate}
            reload={() => {
              void reload();
            }}
            select={selectPortfolio}
            onSelectionChange={onSelectionChange}
            reportMode={reportMode}
            onReportModeChange={navigateReportMode}
            workingPeriod={working.period}
            applyWorkingPeriod={working.applyPeriod}
            resetWorkingPeriod={working.resetPeriod}
          />
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  return (
    <NavigationContext value={navigation}>
      {commonNotices}
      <div id="workspace-content" tabIndex={-1} className="workspace-main">
        <p role="status">{ru.wait}</p>
      </div>
      {overlays}
    </NavigationContext>
  );
}
