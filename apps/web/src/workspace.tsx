import { portfolioOpenBills } from './card-summary';
import { CalendarClock, ChevronDown, ChevronRight, Settings } from 'lucide-react';
import { IconPicker, useAppearance, ItemIcon } from './icon-picker';
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Introduction, ContextHint, InvitedWelcome, Tour } from './onboarding';
import type { TourStepId } from './onboarding/tour-steps';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog, kopecks, rubles } from './finance';
import { explicitSelectionIds, workspaceScope } from './workspace-scope';
import { MoneyInput } from './money-input';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import type { Category, Hint, Portfolio, WorkspaceData } from '@mintyflow/contracts';
import { formValues } from './api';
import { Sharing, Accept } from './sharing';
import { Accounts, Metrics } from './accounts';
import { AccountPage, accountSectionAvailable, accountSettingsAvailable, type AccountRoute } from './account-page';
import { SectionHeader, portfolioSections, today, type Account, type PortfolioSectionKey } from './account-shared';
import { Icon } from './ui';
import { Overview, Lifecycle, Bin } from './overview';
import { CreditCards } from './credit';
import { Envelopes } from './envelopes';
import { Goals } from './goals';
import { FamilyContributions } from './family-contributions';
import { CalendarNotice } from './series';
import { Journal, PortfolioNavigation } from './journal';
import { useHome, type Jump } from './dashboard';
import { HomeContext } from './home-context';
import { WorkspaceSidebar } from './workspace-sidebar';
import { ConfirmProvider } from './confirm';
import { NavigationContext, useNavigation, type Destination, type SidebarPages } from './navigation-context';
import { DatePicker } from './date-picker';
import { useWorkingPeriod } from './working-period';
import { AccountsRoot, type AccountsRootFocus, type AccountsRootPortfolio } from './accounts-root';
import { SettingsRoot, type SettingsRootFocus, type SettingsRootSection } from './settings-root';
import { isHistoryTraversalCause, useAppRouter, type AppRouterAvailability } from './routing/app-router';
import { pathWithHash } from './routing/screen-url';
import { initialDocumentFocusSuppressed } from './workspace-focus';
import type {
  AccountSettingsPathSection,
  AppSettingsSection,
  ReportKey,
  ScreenRoute,
} from './routing/screen-route';
import { sections as cardMenuSections } from './card-menu';
import { settingsRu } from './settings-ru';

const SettingsPanel = lazy(async () => ({ default: (await import('./settings')).Settings }));

export type { Category, Portfolio };
export type Data = WorkspaceData;

type Editor = { type: 'portfolio'; item?: Portfolio } | { type: 'category'; parent: Portfolio; item?: Category };

