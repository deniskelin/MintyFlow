import { useState } from 'react';
import { Settings, ChevronRight } from 'lucide-react';
import type { Account, Portfolio } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import { ru } from './ru';
import { Dialog, rubles } from './finance';
import { ItemIcon } from './icon-picker';
import { details, OperationForm, type Draft } from './journal';
import './account-list.css';

const t = accountsRu.accountList;
const groups = ['everyday', 'savings', 'debts', 'other', 'future', 'archive'] as const;
function group(a: Account, date: string) {
  if (a.archivedOn && a.archivedOn <= date) return 'archive';
  if (a.opening > date) return 'future';
  switch (a.base) {
    case 'DEBIT':
    case 'CASH':
      return 'everyday';
    case 'SAVINGS':
    case 'DEPOSIT':
      return 'savings';
    case 'CREDIT':
    case 'LOAN':
      return 'debts';
    case 'BROKERAGE':
    case 'OTHER':
    case 'RECEIVABLE':
      return 'other';
  }
}
function amount(a: Account) {
  return ['LOAN', 'CREDIT'].includes(a.base) && BigInt(a.balance) < 0
    ? t.debt + ' ' + rubles(String(-BigInt(a.balance)))
    : rubles(a.balance);
}
type Props = {
  item: Portfolio;
  all: Portfolio[];
  date: string;
  compact: boolean;
  reload: () => void;
  configure: (a: Account, reconcile: boolean) => void;
};
export function AccountList({ item, all, date, compact, reload, configure }: Props) {
  const [query, search] = useState('');
  const [id, select] = useState<string>();
  const [popup, show] = useState(false);
  const [draft, edit] = useState<Draft>();
  const [limit, more] = useState(3);
  const editable = item.role !== 'VIEWER' && !item.archived;
  const types = new Map(item.types.map((type) => [type.id, type.name || accountsRu.bases[type.base]]));
  const matches = item.accounts.filter((a) =>
    (a.name + ' ' + types.get(a.typeId)).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const sections = groups
    .map((key) => ({ key, accounts: matches.filter((a) => group(a, date) === key) }))
    .filter((s) => s.accounts.length);
  const selected = matches.find((a) => a.id === id) ?? sections[0]?.accounts[0];
  function open(a: Account) {
    select(a.id);
    more(3);
    show(compact || window.matchMedia('(max-width: 1099px)').matches);
  }
  function settings(a: Account, reconcile = false) {
    show(false);
    configure(a, reconcile);
  }
  function row(a: Account) {
    const status =
      a.archivedOn && a.archivedOn <= date
        ? ru.archivedPortfolio
        : a.opening > date
          ? accountsRu.futureAccount
          : undefined;
    return (
      <div key={a.id} className="account-line">
        <button className="plain account-row" aria-pressed={selected === a} onClick={() => open(a)}>
          {!compact && <ItemIcon item={a} />}
          <span>
            {a.name}
            <small>
              {types.get(a.typeId)}
              {status && ' · ' + status}
            </small>
          </span>
          <strong>{amount(a)}</strong>
        </button>
        {editable && (
          <button
            className="plain account-config"
            aria-label={t.settings + ' · ' + a.name}
            title={t.settings}
            onClick={() => settings(a)}
          >
            <Settings size={18} />
          </button>
        )}
      </div>
    );
  }
  function panel(a: Account) {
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
      show(false);
      edit({ portfolioId: item.id, accountId: a.id, action });
    }
    return (
      <div className="account-inspector">
        <div className="line">
          <h3>
            <ItemIcon item={a} /> {a.name}
          </h3>
          {editable && (
            <button className="plain" onClick={() => settings(a)}>
              {t.settings}
            </button>
          )}
        </div>
        <small>
          {types.get(a.typeId)} · {date.split('-').reverse().join('.')}
        </small>
        <strong className="account-sum">{amount(a)}</strong>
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
            <button className="secondary" onClick={() => settings(a, true)}>
              {t.reconcile}
            </button>
          </div>
        )}
        <h4>{t.latest}</h4>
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
        <h4>{t.rules}</h4>
        <p>
          {(Object.keys(ru.flags) as (keyof typeof ru.flags)[])
            .filter((k) => a.flags[k])
            .map((k) => ru.flags[k])
            .join(' · ') || accountsRu.excluded}
        </p>
      </div>
    );
  }
  return (
    <div className={'account-browser' + (compact ? ' compact-list' : '')}>
      <div>
        <input
          type="search"
          aria-label={t.search}
          placeholder={t.search}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            more(3);
          }}
        />
        {!matches.length && <p>{t.empty}</p>}
        {sections.map(({ key, accounts }) =>
          compact && key !== 'archive' ? (
            accounts.map(row)
          ) : (
            <details className="account-cluster" key={key} open={key !== 'archive' || !!query.trim()}>
              <summary>
                <ChevronRight size={16} /> {t[key]} · {accounts.length}
              </summary>
              {accounts.map(row)}
            </details>
          ),
        )}
      </div>
      {!compact && selected && <aside>{panel(selected)}</aside>}
      {popup && selected && (
        <Dialog title={t.details} close={() => show(false)} mobile="sheet">
          {panel(selected)}
        </Dialog>
      )}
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
