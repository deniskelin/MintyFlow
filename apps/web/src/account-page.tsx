import { useState, useLayoutEffect, useRef, useCallback, type ComponentProps } from 'react';
import { CurrencyPanel } from './currency-panel';
import { ArrowLeft } from 'lucide-react';
import type { Account, Portfolio } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import { ru } from './ru';
import { rubles } from './finance';
import { ItemIcon } from './icon-picker';
import { details, OperationForm, type Draft } from './journal';
import { AccountSettings } from './account-settings';
import { sections } from './card-menu';
import { productLabels } from './account-product';
import { AccountLeaveContext, type AccountGuard } from './account-leave-guard';
import { accountAmount } from './account-list';
import { accountAppearance } from './account-shared';
import './account-page.css';

const t = accountsRu.accountList;
const labels = accountsRu.accountPage;
type Props = {
  account: Account;
  item: Portfolio;
  all: Portfolio[];
  date: string;
  reload: () => void;
};
function AccountOverview({ account: a, item, all, date, reload, reconcile }: Props & { reconcile: () => void }) {
  const [draft, edit] = useState<Draft>();
  const [limit, more] = useState(3);
  const editable = item.role !== 'VIEWER' && !item.archived;
  const active = editable && !a.archivedOn && a.opening <= date;
  const entries = item.rows
    .filter(
      (r) =>
        r.actual &&
        !r.cancelled &&
        r.date <= date &&
        (r.accountId === a.id || r.parts.some((p) => p.accountId === a.id)),
    )
    .sort((x, y) => y.date.localeCompare(x.date));
  function start(action: 'EXPENSE' | 'transfer') {
    edit({ portfolioId: item.id, accountId: a.id, action });
  }
  return a.fx ? (
    <CurrencyPanel account={a} item={item} date={date} reload={reload} />
  ) : (
    <div className="sheet account-inspector">
      {active && (
        <div className="account-tools">
          {!['BROKERAGE', 'LOAN', 'RECEIVABLE'].includes(a.base) && (
            <button className="secondary" onClick={() => start('EXPENSE')}>
              {t.add}
            </button>
          )}
          {a.base !== 'BROKERAGE' && (
            <button className="secondary" onClick={() => start('transfer')}>
              {t.transfer}
            </button>
          )}
          <button className="secondary" onClick={reconcile}>
            {t.reconcile}
          </button>
        </div>
      )}
      <h2>{t.latest}</h2>
      {!entries.length && <p>{t.noRows}</p>}
      {entries.slice(0, limit).map((r) => {
        const parts = r.parts.filter((p) => p.accountId === a.id);
        const delta = parts.length ? String(parts.reduce((sum, p) => sum + BigInt(p.delta), 0n)) : r.delta;
        return (
          <div className="account-posting" key={r.id}>
            <span>
              {details(r, item).title}
              <small>{r.date.split('-').reverse().join('.')}</small>
            </span>
            <strong>{rubles(delta)}</strong>
          </div>
        );
      })}
      {entries.length > limit && (
        <button className="plain" onClick={() => more(limit + 10)}>
          {t.more}
        </button>
      )}
      <h2>{t.rules}</h2>
      <p>
        {(Object.keys(ru.flags) as (keyof typeof ru.flags)[])
          .filter((k) => a.flags[k])
          .map((k) => ru.flags[k])
          .join(' · ') || accountsRu.excluded}
      </p>
      {editable && draft && (
        <OperationForm
          draft={draft}
          portfolios={[item]}
          all={all}
          date={date}
          copy={(seed) => edit({ ...draft, seed })}
          close={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            reload();
          }}
        />
      )}
    </div>
  );
}

export type AccountRoute = {
  id: string;
  settings: boolean;
  section?: string;
};
type Section = NonNullable<ComponentProps<typeof AccountSettings>['initial']>;
function available(section: string, account: Account, item: Portfolio): section is Section {
  if (account.archivedOn) return section === 'archive';
  if (account.fx && (section === 'product' || section === 'balance')) return false;
  switch (section) {
    case 'main':
    case 'rules':
    case 'forecast':
    case 'balance':
    case 'archive':
      return true;
    case 'product':
      return !!productLabels[account.base];
    case 'loan':
      return account.base === 'LOAN' || account.base === 'RECEIVABLE';
    case 'statement':
      return item.credits.some((report) => report.id === account.id);
    default:
      return account.base === 'CREDIT' && Object.hasOwn(sections, section);
  }
}

