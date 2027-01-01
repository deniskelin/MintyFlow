import { totals as calculateTotals, kopeks as amountInKopeks, toDateOnly } from '@mintyflow/core';
import { currencyRu, rateInput } from './currency-ru';
import { AccountList, AccountOrder } from './account-list';
import { useHomeContext } from './home-context';
import { Ellipsis, Layers, Plus, Settings2, ChevronRight, Search, ListFilter, X } from 'lucide-react';
import { IconPicker, useAppearance } from './icon-picker';
import {
  BankDirectory,
  BankMenuButton,
  portfolioSections,
  SectionHeader,
  type Account,
  type AccountType,
  type PortfolioSectionKey,
} from './account-shared';
import { useAppRouter } from './routing/app-router';
import { FormSection } from './form-section';
import { useEffect, useState, type FormEvent } from 'react';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog, isAppearancePickerTarget, isFormDirty, kopecks, requestDialogClose, rubles } from './finance';
import { MoneyInput } from './money-input';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { portfolioClient } from './portfolio-client';
import type { Editor as WorkspaceEditor, Portfolio } from './workspace';
import { CreditModeChoices, RuleFields, ForecastFields } from './account-rules';
import { formValues } from './api';
import { DatePicker } from './date-picker';
import type { PortfolioTotals } from './contracts';
import './accounts.css';
type Flag = keyof typeof ru.flags;
type Totals = PortfolioTotals;
export interface AccountData {
  types: AccountType[];
  accounts: Account[];
  totals: Totals;
}
const flags = Object.keys(ru.flags) as Flag[];
const label = (type: AccountType) => (type.name ? type.icon + ' ' + type.name : accountsRu.bases[type.base]);
export { SectionHeader, portfolioSections };
export type { Account, AccountType, PortfolioSectionKey };
export function Metrics({ item, date }: { item: Portfolio; date: string }) {
  const { totals } = item;
  const [metric, show] = useState<Flag>();
  const included = metric
    ? item.accounts.filter((a) => a.flags[metric] && a.opening <= date && (!a.archivedOn || date < a.archivedOn))
    : [];
  const day = toDateOnly(date);
  const amounts = included.map(
    (a) =>
      calculateTotals(
        [
          {
            base: a.base,
            opening: toDateOnly(a.opening),
            balance: amountInKopeks(BigInt(a.balance)),
            limit: amountInKopeks(BigInt(a.limit)),
            typeRules: [],
            rules: [{ ...a.flags, since: day, ...(a.rule ? { creditMode: a.rule.creditMode } : {}) }],
          },
        ],
        day,
      )[metric ?? 'free'],
  );
  const residual = metric === 'free' ? BigInt(totals.free) - amounts.reduce<bigint>((s, n) => s + n, 0n) : 0n;
  return (
    <>
      <div className="metrics">
        {flags.map((key) => (
          <div key={key}>
            <button
              className="plain metric-link"
              aria-expanded={metric === key}
              aria-controls="metrics-detail"
              onClick={() => show(metric === key ? undefined : key)}
            >
              <span>
                {ru.flags[key]}
                <ChevronRight size={14} aria-hidden="true" />
              </span>
              <strong>{rubles(totals[key])}</strong>
            </button>
          </div>
        ))}
      </div>
      {metric && (
        <div className="metrics-detail" id="metrics-detail" role="region" aria-label={ru.flags[metric]}>
          <p>{accountsRu.accountList.included}</p>
          <ul>
            {included.map((a, i) => (
              <li className="metric-item" key={a.id}>
                <span>{a.name}</span>
                <b>{rubles(String(amounts[i]))}</b>
              </li>
            ))}
            {residual !== 0n && (
              <li className="metric-item">
                <span>{accountsRu.accountList.reserve}</span>
                <b>{rubles(String(residual))}</b>
              </li>
            )}
          </ul>
          <strong>
            {accountsRu.accountList.total} · {rubles(totals[metric])}
          </strong>
          {metric === 'free' && (
            <p className="metrics-note">
              {ru.minimum} · {rubles(item.minimum)}
            </p>
          )}
          {totals.borrowed !== '0' && (
            <p className="metrics-note">
              {accountsRu.borrowed} · {rubles(totals.borrowed)} · {accountsRu.available} ·{' '}
              {rubles(String(BigInt(totals.free) + BigInt(totals.borrowed)))}
            </p>
          )}
        </div>
      )}
    </>
  );
}
type Editor = { kind: 'account'; loan?: boolean } | { kind: 'type'; existing?: AccountType };
type Props = {
  item: Portfolio;
  all: Portfolio[];
  date: string;
  reload: () => void;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
};
function EditorForm({ item, all, date, reload, editor, close }: Props & { editor: Editor; close: () => void }) {
  const type = editor.kind === 'type' ? editor.existing : undefined;
  const appearance = useAppearance(undefined, false, 'account');
  const isAccount = editor.kind === 'account';
  const [fieldsDirty, setFieldsDirty] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const dirty = isAccount && isFormDirty(fieldsDirty, appearance.changed);
  const [copy, setCopy] = useState<AccountType>();

  const [typeId, setType] = useState(
    type?.id ??
      item.types.find((t) => t.base === (editor.kind === 'account' && editor.loan ? 'LOAN' : 'DEBIT') && !t.name)!
        .id,
  );
  const [currency, setCurrency] = useState('RUB');
  const selected = item.types.find((t) => t.id === typeId)!;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sources = all
    .filter((p) => p.id !== item.id)
    .flatMap((p) => p.types.filter((t) => t.name).map((t) => ({ portfolio: p.name, type: t })));
  const title = isAccount ? ru.addAccount : type ? label(type) : accountsRu.addType;
  const saveBlocked = offlineBlocked(isAccount ? 'saveAccount' : 'saveAccountType', !!offlineRuntimeSnapshot());
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saveBlocked) {
      setError(ru.offlineUnavailable);
      return;
    }
    const values = formValues(new FormData(e.currentTarget));
    setBusy(true);
    try {
      const rules = Object.fromEntries(
        flags.map((key) => [key, values[key] === 'inherit' ? null : values[key] === 'true']),
      );
      const settings = isAccount
        ? {
            typeId,
            overdueIncome: !!values.overdueIncome,
            overdueExpense: !!values.overdueExpense,
            forbidNegative: !!values.forbidNegative,
            ...{
              balance: kopecks(String(values.balance), true),
              limit: kopecks(String(values.limit ?? '0')),
              currency: values.currency ?? 'RUB',
              ...(values.rate ? { micros: rateInput(String(values.rate)) } : {}),
            },
          }
        : { base: selected.base };
      const input = { ...values, ...settings, ...rules };
      if (isAccount) {
        await portfolioClient.saveAccount(item.id, undefined, { ...input, ...appearance.fields });
        appearance.remember();
      } else await portfolioClient.saveAccountType(item.id, editor.existing?.id, input);
      close();
      reload();
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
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
          onSubmit={save}
        >
          <h2>{title}</h2>
          {!isAccount && !type && sources.length > 0 && (
            <label>
              {accountsRu.copyType}
              <select
                value={copy?.id ?? ''}
                onChange={(event) => {
                  const template = sources.find((s) => s.type.id === event.target.value)?.type;
                  setCopy(template);
                  if (template) setType(item.types.find((t) => t.base === template.base && !t.name)!.id);
                }}
              >
                <option value="">—</option>
                {sources.map((s) => (
                  <option key={s.type.id} value={s.type.id}>
                    {s.portfolio} · {label(s.type)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div key={copy?.id}>
            {!type && (
              <label>
                {isAccount ? accountsRu.accountName : accountsRu.typeName}
                <input name="name" required maxLength={80} defaultValue={copy?.name ?? ''} />
              </label>
            )}
            {isAccount && <IconPicker value={appearance} label={accountsRu.accountIcon} />}
            {!type && (
              <label>
                {isAccount ? accountsRu.accountType : accountsRu.baseType}
                <select name="typeId" value={typeId} onChange={(e) => setType(e.target.value)}>
                  {item.types
                    .filter((t) => isAccount || !t.name)
                    .map((t) => (
                      <option
                        key={t.id}
                        value={t.id}
                        disabled={currency !== 'RUB' && !['DEBIT', 'CASH', 'SAVINGS', 'BROKERAGE'].includes(t.base)}
                      >
                        {label(t)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {!isAccount && !type && (
              <div className="pin-row">
                <label>
                  {accountsRu.icon}
                  <input name="icon" maxLength={10} required defaultValue={copy?.icon ?? '●'} />
                </label>
                <label>
                  {accountsRu.color}
                  <input name="color" type="color" defaultValue={copy?.color ?? '#059669'} />
                </label>
              </div>
            )}
            {isAccount && (
              <>
                {['DEBIT', 'CASH', 'SAVINGS', 'BROKERAGE'].includes(selected.base) && (
                  <>
                    <label>
                      {currencyRu.currency}
                      <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                        {['RUB', 'USD', 'EUR', 'CNY'].map((code) => (
                          <option key={code}>{code}</option>
                        ))}
                      </select>
                    </label>
                    {currency !== 'RUB' && (
                      <>
                        <label>
                          {currencyRu.rate}
                          <input
                            required={!item.accounts.some((a) => a.currency === currency)}
                            name="rate"
                            inputMode="decimal"
                          />
                          {item.accounts.some((a) => a.currency === currency) && <small>{currencyRu.shared}</small>}
                        </label>
                        <small>{currencyRu.limits}</small>
                      </>
                    )}
                  </>
                )}
                <label>
                  {ru.balance}
                  <MoneyInput name="balance" required defaultValue="0" />
                </label>
                {['CREDIT', 'LOAN'].includes(selected.base) && <small>{accountsRu.debtHint}</small>}
                {selected.base === 'RECEIVABLE' && <small>{accountsRu.loanHint}</small>}
                {selected.base === 'CREDIT' && (
                  <label>
                    {accountsRu.limit}
                    <MoneyInput name="limit" defaultValue="0" required />
                  </label>
                )}
              </>
            )}

            <label>
              {isAccount ? accountsRu.opening : 'С какой даты действуют правила'}
              <DatePicker
                required
                name={isAccount ? 'opening' : 'since'}
                defaultValue={date}
                ariaLabel={isAccount ? accountsRu.opening : 'С какой даты действуют правила'}
              />
            </label>
            <FormSection title={accountsRu.rules}>
              <RuleFields key={typeId} type={copy ?? selected} inherit={isAccount} />{' '}
              {isAccount && selected.base === 'CREDIT' && <CreditModeChoices />}
              {isAccount && <ForecastFields />}
            </FormSection>
          </div>
          {saveBlocked && <p role="status">{ru.offlineUnavailable}</p>}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button disabled={busy || saveBlocked} title={saveBlocked ? ru.offlineUnavailable : undefined}>
            {ru.save}
          </button>
        </form>
      </Dialog>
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
export function Accounts(
  props: Props & {
    openAccount: (account: Account, settings: boolean) => void;
    editItem: (editor: WorkspaceEditor) => void;
  },
) {
  const { item, open = true, onToggle, editItem } = props;
  const section = portfolioSections.accounts;
  const router = useAppRouter();
  const [editor, edit] = useState<Editor>();
  const { preferences, patchPreferences } = useHomeContext();
  const [view, setView] = useState(false);
  const [types, showTypes] = useState(false);
  const [banks, showBanks] = useState(false);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [type, setType] = useState('');
  const [flag, setFlag] = useState('');
  const [filters, setFilters] = useState(false);
  const editable = item.role !== 'VIEWER' && !item.archived;
  useEffect(() => {
    if (!view) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setView(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [view]);
  return (
    <section className="sheet accounts" id={section} aria-labelledby={section + '-heading'}>
      <SectionHeader
        id={section}
        title={ru.accounts}
        actions={
          <>
            <button
              type="button"
              className="plain"
              aria-label={accountsRu.accountList.search}
              title={accountsRu.accountList.search}
              aria-expanded={searchOpen}
              onClick={() => {
                if (searchOpen) setQuery('');
                setSearchOpen(!searchOpen);
              }}
            >
              <Search size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="plain"
              aria-label={accountsRu.accountList.filter}
              title={accountsRu.accountList.filter}
              aria-expanded={filters}
              onClick={() => setFilters(!filters)}
            >
              <ListFilter size={20} aria-hidden="true" />
              {(flag || type) && ' •'}
            </button>
            <details className="account-menu">
              <summary
                className="plain"
                aria-label={accountsRu.accountList.actions}
                title={accountsRu.accountList.actions}
              >
                <Ellipsis size={20} aria-hidden="true" />
              </summary>
              <div className="account-menu-list">
                <button
                  type="button"
                  className="plain"
                  aria-label={accountsRu.accountList.view}
                  aria-expanded={view}
                  onClick={(event) => {
                    event.currentTarget.closest('details')?.removeAttribute('open');
                    setView(!view);
                  }}
                >
                  <Settings2 size={18} aria-hidden="true" />
                  <span>{accountsRu.accountList.view}</span>
                </button>
                {editable && (
                  <>
                    <button
                      type="button"
                      className="plain"
                      title={accountsRu.manageTypes}
                      aria-label={accountsRu.manageTypes}
                      aria-expanded={open && types}
                      onClick={(event) => {
                        event.currentTarget.closest('details')?.removeAttribute('open');
                        if (!open) onToggle?.();
                        showTypes(!open || !types);
                        showBanks(false);
                      }}
                    >
                      <Layers size={18} aria-hidden="true" />
                      <span>{accountsRu.manageTypes}</span>
                    </button>
                    <BankMenuButton
                      expanded={open && banks}
                      open={() => {
                        if (!open) onToggle?.();
                        showBanks(!open || !banks);
                        showTypes(false);
                      }}
                    />
                  </>
                )}
              </div>
            </details>
            {editable && (
              <button
                className="primary portfolio-short"
                title={ru.addAccount}
                aria-label={ru.addAccount}
                onClick={() => router.navigate(`/accounts/${item.id}/new`)}
              >
                <Plus size={18} aria-hidden="true" />
                <span>{ru.addAccount}</span>
              </button>
            )}
          </>
        }
      />
      <div id={section + '-content'} className="portfolio-section-body" hidden={!open}>
        {view && (
          <div className="account-view-panel" role="region" aria-label={accountsRu.accountList.view}>
            <div className="line">
              <h3>{accountsRu.accountList.view}</h3>
              <button
                type="button"
                className="plain icon-button"
                aria-label={ru.close}
                title={ru.close}
                onClick={() => setView(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={!!preferences.compactAccounts}
                onChange={(e) => patchPreferences({ compactAccounts: e.target.checked })}
              />
              {accountsRu.accountList.compact}
            </label>
            <AccountOrder item={item} date={props.date} />
          </div>
        )}
        {types && editable && (
          <div className="type-list">
            {item.types.map((t) => (
              <button
                key={t.id}
                className="plain"
                style={{ borderColor: t.color ?? undefined }}
                onClick={() => edit({ kind: 'type', existing: t })}
              >
                {label(t)}
              </button>
            ))}
            <button className="secondary" onClick={() => edit({ kind: 'type' })}>
              {accountsRu.addType}
            </button>
          </div>
        )}
        {banks && editable && (
          <BankDirectory
            banks={item.banks}
            onEdit={(bank) =>
              editItem(bank ? { type: 'bank', parent: item, item: bank } : { type: 'bank', parent: item })
            }
          />
        )}
        {!item.accounts.length && <p>{accountsRu.noAccounts}</p>}
        {item.accounts.length > 0 && (
          <AccountList
            {...props}
            compact={!!preferences.compactAccounts}
            search={{
              query,
              setQuery,
              searchOpen,
              setSearchOpen,
              type,
              setType,
              flag,
              setFlag,
              filters,
              setFilters,
            }}
          />
        )}
      </div>
      {editor && editable && <EditorForm {...props} editor={editor} close={() => edit(undefined)} />}
    </section>
  );
}
