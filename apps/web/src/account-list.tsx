import { rateAt } from '@mintyflow/core';
import { displayRate } from './currency-ru';
import { useHomeContext } from './home-context';
import { ArrowUp, ArrowDown, Pin, PinOff, Settings, ChevronRight, X } from 'lucide-react';
import type { Account, Portfolio } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import { ru } from './ru';
import { rubles } from './finance';
import { ItemIcon } from './icon-picker';
import { accountAppearance, accountLabel, bankPrefix } from './account-shared';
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
export function accountAmount(a: Account) {
  return ['LOAN', 'CREDIT'].includes(a.base) && BigInt(a.balance) < 0
    ? t.debt + ' ' + rubles(String(-BigInt(a.balance)))
    : rubles(a.balance);
}
function useView(item: Portfolio, date: string) {
  const { preferences, patchPreferences } = useHomeContext();
  const views = preferences.accountViews ?? {};
  const view = views[item.id] ?? { order: [], pinned: [], hidden: [], grouped: true };
  const rank = new Map(view.order.map((id, i) => [id, i]));
  const ordered = [...item.accounts].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  function update(change: Partial<typeof view>) {
    patchPreferences({ accountViews: { ...views, [item.id]: { ...view, ...change } } });
  }
  const pins = new Set(view.pinned);
  const flat = preferences.compactAccounts || !view.grouped;
  function section(a: Account) {
    const key = group(a, date);
    if (key === 'archive' || key === 'future') return key;
    if (pins.has(a.id)) return 'pinned';
    return flat ? 'flat' : key;
  }

  const keys = ['pinned', 'flat', ...groups] as const;
  const sections = keys
    .map((key) => ({ key, accounts: ordered.filter((a) => section(a) === key) }))
    .filter((s) => s.accounts.length);
  return { ordered, view, update, sections };
}
export function AccountOrder({ item, date }: { item: Portfolio; date: string }) {
  const { sections, view, update } = useView(item, date);
  const ordered = sections.flatMap((s) => s.accounts);
  function move(account: Account, by: number) {
    const i = ordered.indexOf(account);
    const order = ordered.map((a) => a.id);
    const [id] = order.splice(i, 1);
    if (id) {
      order.splice(i + by, 0, id);
      update({ order });
    }
  }
  return (
    <div className="account-order">
      <p>{t.personal}</p>
      <label className="toggle">
        <input type="checkbox" checked={view.grouped} onChange={() => update({ grouped: !view.grouped })} />
        {t.groupBy}
      </label>
      <h3>{t.visible}</h3>
      {groups.map((key) => (
        <label key={key} className="toggle">
          <input
            type="checkbox"
            checked={!view.hidden.includes(key)}
            onChange={() =>
              update({
                hidden: view.hidden.includes(key) ? view.hidden.filter((k) => k !== key) : [...view.hidden, key],
              })
            }
          />
          {t[key]}
        </label>
      ))}
      <h3>{t.order}</h3>
      <small>{t.orderHint}</small>
      {sections.map(({ key, accounts }) => (
        <div key={key}>
          {key !== 'flat' && <h4>{t[key]}</h4>}
          {accounts.map((a, position) => {
            const pinned = view.pinned.includes(a.id);
            return (
              <div className="order-item" key={a.id}>
                <span>
                  {a.name}
                  <small>{t[group(a, date)]}</small>
                </span>
                <button
                  className="plain"
                  aria-label={(pinned ? t.unpin : t.pin) + ' ' + accountLabel(a)}
                  disabled={key === 'archive' || key === 'future'}
                  aria-pressed={pinned}
                  onClick={() =>
                    update({ pinned: pinned ? view.pinned.filter((id) => id !== a.id) : [...view.pinned, a.id] })
                  }
                >
                  {pinned ? <PinOff size={17} /> : <Pin size={17} />}
                </button>
                {[-1, 1].map((by) => (
                  <button
                    className="plain"
                    key={by}
                    aria-label={(by < 0 ? t.up : t.down) + ' ' + accountLabel(a)}
                    disabled={!accounts[position + by]}
                    onClick={() => move(a, by)}
                  >
                    {by < 0 ? <ArrowUp size={17} /> : <ArrowDown size={17} />}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ))}
      <button className="plain" onClick={() => update({ order: [], pinned: [], hidden: [], grouped: true })}>
        {t.reset}
      </button>
    </div>
  );
}
type SearchState = {
  query: string;
  setQuery: (value: string) => void;
  searchOpen: boolean;
  setSearchOpen: (value: boolean) => void;
  type: string;
  setType: (value: string) => void;
  flag: string;
  setFlag: (value: string) => void;
  filters: boolean;
  setFilters: (value: boolean) => void;
};
type Props = {
  item: Portfolio;
  date: string;
  compact: boolean;
  openAccount: (account: Account, settings: boolean) => void;
  search: SearchState;
};
export function AccountList({ item, date, compact, openAccount, search: state }: Props) {
  const { query, setQuery, searchOpen, setSearchOpen, type, setType, flag, setFlag, filters } = state;
  const editable = item.role !== 'VIEWER' && !item.archived;
  const types = new Map(item.types.map((type) => [type.id, type.name || accountsRu.bases[type.base]]));
  const { ordered, view, sections: allSections } = useView(item, date);
  const filtered = ordered.filter(
    (a) =>
      (!type || a.typeId === type) &&
      (!flag ||
        (flag === 'excluded' ? !Object.values(a.flags).some(Boolean) : a.flags[flag as keyof typeof ru.flags])) &&
      (accountLabel(a) + ' ' + types.get(a.typeId)).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const matches = filtered.filter((a) => query.trim() || !view.hidden.includes(group(a, date)));

  const visible = new Set(matches);
  const sections = allSections
    .map(({ key, accounts }) => ({ key, accounts: accounts.filter((a) => visible.has(a)) }))
    .filter((s) => s.accounts.length);
  function row(a: Account) {
    const status =
      a.archivedOn && a.archivedOn <= date
        ? ru.archivedPortfolio
        : a.opening > date
          ? accountsRu.futureAccount
          : undefined;
    const rate = a.fx && rateAt(a.fx.rates, a.currency, date);
    const appearance = accountAppearance(a);
    return (
      <div key={a.id} className="account-line">
        <button className="plain account-row" data-account-id={a.id} onClick={() => openAccount(a, false)}>
          {!compact && (
            <span
              className="account-badge"
              style={{ color: appearance.color, '--account-color': appearance.color } as React.CSSProperties}
            >
              <ItemIcon item={appearance} />
            </span>
          )}
          <span>
            {a.name}
            <small>
              {bankPrefix(a)}
              {types.get(a.typeId)}
              {rate && ' · ' + a.currency + ' × ' + displayRate(rate.micros) + ' ₽ · ' + rate.date}
              {status && ' · ' + status}
            </small>
          </span>
          <strong>{accountAmount(a)}</strong>
        </button>
        {editable && (
          <button
            className="plain account-config"
            aria-label={t.settings + ' · ' + accountLabel(a)}
            title={t.settings}
            onClick={() => openAccount(a, true)}
          >
            <Settings size={18} />
          </button>
        )}
      </div>
    );
  }
  return (
    <div className={'account-browser' + (compact ? ' compact-list' : '')}>
      <div>
        {searchOpen && (
          <div className="account-query">
            <input
              type="search"
              autoFocus
              aria-label={t.search}
              placeholder={t.search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="plain"
              aria-label={ru.close}
              title={ru.close}
              onClick={() => {
                setQuery('');
                setSearchOpen(false);
              }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        )}
        {filters && (
          <div className="account-filter">
            <select aria-label={t.all} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">{t.all}</option>
              {[...types].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select aria-label={t.any} value={flag} onChange={(e) => setFlag(e.target.value)}>
              <option value="">{t.any}</option>
              {Object.entries(ru.flags).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
              <option value="excluded">{accountsRu.excluded}</option>
            </select>
          </div>
        )}
        {(flag || type || query) && (
          <button
            className="plain"
            onClick={() => {
              setType('');
              setFlag('');
              setQuery('');
            }}
          >
            {t.clear}
          </button>
        )}
        {filtered.length > matches.length && (
          <small>
            {t.hidden} · {filtered.length - matches.length}
          </small>
        )}
        {!matches.length && <p>{t.empty}</p>}
        {sections.map(({ key, accounts }) =>
          key === 'flat' ? (
            accounts.map(row)
          ) : (
            <details
              className="account-cluster"
              key={key}
              open={key !== 'archive' || !!query.trim() || !!type || !!flag}
            >
              <summary>
                <ChevronRight size={16} /> {t[key]} · {accounts.length}
              </summary>
              {accounts.map(row)}
            </details>
          ),
        )}
      </div>
    </div>
  );
}
