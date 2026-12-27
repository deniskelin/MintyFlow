import { portfolioOpenBills } from './card-summary';
import { IconPicker, useAppearance, ItemIcon } from './icon-picker';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Introduction, ContextHint, InvitedWelcome, Tour } from './onboarding';
import type { TourStepId } from './onboarding/tour-steps';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import type { Category, Hint, Portfolio, WorkspaceData } from '@mintyflow/contracts';
import { formValues } from './api';
import { Sharing, Accept } from './sharing';
import { Accounts, Metrics } from './accounts';
import { AccountPage, type AccountRoute } from './account-page';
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
import { NavigationContext, useNavigation, type Destination, type SettingsTarget } from './navigation-context';
import { DatePicker } from './date-picker';
import { useWorkingPeriod } from './working-period';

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
        <h1>
          <ItemIcon item={item} /> {item.name}
        </h1>
        <div className="line">
          {!item.archived && <Sharing item={item} reload={reload} onOpen={() => onTopic?.('family')} />}
          {canEdit && (
            <button className="secondary" onClick={() => edit({ type: 'portfolio', item })}>
              {accountsRu.settings}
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
        <div className="line">
          <span>
            {ru.minimum} · {rubles(item.minimum)}
          </span>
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
      </div>
      <div
        role="tabpanel"
        className="portfolio-pane"
        id="pane-accounts"
        aria-labelledby="tab-accounts"
        hidden={tab !== 'accounts'}
      >
        {bill && hasCards && (
          <button className="secondary account-due" onClick={() => reveal('credits')}>
            {accountsRu.accountList.due} {bill.due.split('-').reverse().join('.')} ·{' '}
            {rubles(String(bill.outstanding))}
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

function readDeepLink() {
  try {
    const params = new URLSearchParams(location.search);
    const operation = params.get('operation');
    const portfolio = params.get('portfolio');
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (portfolio && uuid.test(portfolio)) {
      if (operation && uuid.test(operation)) return { operation, portfolio };
      const id = params.get('account');
      const section = params.get('section');
      const account =
        id && uuid.test(id)
          ? { id, settings: params.get('tab') === 'settings', ...(section ? { section } : {}) }
          : undefined;
      return { operation: '', portfolio, account };
    }
    if (operation && uuid.test(operation)) return { operation, portfolio: '' };
  } catch {
    /* Некорректный адрес перехода. */
  }
  return undefined;
}

type WorkspaceProps = {
  introRequested?: boolean;
  consumeIntro?: () => void;
  tourRequested?: boolean;
  consumeTour?: () => void;
  openSettings?: ((section?: SettingsTarget) => void) | undefined;
  closeSettings?: (() => void) | undefined;
  settings?: ReactNode;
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
    <HomeContext value={home}>
      <WorkspaceContent {...props} home={home} />
    </HomeContext>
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
  openSettings,
  closeSettings,
  settings,
  onLogout,
}: WorkspaceProps & { home: ReturnType<typeof useHome> }) {
  const [data, setData] = useState<Data>();
  const [localHints, setLocalHints] = useState(() => new Set<Hint>());
  const [error, setError] = useState('');
  const [tourOpen, setTourOpen] = useState(false);
  const [hintTopic, setHintTopic] = useState<Exclude<Hint, 'disabled'> | undefined>();

  const working = useWorkingPeriod(viewerId);
  const [journalKey, resetJournal] = useState(0);
  const [pending, requestDestination] = useState<Destination>();
  const [jump, setJump] = useState<Jump>();
  const [route, setRoute] = useState<AccountRoute>();
  const guard = useRef<(() => boolean) | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  function closeAccount() {
    setRoute(undefined);
    requestAnimationFrame(() => {
      const previous = trigger.current;
      if (previous?.getClientRects().length) previous.focus();
      else document.getElementById(portfolioSections.accounts + '-heading')?.focus();
    });
  }
  function leaveAccount() {
    if (guard.current?.() === false) return false;
    setRoute(undefined);
    return true;
  }
  const deep = useRef(readDeepLink());
  const deepHandled = useRef(false);
  const [current, select] = useState<string>(
    home.settings.start === 'accounts' || home.settings.start === 'analytics' ? home.settings.start : 'overview',
  );
  const [journal, setJournal] = useState<'operations' | 'forecast' | undefined>(
    home.settings.start === 'operations' || home.settings.start === 'forecast' ? home.settings.start : undefined,
  );
  const [date, changeDate] = useState(today);
  const [loadedDate, setLoadedDate] = useState(date);
  const [editor, edit] = useState<Editor>();
  const revision = useRef(0);
  const section = journal ?? current;
  const settingsOpen = settings != null;
  const [welcomeId, showWelcome] = useState<string>();
  const pendingWelcome = data?.welcomeId;
  useEffect(() => {
    if (invite || !pendingWelcome || offline) return;
    showWelcome(pendingWelcome);
    select(pendingWelcome);
    setJournal(undefined);
  }, [invite, pendingWelcome, offline]);
  useEffect(() => {
    if (welcomeId && section !== welcomeId) showWelcome(undefined);
  }, [section, welcomeId]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [section, settingsOpen]);
  useEffect(() => {
    if (!tourRequested || !data) return;
    if (settingsOpen) return;
    consumeTour?.();
    setTourOpen(true);
  }, [tourRequested, data, settingsOpen, consumeTour]);
  useEffect(() => {
    if (!pending) return;
    const targets: Partial<Record<Destination, string>> = {
      members: '.detail .summary',
      calendarNotice: '.detail .calendar-notice',
      exchange: '.journal-tools',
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
  }, [pending, section]);

  useEffect(() => {
    const target = deep.current;
    if (!data || !target || deepHandled.current) return;
    const portfolio = data.portfolios.find((item) => item.id === target.portfolio);
    if (!portfolio) return;
    const entry = target.operation
      ? portfolio.rows.find((row) => row.id === target.operation && row.kind !== 'TRANSFER_IN')
      : undefined;
    if (target.operation && !entry) return;
    deepHandled.current = true;
    select(portfolio.id);
    if (target.account && portfolio.accounts.some((a) => a.id === target.account?.id)) setRoute(target.account);
    if (entry) {
      setJournal('operations');
      setJump({ date: entry.date, entry });
    } else {
      setJournal(undefined);
    }
    try {
      history.replaceState(null, '', location.pathname + location.hash);
    } catch {
      /* Адрес нельзя изменить без перезагрузки. */
    }
  }, [data]);
  async function reload(id?: string) {
    const next = ++revision.current;
    setError('');
    try {
      const result = await portfolioClient.workspace(date, today());
      if (next !== revision.current) return;
      setData(result);
      setLoadedDate(date);
      edit((previous) => {
        const id = previous?.type === 'category' ? previous.parent.id : previous?.item?.id;
        return id && !result.portfolios.some((p) => p.id === id && p.role !== 'VIEWER' && !p.archived)
          ? undefined
          : previous;
      });
      if (id) select(id);
    } catch {
      if (next === revision.current) setError(ru.connectionError);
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
  const wasSettingsOpen = useRef(settingsOpen);
  useEffect(() => {
    const was = wasSettingsOpen.current;
    wasSettingsOpen.current = settingsOpen;
    if (was && !settingsOpen) {
      setLocalHints(new Set());
      void reload();
    }
  }, [settingsOpen]);
  const activeTimezone = useRef(timezone);
  useEffect(() => {
    if (!timezone || activeTimezone.current === timezone) return;
    activeTimezone.current = timezone;
    changeDate(today());
  }, [timezone]);
  const add = (
    <button
      className="new-portfolio"
      title={accountsRu.newPortfolio}
      aria-label={accountsRu.newPortfolio}
      onClick={() => {
        if (!leaveAccount()) return;
        if (settingsOpen) closeSettings?.();
        edit({ type: 'portfolio' });
      }}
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
        <path d="M12 11v5M9.5 13.5h5" />
      </svg>
      <span>{accountsRu.newPortfolio}</span>
    </button>
  );
  const selected = data?.portfolios.find((p) => p.id === current) ?? data?.portfolios[0];
  const account = selected?.accounts.find((a) => a.id === route?.id);
  useEffect(() => {
    if (route && !account) setRoute(undefined);
  }, [route, account]);
  const overview =
    current === 'analytics' || current === 'overview' || (!current && (data?.portfolios.length ?? 0) > 1);
  const bin = data ? <Bin trash={data.trash} reload={reload} /> : null;
  function visit(target: Destination, id: string) {
    if (!leaveAccount()) return;
    if (target === 'settings' || target === 'security' || target === 'telegram') {
      openSettings?.(target === 'settings' ? undefined : target);
      return;
    }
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
    closeSettings?.();
    setJump(undefined);
    requestDestination(target);
    resetJournal((n) => n + 1);
    select(target === 'capital' || target === 'credit' || target === 'plan' ? 'analytics' : id);
    setJournal(
      target === 'series' || target === 'history' || target === 'exchange'
        ? 'operations'
        : target === 'scenarios' || target === 'calendar'
          ? 'forecast'
          : undefined,
    );
  }
  function leaveSettings() {
    if (settingsOpen) closeSettings?.();
  }
  function sidebarSelect(id: string) {
    if (!leaveAccount()) return;
    leaveSettings();
    setHintTopic(undefined);
    setJump(undefined);
    setJournal(undefined);
    select(id);
  }
  function sidebarOpen(page: 'operations' | 'forecast') {
    if (!leaveAccount()) return;
    leaveSettings();
    setHintTopic(undefined);
    setJournal(page);
  }
  const startTour = useCallback(() => setTourOpen(true), []);
  const navigateTour = useCallback(
    (stepId: TourStepId) => {
      if (!data || !leaveAccount()) return;
      leaveSettings();
      setJump(undefined);
      if (stepId === 'overview') {
        setJournal(undefined);
        select('overview');
      } else if (stepId === 'calendar') {
        select(selected?.id ?? data.portfolios[0]?.id ?? 'overview');
        setJournal('forecast');
      } else if (stepId === 'accounts') {
        select(selected?.id ?? data.portfolios[0]?.id ?? 'overview');
        setJournal(undefined);
      } else if (stepId === 'analytics') {
        setJournal(undefined);
        select('analytics');
      }
    },
    [data, selected],
  );
  async function finishTour(status: 'completed' | 'skipped') {
    setTourOpen(false);
    try {
      await portfolioClient.intro({ action: 'tour', status });
    } catch {
      /* Тур не должен блокировать приложение при ошибке сохранения. */
    }
    void reload();
  }
  const navigation = {
    open: visit,
    pending,
    settingsAvailable: !!openSettings,
    complete: () => requestDestination(undefined),
  };
  const sidebarNavigate = {
    overview: () => sidebarSelect('overview'),
    analytics: () => sidebarSelect('analytics'),
    accounts: () => sidebarSelect(selected?.id ?? data?.portfolios[0]?.id ?? 'overview'),
    operations: () => sidebarOpen('operations'),
    forecast: () => sidebarOpen('forecast'),
  };
  const editorDialog = editor && (
    <Edit
      editor={editor}
      close={() => edit(undefined)}
      saved={(id) => {
        edit(undefined);
        void reload(id);
      }}
    />
  );
  if (settingsOpen)
    return (
      <NavigationContext value={navigation}>
        {data && selected ? (
          <PortfolioNavigation
            analytics={current === 'analytics'}
            active="settings"
            data={data}
            single={overview ? undefined : selected}
            date={loadedDate}
            select={sidebarSelect}
            open={sidebarOpen}
            reload={reload}
            createPortfolio={add}
            bin={bin}
            onLogout={onLogout}
          />
        ) : (
          <WorkspaceSidebar
            data={data}
            active="settings"
            navigate={sidebarNavigate}
            addOperation={undefined}
            combinedPressed={overview}
            onCombined={() => sidebarSelect('overview')}
            portfolioPressed={(id) => !overview && selected?.id === id}
            onPortfolio={sidebarSelect}
            createPortfolio={add}
            bin={bin}
            onLogout={onLogout}
          />
        )}
        <div id="workspace-content" tabIndex={-1} className="workspace-main">
          {settings}
        </div>
        {invite && <Accept token={invite} joined={reload} />}
        {editorDialog}
      </NavigationContext>
    );
  if (error)
    return (
      <div id="workspace-content" tabIndex={-1} className="workspace-main">
        <section className="sheet welcome">
          <p role="alert" className="error">
            {error}
          </p>
          <button onClick={() => reload()}>{ru.retry}</button>
        </section>
      </div>
    );
  if (!data)
    return (
      <div id="workspace-content" tabIndex={-1} className="workspace-main">
        <p role="status">{ru.wait}</p>
      </div>
    );
  const invited =
    selected &&
    selected.id === welcomeId &&
    !selected.archived &&
    selected.role !== 'OWNER' &&
    !journal &&
    current === welcomeId;
  const baseTopic: Exclude<Hint, 'disabled'> = journal ?? (current === 'analytics' ? 'analytics' : 'accounts');
  const topic = hintTopic ?? baseTopic;
  const hint = !offline &&
    !invite &&
    selected &&
    !selected.archived &&
    (journal || current !== 'overview') &&
    !invited && (
      <ContextHint key={topic} hint={topic} seen={data.seenHints ?? []} local={localHints} reload={reload} />
    );

  return (
    <NavigationContext value={navigation}>
      {!offline && !invite && (
        <div className="workspace-notices">
          {invited && <InvitedWelcome key={selected.id} item={selected} close={() => showWelcome(undefined)} />}
          <Introduction
            data={data}
            requested={!!introRequested}
            consume={consumeIntro}
            reload={reload}
            onHome={() => {
              if (!leaveAccount()) return;
              setJournal(undefined);
              select('overview');
            }}
            onTour={startTour}
            showCard={!journal && ((overview && current !== 'analytics') || !selected)}
          />
        </div>
      )}
      {selected && journal ? (
        <Journal
          hint={hint}
          key={journalKey}
          viewerId={viewerId}
          page={journal}
          changePage={setJournal}
          jump={jump}
          data={data}
          date={loadedDate}
          initial={overview ? '' : selected.id}
          exit={(id) => {
            select(id);
            setJournal(undefined);
            setJump(undefined);
          }}
          reload={reload}
          createPortfolio={add}
          bin={bin}
          period={working.period}
          applyPeriod={working.applyPeriod}
          resetPeriod={working.resetPeriod}
          onLogout={onLogout}
        />
      ) : selected ? (
        <>
          <PortfolioNavigation
            analytics={current === 'analytics'}
            data={data}
            single={overview ? undefined : selected}
            date={loadedDate}
            select={sidebarSelect}
            open={sidebarOpen}
            reload={reload}
            createPortfolio={add}
            bin={bin}
            onLogout={onLogout}
          />
          <div id="workspace-content" tabIndex={-1} className="workspace-main">
            {overview ? (
              <Overview
                hint={hint}
                analytics={current === 'analytics'}
                home={home}
                go={(target) => {
                  setJump(target);
                  setJournal(target.entry ? 'operations' : 'forecast');
                }}
                data={data}
                date={loadedDate}
                changeDate={changeDate}
                reload={reload}
                select={select}
                workingPeriod={working.period}
                applyWorkingPeriod={working.applyPeriod}
                resetWorkingPeriod={working.resetPeriod}
              />
            ) : (
              <>
                {route && account && (
                  <AccountPage
                    key={account.id + selected.role + selected.archived}
                    item={selected}
                    account={account}
                    all={data.portfolios}
                    date={loadedDate}
                    reload={() => reload()}
                    route={route}
                    close={closeAccount}
                    guard={guard}
                  />
                )}
                <div hidden={!!account}>
                  <Details
                    openAccount={(a, settings, section) => {
                      trigger.current =
                        document.activeElement instanceof HTMLElement ? document.activeElement : null;
                      setRoute({ id: a.id, settings, ...(section ? { section } : {}) });
                    }}
                    hint={hint}
                    key={selected.id + selected.role + selected.archived}
                    item={selected}
                    edit={edit}
                    reload={() => reload()}
                    date={loadedDate}
                    changeDate={changeDate}
                    all={data.portfolios}
                    onTopic={setHintTopic}
                  />
                </div>
              </>
            )}
          </div>
        </>
      ) : (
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
            <h1>{data.onboarded ? ru.empty : accountsRu.portfolioSetup}</h1>
            <p>{accountsRu.portfolioHint}</p>
            {add}
            {bin}
          </section>
        </div>
      )}
      {invite && <Accept token={invite} joined={reload} />}
      {editorDialog}
      {tourOpen && data && <Tour onNavigate={navigateTour} onFinish={(status) => void finishTour(status)} />}
    </NavigationContext>
  );
}