function Edit({ editor, close, saved }: { editor: Editor; close: () => void; saved: (id?: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const appearance = useAppearance(editor.item, editor.type === 'portfolio');
  const title =
    editor.type === 'portfolio'
      ? editor.item
        ? accountsRu.settings
        : accountsRu.newPortfolio
      : editor.item
        ? accountsRu.editCategory
        : accountsRu.addCategory;
  async function save(form: HTMLFormElement, archive = false) {
    const fields = formValues(new FormData(form));
    setBusy(true);
    try {
      if (editor.type === 'category') {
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
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void save(event.currentTarget);
        }}
      >
        <h2>{title}</h2>
        <label>
          {editor.type === 'portfolio' ? accountsRu.portfolioName : accountsRu.categoryName}
          <input
            autoFocus
            required
            maxLength={80}
            name="name"
            defaultValue={editor.item?.name}
            placeholder={editor.type === 'portfolio' ? ru.family : undefined}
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
      </form>
    </Dialog>
  );
}

function Details({
  openAccount,
  selectPortfolio,
  bin,
  hint,
  item,
  edit,
  reload,
  all,
  date,
  changeDate,
  onTopic,
}: {
  openAccount: (account: Account, settings: boolean, section?: string) => void;
  selectPortfolio: (id: string) => void;
  bin?: ReactNode;
  hint: React.ReactNode;
  item: Portfolio;
  edit: (editor: Editor) => void;
  reload: () => void;
  all: Portfolio[];
  date: string;
  changeDate: (date: string) => void;
  onTopic?: ((topic: Exclude<Hint, 'disabled'>) => void) | undefined;
}) {
  const navigation = useNavigation();
  const [collapsed, setCollapsed] = useState<Partial<Record<PortfolioSectionKey, boolean>>>({});
  const canEdit = item.role !== 'VIEWER' && !item.archived;
  const [showArchive, setArchive] = useState(false);
  const archived = item.categories.filter((c) => c.archived);
  const hasLoans = item.accounts.some(
    (account) =>
      !account.archivedOn &&
      item.types.some((type) => type.id === account.typeId && ['LOAN', 'RECEIVABLE'].includes(type.base)),
  );
  const hasCards = item.accounts.some(
    (account) =>
      !account.archivedOn && item.types.some((type) => type.id === account.typeId && type.base === 'CREDIT'),
  );
  const hasCreditSection = hasCards || hasLoans;
  const bill = portfolioOpenBills(item.credits)[0];
  const billOverdue = !!bill && (bill.late || bill.due < date);
  const billDay = bill
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
        new Date(bill.due + 'T12:00:00Z'),
      )
    : '';
  const overdueLoan = item.rows.find(
    (row) => row.transfer === 'LOAN_PAYMENT' && !row.actual && row.date < today() && BigInt(row.outstanding) > 0n,
  );
  const notice =
    bill && billOverdue
      ? {
          overdue: true,
          text: `${accountsRu.accountList.overdueDue} ${billDay} · ${rubles(String(bill.outstanding))}`,
        }
      : overdueLoan
        ? {
            overdue: true,
            text: `${accountsRu.loanOverdueSummary} · ${rubles(overdueLoan.outstanding)}`,
          }
        : bill
          ? {
              overdue: false,
              text: `${accountsRu.accountList.due} ${billDay} · ${rubles(String(bill.outstanding))}`,
            }
          : undefined;
  const [tab, setTab] = useState<'accounts' | 'credits' | 'budget'>('accounts');
  const tabs = ['accounts', 'credits', 'budget'] as const;
  const labels = {
    accounts: ru.accounts,
    credits: accountsRu.accountList.debtsTab,
    budget: accountsRu.accountList.budget,
  };

  const isOpen = (key: PortfolioSectionKey) => !collapsed[key];
  const toggle = (key: PortfolioSectionKey) => setCollapsed((current) => ({ ...current, [key]: !current[key] }));
  function reveal(key: PortfolioSectionKey, done?: () => void) {
    setTab(key === 'credits' || key === 'accounts' ? key : 'budget');
    if (key === 'credits') onTopic?.('credits');
    else if (key === 'envelopes') onTopic?.('budgets');
    else if (key === 'goals') onTopic?.('savings');
    else if (key === 'accounts') onTopic?.('accounts');
    setCollapsed((current) => (current[key] ? { ...current, [key]: false } : current));
    requestAnimationFrame(() => {
      const target = document.getElementById(portfolioSections[key]);
      if (!target) return;
      target.scrollIntoView({ block: 'start' });
      document.getElementById(portfolioSections[key] + '-heading')?.focus({ preventScroll: true });
      done?.();
    });
  }
  useEffect(() => {
    const pending = navigation.pending;
    if (pending === 'newAccount' || pending === 'newLoan') setTab('accounts');
    if (!pending) return;
    const key: PortfolioSectionKey | undefined =
      pending === 'loans'
        ? hasCreditSection
          ? 'credits'
          : 'accounts'
        : pending === 'goals' || pending === 'envelopes' || pending === 'categories'
          ? pending
          : undefined;
    if (!key) return;
    if (!document.getElementById(portfolioSections[key])) return;
    reveal(key, navigation.complete);
  }, [navigation.pending]);
  const jump = (key: PortfolioSectionKey) => (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    reveal(key);
  };
  const row = (category: Category) =>
    canEdit ? (
      <button
        className="category plain"
        key={category.id}
        onClick={() => edit({ type: 'category', parent: item, item: category })}
      >
        {category.icon && <ItemIcon item={category} />} {category.name}
        <Icon name="chevronDown" className="category-chevron" />
      </button>
    ) : (
      <div className="read-only" key={category.id}>
        {category.icon && <ItemIcon item={category} />} {category.name}
      </div>
    );
  return (
    <section className="detail" data-tour="accounts">
      <div className="portfolio-heading line">
        <div className="portfolio-title">
          <div className="portfolio-title-row">
            <h1 tabIndex={-1}>
              <ItemIcon item={item} /> {item.name}
            </h1>
            <details className="portfolio-switcher">
              <summary
                className="plain"
                aria-label={accountsRu.accountList.switchPortfolio}
                title={accountsRu.accountList.switchPortfolio}
              >
                <ChevronDown size={18} aria-hidden="true" />
              </summary>
              <div className="portfolio-switcher-menu">
                <button
                  type="button"
                  className="plain"
                  onClick={(event) => {
                    event.currentTarget.closest('details')?.removeAttribute('open');
                    selectPortfolio('overview');
                  }}
                >
                  <span>{accountsRu.accountList.overview}</span>
                </button>
                {all.map((portfolio) => (
                  <button
                    key={portfolio.id}
                    type="button"
                    className="plain"
                    aria-current={portfolio.id === item.id ? 'true' : undefined}
                    onClick={(event) => {
                      event.currentTarget.closest('details')?.removeAttribute('open');
                      selectPortfolio(portfolio.id);
                    }}
                  >
                    <ItemIcon item={portfolio} />
                    <span>
                      {portfolio.name}
                      <small>{portfolio.archived ? ru.archivedPortfolio : ru.roles[portfolio.role]}</small>
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  className="secondary"
                  onClick={(event) => {
                    event.currentTarget.closest('details')?.removeAttribute('open');
                    edit({ type: 'portfolio' });
                  }}
                >
                  {accountsRu.newPortfolio}
                </button>
                {bin}
              </div>
            </details>
          </div>
          <label className="as-of">
            {ru.onDate}
            <DatePicker
              value={date}
              onChange={(next) => next && changeDate(next)}
              ariaLabel={ru.onDate}
              align="right"
            />
          </label>
        </div>
        <div className="line portfolio-heading-actions">
          {!item.archived && <Sharing item={item} reload={reload} onOpen={() => onTopic?.('family')} />}
          {canEdit && (
            <button
              className="secondary portfolio-short"
              aria-label={accountsRu.settings}
              title={accountsRu.settings}
              onClick={() => edit({ type: 'portfolio', item })}
            >
              <Settings size={18} aria-hidden="true" />
              <span>{accountsRu.settings}</span>
            </button>
          )}
        </div>
      </div>
      <div role="tablist" aria-label={accountsRu.portfolioSections} className="portfolio-tabs">
        {tabs.map((key, i) => (
          <button
            key={key}
            type="button"
            className="plain"
            id={'tab-' + key}
            role="tab"
            aria-selected={tab === key}
            aria-controls={'pane-' + key}
            tabIndex={key === tab ? 0 : -1}
            onClick={() => {
              setTab(key);
              if (key === 'credits') onTopic?.('credits');
            }}
            onKeyDown={(e) => {
              const next =
                e.key === 'ArrowRight'
                  ? (i + 1) % 3
                  : e.key === 'ArrowLeft'
                    ? (i + 2) % 3
                    : e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? 2
                        : -1;
              if (next < 0) return;
              e.preventDefault();
              document.getElementById('tab-' + tabs[next])?.click();
              document.getElementById('tab-' + tabs[next])?.focus();
            }}
          >
            {labels[key]}
          </button>
        ))}
      </div>
      <div className="summary">
        <Metrics item={item} date={date} />
        {item.archived && <span className="badge">{ru.archivedPortfolio}</span>}
      </div>
      <div
        role="tabpanel"
        className="portfolio-pane"
        id="pane-accounts"
        aria-labelledby="tab-accounts"
        hidden={tab !== 'accounts'}
      >
        {notice && hasCreditSection && (
          <button
            className={'plain portfolio-notice' + (notice.overdue ? ' overdue' : '')}
            onClick={() => reveal('credits')}
          >
            <CalendarClock size={18} aria-hidden="true" />
            <span>{notice.text}</span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        )}
        <Accounts
          openAccount={openAccount}
          item={item}
          date={date}
          all={all}
          reload={reload}
          open={isOpen('accounts')}
          onToggle={() => toggle('accounts')}
        />
      </div>
      {hint}
      <CalendarNotice key={item.id} item={item} reload={reload} />
      <div
        role="tabpanel"
        className="portfolio-pane"
        id="pane-credits"
        aria-labelledby="tab-credits"
        hidden={tab !== 'credits'}
      >
        {!hasCreditSection && <p className="sheet">{accountsRu.accountList.noDebt}</p>}
        <CreditCards
          item={item}
          reload={reload}
          date={date}
          open={isOpen('credits')}
          onToggle={() => toggle('credits')}
          openSettings={(card) => {
            setTab('accounts');
            setCollapsed((current) => ({ ...current, accounts: false }));
            openAccount(card, true, 'grace');
          }}
        />
        {item.cancelledTransfers > 0 && (
          <p role="status">
            {accountsRu.cancelledTransfers} · {item.cancelledTransfers}
          </p>
        )}
      </div>
      <div
        role="tabpanel"
        className="portfolio-pane"
        id="pane-budget"
        aria-labelledby="tab-budget"
        hidden={tab !== 'budget'}
      >
        <nav className="portfolio-toc" aria-label={accountsRu.portfolioSections}>
          <ul>
            <li>
              <a href={'#' + portfolioSections.categories} onClick={jump('categories')}>
                {ru.categories}
              </a>
            </li>
            <li>
              <a href={'#' + portfolioSections.envelopes} onClick={jump('envelopes')}>
                {accountsRu.envelopes.title}
              </a>
            </li>
            <li>
              <a href={'#' + portfolioSections.goals} onClick={jump('goals')}>
                {accountsRu.goals.title}
              </a>
            </li>
            <li>
              <a href={'#' + portfolioSections.family} onClick={jump('family')}>
                {accountsRu.familyContributions.title}
              </a>
            </li>
          </ul>
        </nav>
        <section
          className="sheet categories-section"
          id={portfolioSections.categories}
          aria-labelledby={portfolioSections.categories + '-heading'}
        >
          <SectionHeader
            id={portfolioSections.categories}
            title={ru.categories}
            open={isOpen('categories')}
            onToggle={() => toggle('categories')}
            actions={
              canEdit && (
                <button className="secondary" onClick={() => edit({ type: 'category', parent: item })}>
                  {accountsRu.addCategory}
                </button>
              )
            }
          />
          <div
            id={portfolioSections.categories + '-content'}
            className="portfolio-section-body"
            hidden={!isOpen('categories')}
          >
            <div className="category-list">{item.categories.filter((c) => !c.archived).map(row)}</div>
            {archived.length > 0 && (
              <>
                <button className="plain" aria-expanded={showArchive} onClick={() => setArchive(!showArchive)}>
                  {accountsRu.archiveCategories} ({archived.length})
                </button>
                {showArchive && <div className="category-list">{archived.map(row)}</div>}
              </>
            )}
          </div>
        </section>
        <Envelopes item={item} reload={reload} open={isOpen('envelopes')} onToggle={() => toggle('envelopes')} />
        <Goals item={item} reload={reload} open={isOpen('goals')} onToggle={() => toggle('goals')} />
        <FamilyContributions item={item} open={isOpen('family')} onToggle={() => toggle('family')} />
      </div>
      {item.role === 'OWNER' && (
        <div className="portfolio-actions" role="group" aria-label={accountsRu.portfolioActions}>
          <Lifecycle item={item} reload={reload} />
        </div>
      )}
    </section>
  );
}

const accountSectionPathLabels: Readonly<Record<AccountSettingsPathSection, string>> = {
  rules: accountsRu.rules,
  forecast: accountsRu.settingsPage.forecast,
  product: accountsRu.settingsPage.terms,
  loan: accountsRu.settingsPage.loan,
  statement: accountsRu.settingsPage.statement,
  balance: accountsRu.settingsPage.reconcile,
  archive: accountsRu.accountList.archive,
  limit: cardMenuSections.limit,
  grace: cardMenuSections.grace,
  minimum: cardMenuSections.minimum,
  interest: cardMenuSections.interest,
  fees: cardMenuSections.fees,
  allowance: cardMenuSections.allowance,
  planning: cardMenuSections.planning,
  recurring: cardMenuSections.recurring,
  alerts: cardMenuSections.alerts,
};

const appSettingsPathLabels: Readonly<Record<AppSettingsSection, string>> = {
  account: settingsRu.account,
  security: ru.security,
  devices: settingsRu.devices,
  telegram: settingsRu.telegram,
  app: settingsRu.settingsApp,
  admin: settingsRu.settingsAdmin,
  danger: settingsRu.dangerZone,
};

function routeMessageText(message: string): string {
  switch (message) {
    case 'Портфель не найден или недоступен':
      return ru.routeErrors.portfolioNotFound;
    case 'Счёт не найден в этом портфеле':
      return ru.routeErrors.accountNotFoundInPortfolio;
    case 'Счёт не найден':
      return ru.routeErrors.accountNotFound;
    case 'Раздел не найден':
      return ru.routeErrors.settingsSectionNotFound;
    case 'Раздел недоступен':
      return ru.routeErrors.settingsSectionUnavailable;
    case 'Отчёт не найден':
      return ru.routeErrors.reportNotFound;
    case 'Экран не найден':
      return ru.routeErrors.screenNotFound;
    case 'Ссылка устарела':
      return ru.routeErrors.staleLink;
    case 'Операция не найдена':
      return ru.routeErrors.operationUnavailable;
    case 'Выборка портфелей изменена':
      return ru.routeErrors.invalidPortfolioSelection;
    default:
      return message;
  }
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
};
export function Workspace(props: WorkspaceProps) {
  const home = useHome(props.viewerId, props.offline);
  if (!home.ready) return null;
  return (
    <ConfirmProvider>
      <HomeContext value={home}>
        <WorkspaceContent {...props} home={home} />
      </HomeContext>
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
}: WorkspaceProps & { home: ReturnType<typeof useHome> }) {
  const router = useAppRouter();
  const route = router.route;
  const query = router.query;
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
  const [journalKey, resetJournal] = useState(0);
  const [pending, requestDestination] = useState<Destination>();
  const [jump, setJump] = useState<Jump>();
  const [welcomeId, showWelcome] = useState<string>();
  const pendingPortfolio = useRef<string | null>(null);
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
  const allowedSelectionIds = explicitSelection.length ? explicitSelection : activeIds;
  const viewData = data ? withWorkspaceSelection(data, explicitSelection) : undefined;

  async function reload(id?: string): Promise<boolean> {
    const next = ++revision.current;
    setError('');
    try {
      const result = await portfolioClient.workspace(date, today());
      if (next !== revision.current) return false;
      setData(result);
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
  useEffect(() => {
    if (!offline) return;
    if (route.key === 'settings' || route.key === 'settingsSection') {
      setOfflineNotice(ru.offlineUnavailable);
      router.replace(pathWithHash('/', router.hash), { guard: false });
    }
  }, [offline, route.key, router.replace, router.hash]);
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
        const portfolio = data.portfolios.find((item) => item.id === portfolioId.toLowerCase());
        return portfolio?.accounts.some((account) => account.id === accountId.toLowerCase()) ?? false;
      },
      isAccountSettingsAvailable: (portfolioId, accountId) => {
        const portfolio = data.portfolios.find((item) => item.id === portfolioId.toLowerCase());
        const account = portfolio?.accounts.find((item) => item.id === accountId.toLowerCase());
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
        !offline && (section !== 'admin' || settingsSession?.user.isAdmin === true),
      isReportAvailable: () => true,
      isOperationAvailable: (operationId) => {
        const id = operationId.toLowerCase();
        const allowed = new Set(allowedSelectionIds);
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
  }, [
    data,
    offline,
    explicitSelection.join(','),
    allowedSelectionIds.join(','),
    settingsSession?.user.isAdmin,
    router.setAvailability,
  ]);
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
      accountSections: accountSectionPathLabels,
      appSettingsSections: appSettingsPathLabels,
      reports: ru.reports,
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
    if (!pending) return;
    const targets: Partial<Record<Destination, string>> = {
      members: '.detail .summary',
      calendarNotice: '.detail .calendar-notice',
    };
    const selector = targets[pending];
    if (!selector) return;
    const element = document.querySelector<HTMLElement>(selector);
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
      if (accountId) {
        const row = document.querySelector<HTMLElement>(`[data-account-id="${accountId}"]`);
        if (row && row.getClientRects().length > 0) {
          row.focus({ preventScroll: true });
          return;
        }
      }
      const heading = document.querySelector<HTMLElement>('#workspace-content .detail h1');
      heading?.focus({ preventScroll: true });
      return;
    }
    if (
      current.key === 'account' ||
      current.key === 'accountSettings' ||
      current.key === 'accountSection' ||
      current.key === 'settingsSection'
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
    document.title = titleLabel === 'MintyFlow' ? 'MintyFlow' : `${titleLabel} — MintyFlow`;
  }, [titleLabel]);

  function withHash(href: string): string {
    return pathWithHash(href, router.hash);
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
    if (target.entry) {
      const portfolioId = target.entry.portfolioId;
      const ids =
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
    <button
      className="new-portfolio"
      title={accountsRu.newPortfolio}
      aria-label={accountsRu.newPortfolio}
      onClick={() => edit({ type: 'portfolio' })}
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
    </button>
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
          <p key={message}>{routeMessageText(message)}</p>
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
    pending,
    settingsAvailable: !!settingsSession,
    complete: () => requestDestination(undefined),
  };
  const overlays = (
    <Fragment key="workspace-overlays">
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

  if (settingsRoute && !offline && settingsSession) {
    const settingsSections: SettingsRootSection[] = [
      { key: 'account', label: settingsRu.account },
      { key: 'security', label: ru.security },
      { key: 'devices', label: settingsRu.devices },
      { key: 'telegram', label: settingsRu.telegram },
      { key: 'app', label: settingsRu.settingsApp },
      ...(settingsSession.user.isAdmin ? [{ key: 'admin', label: settingsRu.settingsAdmin }] : []),
      { key: 'danger', label: settingsRu.dangerZone },
    ];
    const sidebar =
      data && viewData ? (
        <PortfolioNavigation
          data={viewData}
          active="settings"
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
          active="settings"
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
          {route.key === 'settings' ? (
            <SettingsRoot
              sections={settingsSections}
              onNavigate={(href) => router.navigate(href)}
              focus={entryFocus.settings}
              focusKey={entryFocus.key}
            />
          ) : (
            <Suspense fallback={<p role="status">{ru.wait}</p>}>
              <SettingsPanel
                user={settingsSession.user}
                section={route.section}
                trust={settingsSession.trust}
                busy={settingsSession.busy}
                error={settingsSession.error}
                refresh={settingsSession.refresh}
                lock={settingsSession.lock}
                logout={settingsSession.logout}
                forgetCurrent={settingsSession.forgetCurrent}
                onIntro={settingsSession.onIntro}
                onTour={settingsSession.onTour}
                onDeleted={settingsSession.onDeleted}
              />
            </Suspense>
          )}
        </div>
        {overlays}
      </NavigationContext>
    );
  }
  if (error)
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
      </NavigationContext>
    );
  if (!data)
    return (
      <NavigationContext value={navigation}>
        {notices()}
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          <p role="status">{ru.wait}</p>
        </div>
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
      {!offline && !invite && (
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
            onCreate={() => edit({ type: 'portfolio' })}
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
            reload={() => {
              void reload();
            }}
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
