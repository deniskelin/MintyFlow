import { useState, useLayoutEffect, useRef, type ComponentProps } from 'react';
import type { Account, Portfolio } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import { ru } from './ru';
import { rubles } from './finance';
import { ItemIcon } from './icon-picker';
import { details, OperationForm, type Draft } from './journal';
import { AccountSettings } from './account-settings';
import { sections } from './card-menu';
import { productLabels } from './account-product';
import { accountAmount } from './account-list';
import { accountAppearance, accountTabFocusTarget } from './account-shared';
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
  return (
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

export function accountSettingsAvailable(account: Account, item: Portfolio): boolean {
  const selected = item.types.find((type) => type.id === account.typeId);
  return item.role !== 'VIEWER' && !item.archived && !!selected;
}

export function accountSectionAvailable(account: Account, item: Portfolio, section: string): section is Section {
  if (!accountSettingsAvailable(account, item)) return false;
  if (account.archivedOn) return section === 'archive';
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
  navigate,
  ...props
}: Props & {
  route: AccountRoute;
  navigate: (href: string) => void;
}) {
  const { account, item, date, reload } = props;
  const selected = item.types.find((type) => type.id === account.typeId);
  const editable = accountSettingsAvailable(account, item);
  const initial =
    route.section && accountSectionAvailable(account, item, route.section) ? route.section : undefined;
  const tab = route.settings && editable ? 'settings' : 'overview';
  const heading = useRef<HTMLHeadingElement>(null);
  const lastTab = useRef(tab);
  const keepTabFocus = useRef(false);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [account.id]);
  useLayoutEffect(() => {
    if (lastTab.current === tab) return;
    lastTab.current = tab;
    const target = accountTabFocusTarget(tab, keepTabFocus.current);
    keepTabFocus.current = false;
    if (target === 'tab') {
      document.getElementById('account-tab-' + tab)?.focus();
    } else if (target === 'overview-heading') {
      heading.current?.focus({ preventScroll: true });
    } else {
      document
        .getElementById('account-pane-settings')
        ?.querySelector<HTMLElement>('.account-settings-content h2')
        ?.focus({ preventScroll: true });
    }
    window.scrollTo(0, 0);
  }, [tab]);
  function change(next: 'overview' | 'settings', target?: Section) {
    const base = `/accounts/${item.id}/${account.id}`;
    const href = next === 'overview' ? base : `${base}/settings${target && target !== 'main' ? `/${target}` : ''}`;
    navigate(href);
  }
  return (
    <section className="detail account-page" aria-labelledby="account-title">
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
                onClick={() => {
                  keepTabFocus.current = false;
                  change(key);
                }}
                onKeyDown={(e) => {
                  if (!editable || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
                  e.preventDefault();
                  const next =
                    e.key === 'Home'
                      ? 'overview'
                      : e.key === 'End'
                        ? 'settings'
                        : tab === 'overview'
                          ? 'settings'
                          : 'overview';
                  if (next === tab) return;
                  keepTabFocus.current = true;
                  change(next);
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
        {tab === 'overview' && <AccountOverview {...props} reconcile={() => change('settings', 'balance')} />}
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
            <AccountSettings
              {...{ account, item, selected: selected!, date, reload, initial }}
              close={() => navigate(`/accounts/${item.id}`)}
              onSelectSection={(section) =>
                navigate(
                  `/accounts/${item.id}/${account.id}/settings${section && section !== 'main' ? `/${section}` : ''}`,
                )
              }
            />
          )}
        </div>
      )}
    </section>
  );
}