export function AccountPage({
  route,
  guard,
  close,
  changeRoute,
  ...props
}: Props & {
  route: AccountRoute;
  guard: AccountGuard;
  close: () => void | Promise<void>;
  changeRoute: (route: AccountRoute) => void;
}) {
  const { account, item, date, reload } = props;
  const selected = item.types.find((type) => type.id === account.typeId);
  const editable = item.role !== 'VIEWER' && !item.archived && !!selected;
  const [settings, setSettings] = useState(route.settings && editable);
  const [section, setSection] = useState(route.section);
  const initial = section && available(section, account, item) ? section : undefined;
  const tab = settings && editable ? 'settings' : 'overview';
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [account.id]);
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const updateSection = useCallback(
    (value: string | undefined) => {
      if (sectionRef.current === value) return;
      sectionRef.current = value;
      setSection(value);
      changeRoute({
        id: account.id,
        settings: true,
        ...(value ? { section: value } : {}),
      });
    },
    [account.id, changeRoute],
  );
  async function backToList() {
    if (guard.current && !(await guard.current())) return;
    await close();
  }
  async function change(next: 'overview' | 'settings', target?: Section) {
    if (next === tab) return;
    if (guard.current && !(await guard.current())) return;
    setSection(target);
    setSettings(next === 'settings');
    changeRoute({
      id: account.id,
      settings: next === 'settings',
      ...(next === 'settings' && target ? { section: target } : {}),
    });
    document.getElementById('account-tab-' + next)?.focus();
    window.scrollTo(0, 0);
  }
  return (
    <section className="detail account-page" aria-labelledby="account-title">
      <nav className="account-navigation" aria-label={labels.trail}>
        <button className="plain account-return" onClick={() => void backToList()}>
          <ArrowLeft size={18} />
          {labels.back}
        </button>
        <span className="account-crumbs" aria-label={labels.trail}>
          <button type="button" className="plain" onClick={() => void backToList()}>
            {labels.accounts}
          </button>
          <span aria-hidden="true">/</span>
          <span>{item.name}</span>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{account.name}</span>
        </span>
      </nav>
      <div className="portfolio-heading line">
        <div>
          <h1 id="account-title" tabIndex={-1} ref={heading}>
            <span
              className="account-badge"
              style={
                {
                  color: accountAppearance(account).color,
                  '--account-color': accountAppearance(account).color,
                } as React.CSSProperties
              }
            >
              <ItemIcon item={accountAppearance(account)} />
            </span>{' '}
            {account.name}
          </h1>
          <small>
            {item.name} · {selected?.name || accountsRu.bases[account.base]} · {date.split('-').reverse().join('.')}
            {account.archivedOn && account.archivedOn <= date
              ? ' · ' + ru.archivedPortfolio
              : account.opening > date
                ? ' · ' + accountsRu.futureAccount
                : null}
          </small>
        </div>
        <strong className="account-sum">{accountAmount(account)}</strong>
      </div>
      <div role="tablist" aria-label={labels.tabs} className="portfolio-tabs">
        {(['overview', 'settings'] as const).map(
          (key) =>
            (key === 'overview' || editable) && (
              <button
                key={key}
                className="plain"
                id={'account-tab-' + key}
                role="tab"
                aria-selected={tab === key}
                aria-controls={'account-pane-' + key}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => void change(key)}
                onKeyDown={(e) => {
                  if (!editable || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
                  e.preventDefault();
                  void change(
                    e.key === 'Home'
                      ? 'overview'
                      : e.key === 'End'
                        ? 'settings'
                        : tab === 'overview'
                          ? 'settings'
                          : 'overview',
                  );
                }}
              >
                {labels[key]}
              </button>
            ),
        )}
      </div>
      <div
        className="portfolio-pane"
        role="tabpanel"
        id="account-pane-overview"
        aria-labelledby="account-tab-overview"
        hidden={tab !== 'overview'}
      >
        {tab === 'overview' && <AccountOverview {...props} reconcile={() => void change('settings', 'balance')} />}
      </div>
      {editable && (
        <div
          className="portfolio-pane"
          role="tabpanel"
          id="account-pane-settings"
          aria-labelledby="account-tab-settings"
          hidden={tab !== 'settings'}
        >
          {tab === 'settings' && (
            <AccountLeaveContext value={{ guard, setSection: updateSection }}>
              <AccountSettings
                {...{ account, item, selected, date, reload, initial }}
                close={() => {
                  void close();
                }}
              />
            </AccountLeaveContext>
          )}
        </div>
      )}
    </section>
  );
}
