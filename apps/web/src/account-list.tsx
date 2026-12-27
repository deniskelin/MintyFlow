import { useHomeContext } from './home-context';
import { ArrowUp, ArrowDown, Pin, PinOff, ListFilter } from 'lucide-react';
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
                  aria-label={(pinned ? t.unpin : t.pin) + ' ' + a.name}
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
                    aria-label={(by < 0 ? t.up : t.down) + ' ' + a.name}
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
  const { ordered, view, sections: allSections } = useView(item, date);
  const [type, setType] = useState('');
  const [flag, setFlag] = useState('');
  const [filters, toggleFilters] = useState(false);
  const filtered = ordered.filter(
    (a) =>
      (!type || a.typeId === type) &&
      (!flag ||
        (flag === 'excluded' ? !Object.values(a.flags).some(Boolean) : a.flags[flag as keyof typeof ru.flags])) &&
      (a.name + ' ' + types.get(a.typeId)).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const matches = filtered.filter((a) => query.trim() || !view.hidden.includes(group(a, date)));

  const visible = new Set(matches);
  const sections = allSections
    .map(({ key, accounts }) => ({ key, accounts: accounts.filter((a) => visible.has(a)) }))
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
        <div className="account-query">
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
          <button
            className="plain"
            aria-expanded={filters}
            aria-label={t.filter}
            onClick={() => toggleFilters(!filters)}
          >
            <ListFilter size={20} />
            {(flag || type) && ' •'}
          </button>
        </div>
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
              search('');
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
