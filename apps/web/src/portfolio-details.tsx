import type { FinancialTarget } from './notification-feed';
import { portfolioOpenBills } from './card-summary';
import { CalendarClock, ChevronDown, ChevronRight, Settings } from 'lucide-react';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Accounts, Metrics } from './accounts';
import { SectionHeader, portfolioSections, today, type Account, type PortfolioSectionKey } from './account-shared';
import { Icon } from './ui';
import { CreditCards } from './credit';
import { Envelopes } from './envelopes';
import { Goals } from './goals';
import { FamilyContributions } from './family-contributions';
import { CalendarNotice } from './series';
import { DatePicker } from './date-picker';
import { ItemIcon } from './icon-picker';
import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { rubles } from './finance';
import type { Category, Hint, Portfolio } from '@mintyflow/contracts';
import type { Editor } from './workspace';
import { Sharing } from './sharing';
import { Lifecycle } from './overview';
import { useNavigation } from './navigation-context';
import { useAppRouter } from './routing/app-router';

export type PortfolioFocus = { portfolioId: string; accountId: string | undefined };

export function Details({
  financialTarget,
  focus,
  budgetMonth,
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
  financialTarget?: FinancialTarget | undefined;
  focus: PortfolioFocus | undefined;
  budgetMonth: string;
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
  const router = useAppRouter();
  function followLink(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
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
    router.navigate(href);
  }
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (focus?.portfolioId !== item.id) return;
    const row =
      focus.accountId &&
      heading.current?.closest('.detail')?.querySelector<HTMLElement>(`[data-account-id="${focus.accountId}"]`);
    const target = row && row.getClientRects().length ? row : heading.current;
    target?.focus({ preventScroll: true });
  }, [item.id, focus]);
  useEffect(() => {
    if (navigation.pending === 'members') {
      navigation.complete();
      if (item.role !== 'OWNER' || item.archived) heading.current?.focus();
      return;
    }
    if (navigation.pending !== 'calendarNotice') return;
    const selector = '.detail .calendar-notice';
    const element = document.querySelector<HTMLElement>(selector);
    if (element) {
      navigation.complete();
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'start' });
    }
  }, [navigation.pending]);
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

  const [selection, setSelection] = useState<typeof financialTarget>();
  const selectedMonth = selection?.kind === 'budget' ? selection.month : budgetMonth;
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
  // До отрисовки кадра с фокусом открываем вкладку и монтируем конверты выбранного месяца.
  useLayoutEffect(() => {
    const pending = navigation.pending;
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
    setSelection(financialTarget);
    reveal(key, () => {
      navigation.complete();
      if (financialTarget?.kind === 'budget') {
        const { categoryId, month } = financialTarget;
        const envelope = item.envelopes.find(
          (e) => e.categoryId === categoryId && e.month <= month && (e.deadline ?? e.month) >= month,
        );
        if (envelope) document.getElementById('envelope-' + envelope.id)?.focus();
      }
    });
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
            <h1 ref={heading} tabIndex={-1}>
              <ItemIcon item={item} badge />
              {item.name}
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
                    <ItemIcon item={portfolio} badge />
                    <span>
                      {portfolio.name}
                      <small>{portfolio.archived ? ru.archivedPortfolio : ru.roles[portfolio.role]}</small>
                    </span>
                  </button>
                ))}
                <a
                  className="secondary"
                  href="/accounts/new"
                  onClick={(event) => {
                    event.currentTarget.closest('details')?.removeAttribute('open');
                    followLink(event, '/accounts/new');
                  }}
                >
                  {accountsRu.newPortfolio}
                </a>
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
          {!item.archived && (
            <Sharing
              requested={navigation.pending === 'members'}
              item={item}
              reload={reload}
              onOpen={() => onTopic?.('family')}
            />
          )}
          {canEdit && (
            <a
              className="secondary portfolio-short"
              href={`/accounts/${item.id}/settings`}
              aria-label={accountsRu.settings}
              title={accountsRu.settings}
              onClick={(event) => followLink(event, `/accounts/${item.id}/settings`)}
            >
              <Settings size={18} aria-hidden="true" />
              <span>{accountsRu.settings}</span>
            </a>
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
          editItem={edit}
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
        <Envelopes
          key={item.id + selectedMonth}
          initialMonth={selectedMonth}
          item={item}
          reload={reload}
          open={isOpen('envelopes')}
          onToggle={() => toggle('envelopes')}
        />
        <Goals
          target={selection?.kind === 'goal' ? selection : undefined}
          item={item}
          reload={reload}
          open={isOpen('goals')}
          onToggle={() => toggle('goals')}
        />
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
