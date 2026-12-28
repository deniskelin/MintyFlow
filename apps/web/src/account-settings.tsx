import { IconPicker, useAppearance } from './icon-picker';
import { AccountGroup } from './account-group';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { useState, useRef, type FormEvent } from 'react';
import { kopecks, rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { DatePicker } from './date-picker';
import { MoneyInput } from './money-input';
import type { Account, AccountType } from './account-shared';
import type { Portfolio } from './workspace';
import { CreditModeChoices, RuleFields, ForecastFields } from './account-rules';
import { ProductFields, productLabels, productSummary, readProduct } from './account-product';
import { cardSections, sections, type Section } from './card-menu';
import { Settings } from './credit';
import { Bank } from './bank';
import { ManualLoans } from './manual-loans';
import { ArchiveAccount, Reconcile } from './reconcile';
import { accountsRu as text } from './accounts-ru';
import { ru } from './ru';
import './account-settings.css';

import { useConfirm } from './confirm';
import { AccountFormContext, useAccountBusy } from './account-form';
import { useAccountLeaveGuard } from './account-leave-guard';

const copy = text.settingsPage;
export type AccountSettingsSection =
  Section | 'main' | 'rules' | 'forecast' | 'product' | 'archive' | 'balance' | 'loan' | 'statement';
type Props = {
  account: Account;
  item: Portfolio;
  selected: AccountType;
  date: string;
  reload: () => void;
  close: () => void;
  initial?: AccountSettingsSection | undefined;
};
type Entry = { key: AccountSettingsSection; title: string; hint: string; value?: string | undefined };
type Group = { title: string; entries: Entry[] };

function contents({ account, selected, item }: Props): Group[] {
  const base = selected.base;
  const archive: Entry = {
    key: 'archive',
    title: account.archivedOn ? text.restoreAccount : text.archiveAccount,
    hint: account.archivedOn ? copy.restoreHint : copy.archiveHint,
    value: account.name + ' · ' + rubles(account.balance),
  };
  if (account.archivedOn) return [{ title: text.accountList.management, entries: [archive] }];
  const groups: Group[] = [
    {
      title: copy.basic,
      entries: [
        { key: 'main', title: text.accountList.main, hint: copy.hints[base] },
        {
          key: 'rules',
          title: text.rules,
          hint: copy.rulesHint,
          value:
            (Object.keys(ru.flags) as (keyof typeof ru.flags)[])
              .filter((key) => account.flags[key])
              .map((key) => ru.flags[key])
              .join(' · ') || text.excluded,
        },
        { key: 'forecast', title: copy.forecast, hint: copy.forecastHint },
      ],
    },
  ];
  const product = productLabels[base];
  if (product && !account.fx)
    groups.push({
      title: copy.terms,
      entries: [{ key: 'product', title: product, hint: copy.hints[base], value: productSummary(account) }],
    });
  if (base === 'LOAN' || base === 'RECEIVABLE')
    groups.push({
      title: copy.terms,
      entries: [{ key: 'loan', title: base === 'LOAN' ? copy.loan : copy.return, hint: copy.hints[base] }],
    });
  if (base === 'CREDIT') {
    const cards = cardSections(account);
    const planning: Section[] = ['planning', 'recurring', 'alerts'];
    groups.push(
      { title: copy.card, entries: cards.filter((e) => !planning.includes(e.key)) },
      { title: copy.planning, entries: cards.filter((e) => planning.includes(e.key)) },
    );
  }
  const entries: Entry[] = [];
  const report = item.credits.find((r) => r.id === account.id);
  if (report)
    entries.push({
      key: 'statement',
      title: copy.statement,
      hint: copy.statementHint,
      value: text.bankFields.debt + ' · ' + rubles(report.debt),
    });
  if (!account.fx)
    entries.push({
      key: 'balance',
      title: copy.reconcile,
      hint: copy.reconcileHint,
      value: rubles(account.balance),
    });
  entries.push(archive);
  groups.push({ title: text.accountList.management, entries });
  return groups;
}

export function AccountSettings(props: Props) {
  return <SettingsPage key={props.account.id} {...props} />;
}

function SettingsPage(props: Props) {
  const { account, item, date: today, reload, close, initial } = props;
  const date = today < account.opening ? account.opening : today;
  const groups = contents(props);
  const entries = groups.flatMap((g) => g.entries);
  const [selected, select] = useState<AccountSettingsSection>(initial ?? 'main');
  const active = entries.find((e) => e.key === selected) ?? entries[0]!;
  const [expanded, expand] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, wait] = useState(false);
  const [dirty, mark] = useState<Set<string>>(new Set());
  const [versions, reset] = useState<Record<string, number>>({});
  const [savedSection, showSaved] = useState<AccountSettingsSection>();
  const [card, selectCard] = useState<Section>(initial && initial in sections ? (initial as Section) : 'grace');
  const statementBlocked = offlineBlocked('reconcileCredit', !!offlineRuntimeSnapshot());
  const report = item.credits.find((r) => r.id === account.id);
  const confirm = useConfirm();
  const confirmLoss = () =>
    confirm({
      title: copy.unsavedTitle,
      message: copy.confirmLoss,
      confirmLabel: copy.leave,
      cancelLabel: copy.stay,
    });
  useAccountLeaveGuard(async () => !busy && (!dirty.size || (await confirmLoss())), active.key);
  if (item.archived || item.role === 'VIEWER') return <p role="status">{ru.denied}</p>;
  function formKey(key: AccountSettingsSection) {
    return key in sections && (key !== 'limit' || account.credit) ? 'card' : key;
  }
  const current = formKey(active.key);
  function go(next: AccountSettingsSection) {
    if (busy) return;
    if (formKey(next) === 'card') selectCard(next as Section);
    select(next);
    expand(false);
    showSaved(undefined);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  function render(key: string) {
    const visible = key === current;
    function touch() {
      showSaved(undefined);
      mark((prev) => (prev.has(key) ? prev : new Set([...prev, key])));
    }
    function clear() {
      mark((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      reset((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
    }
    function cancel() {
      void (async () => {
        if (dirty.has(key) && !(await confirmLoss())) return;
        clear();
        showSaved(undefined);
        if (account.archivedOn) close();
      })();
    }
    function saved() {
      clear();
      showSaved(active.key);
    }
    const common = { item, account, date, reload, close: saved, touch, cancel };
    function fields() {
      if (key === 'archive')
        return (
          <ArchiveAccount
            {...common}
            date={today}
            close={close}
            allowSubmit={async () => dirty.size <= Number(dirty.has('archive')) || (await confirmLoss())}
          />
        );
      if (key === 'balance') return <Reconcile {...common} />;
      if (key === 'statement' && report)
        return (
          <Bank
            card={account}
            item={item}
            report={report}
            reload={reload}
            navigation={{ close: saved, touch, cancel }}
          />
        );
      if (key === 'loan')
        return (
          <ManualLoans
            loans={[account]}
            item={item}
            date={date}
            reload={async () => {
              await Promise.resolve(reload());
              saved();
            }}
          />
        );
      if (key === 'card') return <Settings card={account} {...common} report={report} section={card} select={go} />;
      return <AccountFields {...props} date={date} section={key} saved={saved} touch={touch} cancel={cancel} />;
    }
    return (
      <div
        hidden={!visible}
        key={key + '-' + (versions[key] ?? 0)}
        onChangeCapture={key === 'main' ? undefined : touch}
      >
        {fields()}
      </div>
    );
  }
  const mounted = new Set([current, ...dirty]);
  return (
    <AccountFormContext.Provider value={wait}>
      <div className="account-settings">
        <div className="account-settings-layout">
          {!account.archivedOn && (
            <div className="account-settings-index">
              <button
                type="button"
                className="secondary account-settings-toggle"
                aria-expanded={expanded}
                onClick={() => expand(!expanded)}
              >
                {copy.contents}
                <span aria-hidden="true">{expanded ? '−' : '+'}</span>
              </button>
              <nav aria-label={text.editAccount} data-expanded={expanded}>
                {groups.map((group) => (
                  <AccountGroup key={group.title} title={group.title}>
                    {group.entries.map(({ key, title }) => {
                      const blocked = key === 'statement' && statementBlocked;
                      return (
                        <button
                          key={key}
                          type="button"
                          data-panel={key}
                          className="plain"
                          aria-current={key === active.key ? 'location' : undefined}
                          disabled={busy || blocked}
                          onClick={() => go(key)}
                        >
                          {title}
                          {blocked ? (
                            <small>{ru.offlineUnavailable}</small>
                          ) : dirty.has(formKey(key)) && (formKey(key) !== 'card' || key === card) ? (
                            <small>{copy.draft}</small>
                          ) : null}
                        </button>
                      );
                    })}
                  </AccountGroup>
                ))}
              </nav>
            </div>
          )}
          <section className="account-settings-content" aria-label={active.title} aria-busy={busy}>
            <h2 ref={heading} tabIndex={-1}>
              {active.title}
            </h2>
            <p>{active.hint}</p>
            {active.value && (
              <p className="account-current">
                {copy.current} · <strong>{active.value}</strong>
              </p>
            )}
            {current === 'card' && (
              <p>
                {!account.credit && copy.unset} {copy.cardHint}
              </p>
            )}
            {savedSection === active.key && (
              <p role="status" className="account-saved">
                {copy.saved}
              </p>
            )}
            {[...mounted].map(render)}
          </section>
        </div>
      </div>
    </AccountFormContext.Provider>
  );
}

function AccountFields({
  account,
  item,
  selected,
  date,
  reload,
  section,
  touch,
  cancel,
  saved,
}: Props & { section: string; touch: () => void; cancel: () => void; saved: () => void }) {
  const [name, rename] = useState(account.name);
  const [busy, wait] = useAccountBusy();
  const [error, fail] = useState('');
  const [limit, preview] = useState<string>();
  const saveBlocked = offlineBlocked('saveAccount', !!offlineRuntimeSnapshot());
  const appearance = useAppearance(account);
  const changed = name !== account.name || appearance.changed;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = Object.fromEntries(f) as Record<string, string>;
    const choice = (k: string) => (v[k] === 'inherit' ? null : v[k] === 'true');
    fail('');
    if (saveBlocked) {
      fail(ru.offlineUnavailable);
      return;
    }
    try {
      let patch: object;
      if (busy || (section === 'main' && (!changed || !name.trim()))) return;
      if (section === 'main') patch = { renameOnly: true, ...appearance.fields };
      else if (section === 'limit') {
        const value = kopecks(v.accountLimit ?? '');
        if (!limit) {
          preview(value);
          return;
        }
        patch = { edit: { section, value: limit, revision: account.creditRevision } };
      } else if (section === 'rules')
        patch = {
          edit: { section },
          free: choice('free'),
          savings: choice('savings'),
          net: choice('net'),
          creditMode: v.creditMode ?? 'OWN',
        };
      else if (section === 'forecast')
        patch = {
          edit: {
            section,
            overdueIncome: f.has('overdueIncome'),
            overdueExpense: f.has('overdueExpense'),
            forbidNegative: f.has('forbidNegative'),
          },
        };
      else patch = { edit: { section: 'product', value: readProduct(account, v) } };
      wait(true);
      await portfolioClient.saveAccount(item.id, account.id, {
        name: section === 'main' ? name : account.name,
        since: v.since ?? date,
        ...patch,
      });
      if (section === 'main') appearance.remember();
      await Promise.resolve(reload());
      saved();
    } catch (err) {
      fail((err as Error).message);
      wait(false);
    }
  }

  return (
    <form className="account-panel" onSubmit={save}>
      {section === 'main' && (
        <>
          <dl className="account-facts">
            <div>
              <dt>{copy.balance}</dt>
              <dd>{rubles(account.balance)}</dd>
            </div>
            <div>
              <dt>{copy.opening}</dt>
              <dd>{account.opening.split('-').reverse().join('.')}</dd>
            </div>
            <div>
              <dt>{copy.type}</dt>
              <dd>{selected.name || text.bases[selected.base]}</dd>
            </div>
          </dl>
          <label>
            {copy.name}
            <input
              name="name"
              required
              maxLength={80}
              value={name}
              onChange={(event) => {
                rename(event.target.value);
                touch();
              }}
            />
          </label>
          <IconPicker
            value={{
              ...appearance,
              choose: (id) => {
                appearance.choose(id);
                touch();
              },
              paint: (color) => {
                appearance.paint(color);
                touch();
              },
            }}
            label={text.accountIcon}
          />
        </>
      )}
      {section === 'rules' && (
        <>
          <RuleFields type={selected} account={account} />
          {selected.base === 'CREDIT' && <CreditModeChoices account={account} />}
          <label>
            {copy.since}
            <DatePicker
              name="since"
              min={account.opening}
              defaultValue={date}
              required
              ariaLabel={copy.since}
              onChange={touch}
            />
          </label>
        </>
      )}
      {section === 'forecast' && <ForecastFields account={account} />}
      {section === 'product' && <ProductFields account={account} date={date} changed={touch} />}
      {section === 'limit' && (
        <>
          <label hidden={!!limit}>
            {copy.limit}
            <MoneyInput name="accountLimit" required defaultValue={rubles(account.limit, false)} />
          </label>
          {limit && (
            <p role="status">
              {rubles(account.limit)} → {rubles(limit)}
            </p>
          )}
          <p>{copy.limitHint}</p>
        </>
      )}
      {saveBlocked && <p role="status">{ru.offlineUnavailable}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="account-buttons">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => (limit ? preview(undefined) : cancel())}
        >
          {limit ? copy.change : ru.cancel}
        </button>
        <button disabled={busy || saveBlocked || (section === 'main' && (!changed || !name.trim()))}>
          {section === 'limit' ? (limit ? copy.apply : copy.check) : ru.save}
        </button>
      </div>
    </form>
  );
}
