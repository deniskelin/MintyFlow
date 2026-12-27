import { totals as calculateTotals, kopeks as amountInKopeks, toDateOnly } from '@mintyflow/core';
import { AccountList, AccountOrder } from './account-list';
import { useHomeContext } from './home-context';
import { Layers, Plus, Settings2 } from 'lucide-react';
import { IconPicker, useAppearance } from './icon-picker';
import { AccountSettings } from './account-settings';
import {
  portfolioSections,
  SectionHeader,
  type Account,
  type AccountType,
  type PortfolioSectionKey,
} from './account-shared';
import type { Section } from './card-menu';
import { useDestination } from './navigation-context';
import { FormSection } from './form-section';
import { useState, type FormEvent } from 'react';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { portfolioClient } from './portfolio-client';
import type { Portfolio } from './workspace';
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
            <button className="plain metric-link" onClick={() => show(key)}>
              {ru.flags[key]}
              <strong>{rubles(totals[key])}</strong>
            </button>
          </div>
        ))}
      </div>
      {metric && (
        <Dialog title={ru.flags[metric]} close={() => show(undefined)}>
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
        </Dialog>
      )}
      {totals.borrowed !== '0' && (
        <div>
          {accountsRu.borrowed} · {rubles(totals.borrowed)} · {accountsRu.available} ·{' '}
          {rubles(String(BigInt(totals.free) + BigInt(totals.borrowed)))}
        </div>
      )}
    </>
  );
}
type Editor = { kind: 'account'; loan?: boolean; existing?: Account } | { kind: 'type'; existing?: AccountType };
type Props = {
  item: Portfolio;
  all: Portfolio[];
  date: string;
  reload: () => void;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
};
export function EditorForm({
  item,
  all,
  date,
  reload,
  editor,
  close,
  initial,
}: Props & { initial?: Section | 'balance'; editor: Editor; close: () => void }) {
  const account = editor.kind === 'account' ? editor.existing : undefined;
  const type = editor.kind === 'type' ? editor.existing : undefined;
  const appearance = useAppearance();
  const isAccount = editor.kind === 'account';

  const [copy, setCopy] = useState<AccountType>();

  const [typeId, setType] = useState(
    account?.typeId ??
      type?.id ??
      item.types.find((t) => t.base === (editor.kind === 'account' && editor.loan ? 'LOAN' : 'DEBIT') && !t.name)!
        .id,
  );
  const selected = item.types.find((t) => t.id === typeId)!;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sources = all
    .filter((p) => p.id !== item.id)
    .flatMap((p) => p.types.filter((t) => t.name).map((t) => ({ portfolio: p.name, type: t })));
  const start = account && date < account.opening ? account.opening : date;
  const title = isAccount
    ? account
      ? accountsRu.editAccount
      : ru.addAccount
    : type
      ? label(type)
      : accountsRu.addType;
  if (account) return <AccountSettings {...{ account, item, selected, date, reload, close, initial }} />;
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
              currency: 'RUB',
            },
          }
        : { base: selected.base };
      const input = { ...values, ...settings, ...rules };
      if (isAccount) {
        await portfolioClient.saveAccount(item.id, editor.existing?.id, { ...input, ...appearance.fields });
        appearance.remember();
      } else await portfolioClient.saveAccountType(item.id, editor.existing?.id, input);
      close();
      reload();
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
      <form onSubmit={save}>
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
          {!editor.existing && (
            <label>
              {isAccount ? accountsRu.accountType : accountsRu.baseType}
              <select name="typeId" value={typeId} onChange={(e) => setType(e.target.value)}>
                {item.types
                  .filter((t) => isAccount || !t.name)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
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

              defaultValue={start}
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
  );
}
export function Accounts(props: Props) {
  const { item, open = true, onToggle } = props;
  const section = portfolioSections.accounts;
  const [editor, edit] = useState<Editor>();
  useDestination('newAccount', () => {
    if (item.role !== 'VIEWER' && !item.archived) edit({ kind: 'account' });
  });
  useDestination('newLoan', () => {
    if (item.role !== 'VIEWER' && !item.archived) edit({ kind: 'account', loan: true });
  });
  const { preferences, patchPreferences } = useHomeContext();
  const [view, setView] = useState(false);
  const [balance, setBalance] = useState(false);
  const [types, showTypes] = useState(false);
  const editable = item.role !== 'VIEWER' && !item.archived;
  return (
    <section className="sheet accounts" id={section} aria-labelledby={section + '-heading'}>
      <SectionHeader
        id={section}
        title={ru.accounts}
        open={open}
        onToggle={onToggle}
        actions={
          <>
            <button
              className="plain"
              aria-label={accountsRu.accountList.view}
              title={accountsRu.accountList.view}
              onClick={() => setView(true)}
            >
              <Settings2 size={20} />
            </button>
            {editable && (
              <>
                <button
                  className="plain portfolio-short"
                  title={accountsRu.manageTypes}
                  aria-label={accountsRu.manageTypes}
                  aria-expanded={open && types}
                  onClick={() => {
                    if (!open) onToggle?.();
                    showTypes(!open || !types);
                  }}
                >
                  <Layers size={18} />
                  <span>{accountsRu.manageTypes}</span>
                </button>
                <button
                  className="secondary portfolio-short"
                  title={ru.addAccount}
                  aria-label={ru.addAccount}
                  onClick={() => edit({ kind: 'account' })}
                >
                  <Plus size={18} />
                  <span>{ru.addAccount}</span>
                </button>
              </>
            )}
          </>
        }
      />
      <div id={section + '-content'} className="portfolio-section-body" hidden={!open}>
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
        {!item.accounts.length && <p>{accountsRu.noAccounts}</p>}
        {item.accounts.length > 0 && (
          <AccountList
            {...props}
            compact={!!preferences.compactAccounts}
            configure={(account, reconcile) => {
              setBalance(reconcile);
              edit({ kind: 'account', existing: account });
            }}
          />
        )}
      </div>
      {view && (
        <Dialog title={accountsRu.accountList.view} close={() => setView(false)}>
          <label className="toggle">
            <input
              type="checkbox"
              checked={!!preferences.compactAccounts}
              onChange={(e) => patchPreferences({ compactAccounts: e.target.checked })}
            />
            {accountsRu.accountList.compact}
          </label>
          <AccountOrder item={item} date={props.date} />
        </Dialog>
      )}
      {editor && editable && (
        <EditorForm
          {...props}
          editor={editor}
          {...(balance ? { initial: 'balance' as const } : {})}
          close={() => {
            setBalance(false);
            edit(undefined);
          }}
        />
      )}
    </section>
  );
}
