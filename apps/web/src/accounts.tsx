import { CardMenu, type Section } from './card-menu';
import { Settings } from './credit';
import { Bank } from './bank';
import { useDestination } from './navigation-context';
import { FormSection } from './form-section';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import type { Portfolio } from './workspace';
import { ArchiveAccount, Reconcile } from './reconcile';
import { formValues } from './api';
import { DatePicker } from './date-picker';
import { Icon } from './ui';
import type { Account, AccountType, PortfolioTotals } from './contracts';
import './accounts.css';
export type { Account, AccountType };
type Flag = keyof typeof ru.flags;
type Totals = PortfolioTotals;
export interface AccountData {
  types: AccountType[];
  accounts: Account[];
  totals: Totals;
}
const flags = Object.keys(ru.flags) as Flag[];
const label = (type: AccountType) => (type.name ? type.icon + ' ' + type.name : accountsRu.bases[type.base]);
export { today } from './timezone';
export const portfolioSections = {
  credits: 'portfolio-credits',
  accounts: 'portfolio-accounts',
  categories: 'portfolio-categories',
  envelopes: 'portfolio-envelopes',
  goals: 'portfolio-goals',
} as const;
export type PortfolioSectionKey = keyof typeof portfolioSections;
export function SectionHeader({
  id,
  title,
  level = 2,
  open,
  onToggle,
  actions,
  warning,
}: {
  id: string;
  title: string;
  level?: 2 | 3;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
  actions?: ReactNode | undefined;
  warning?: ReactNode | undefined;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div className="portfolio-section-head">
      <div className="portfolio-section-title">
        <Heading id={id + '-heading'} tabIndex={-1}>
          {title}
        </Heading>
        <div className="portfolio-section-controls">
          {actions && <div className="portfolio-section-actions">{actions}</div>}
          {onToggle && open !== undefined && (
            <button
              type="button"
              className="plain portfolio-section-toggle"
              aria-expanded={open}
              aria-controls={id + '-content'}
              aria-label={`${open ? accountsRu.collapseSection : accountsRu.expandSection} «${title}»`}
              onClick={onToggle}
            >
              <Icon name="chevronDown" />
              <span>{open ? accountsRu.collapse : accountsRu.expand}</span>
            </button>
          )}
        </div>
      </div>
      {warning}
    </div>
  );
}
export function Metrics({ totals }: { totals: Totals }) {
  return (
    <>
      <div className="metrics">
        {flags.map((key) => (
          <div key={key}>
            {ru.flags[key]}
            <strong>{rubles(totals[key])}</strong>
          </div>
        ))}
      </div>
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
}: Props & { initial?: Section; editor: Editor; close: () => void }) {
  const account = editor.kind === 'account' ? editor.existing : undefined;
  const type = editor.kind === 'type' ? editor.existing : undefined;
  const isAccount = editor.kind === 'account';
  const [section, go] = useState<Section | 'general' | 'rules' | undefined>(initial);
  const [copy, setCopy] = useState<AccountType>();
  const [action, choose] = useState<'balance' | 'archive'>();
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
  if (account && (account.archivedOn || action === 'archive'))
    return <ArchiveAccount {...{ account, date, item, close, reload }} />;
  if (account && action === 'balance') return <Reconcile {...{ account, date: start, item, close, reload }} />;
  if (account) {
    const report = item.credits.find((r) => r.id === account.id);
    if (!section)
      return (
        <Dialog close={close} size="md" initialFocus=".account-menu button">
          <div className="account-menu">
            <h2>{account.name}</h2>
            <p>
              {label(selected)}
              {selected.base === 'CREDIT' && ' · Лимит ' + rubles(account.limit)}
            </p>
            <h3>Основное</h3>
            <button className="plain" onClick={() => go('general')}>
              <span>
                Общая информация<small>Название и тип счёта</small>
              </span>
              ›
            </button>
            <button className="plain" onClick={() => go('rules')}>
              <span>
                {accountsRu.rules}
                <small>
                  {flags
                    .filter((key) => account.flags[key])
                    .map((key) => ru.flags[key])
                    .join(' · ') || accountsRu.excluded}
                </small>
              </span>
              ›
            </button>
            {selected.base === 'CREDIT' && (
              <>
                <h3>Условия кредитной карты</h3>
                <CardMenu card={account} select={go} />
              </>
            )}
            <h3>Управление</h3>
            {report && (
              <>
                <small>Сверка обновит задолженность, доступный кредит и сроки по данным банка.</small>
                <Bank card={account} item={item} report={report} reload={reload} compact />
              </>
            )}
            <button className="secondary" onClick={() => choose('balance')}>
              {accountsRu.reconcile}
            </button>
            <button className="plain" onClick={() => choose('archive')}>
              {accountsRu.archiveAccount}
            </button>
          </div>
        </Dialog>
      );
    if (section !== 'general' && section !== 'rules')
      return (
        <Settings {...{ card: account, item, date, report, reload, close, section }} back={() => go(undefined)} />
      );
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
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
            ...(!account
              ? {
                  balance: kopecks(String(values.balance), true),
                  limit: kopecks(String(values.limit ?? '0')),
                  currency: 'RUB',
                }
              : {}),
          }
        : { base: selected.base };
      const input = { ...values, ...settings, ...rules, ...(section === 'general' ? { renameOnly: true } : {}) };
      if (isAccount) await portfolioClient.saveAccount(item.id, editor.existing?.id, input);
      else await portfolioClient.saveAccountType(item.id, editor.existing?.id, input);
      close();
      reload();
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      size={account ? 'md' : 'sm'}
      close={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={save}>
        <h2>{title}</h2>
        {account && (
          <>
            <button type="button" className="plain" onClick={() => go(undefined)}>
              ← {account.name}
            </button>
            <p>
              {label(selected)}
              {selected.base === 'CREDIT' && ' · Лимит ' + rubles(account.limit)}
            </p>
          </>
        )}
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
          <div hidden={section === 'rules'}>
            {!type && (
              <label>
                {isAccount ? accountsRu.accountName : accountsRu.typeName}
                <input name="name" required maxLength={80} defaultValue={account?.name ?? copy?.name ?? ''} />
              </label>
            )}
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
            {isAccount && !account && (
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
          </div>
          <div hidden={section === 'general'}>
            <label>
              {isAccount && !account ? accountsRu.opening : 'С какой даты действуют правила'}
              <DatePicker
                required
                name={isAccount && !account ? 'opening' : 'since'}
                min={account?.opening}
                defaultValue={start}
                ariaLabel={isAccount && !account ? accountsRu.opening : 'С какой даты действуют правила'}
              />
            </label>
            <FormSection title={accountsRu.rules} expanded={section === 'rules'}>
              <fieldset className="flags" key={typeId}>
                <legend>{accountsRu.rules}</legend>
                {flags.map((flag) => (
                  <label key={flag}>
                    {ru.flags[flag]}
                    <select
                      name={flag}
                      defaultValue={
                        isAccount
                          ? String(account?.rule?.[flag] ?? 'inherit')
                          : String((copy ?? selected).flags[flag])
                      }
                    >
                      {isAccount && (
                        <option value="inherit">
                          {accountsRu.inherit} · {selected.flags[flag] ? ru.enabled : ru.flagOff}
                        </option>
                      )}
                      {(selected.base !== 'RECEIVABLE' || flag !== 'free') && (
                        <option value="true">{ru.enabled}</option>
                      )}
                      <option value="false">{ru.flagOff}</option>
                    </select>
                  </label>
                ))}
              </fieldset>
              {isAccount && selected.base === 'CREDIT' && (
                <label>
                  {accountsRu.creditMode}
                  <select name="creditMode" defaultValue={account?.rule?.creditMode ?? 'OWN'}>
                    {Object.entries(accountsRu.modes).map(([key, title]) => (
                      <option key={key} value={key}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {isAccount &&
                (['overdueIncome', 'overdueExpense', 'forbidNegative'] as const).map((key) => (
                  <label className="toggle" key={key}>
                    <input name={key} type="checkbox" defaultChecked={account?.[key] ?? key === 'overdueExpense'} />
                    {accountsRu[key]}
                  </label>
                ))}
            </FormSection>
          </div>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button disabled={busy}>{ru.save}</button>
      </form>
    </Dialog>
  );
}
export function Accounts(props: Props) {
  const { item, date, open = true, onToggle } = props;
  const section = portfolioSections.accounts;
  const [editor, edit] = useState<Editor>();
  useDestination('newAccount', () => {
    if (item.role !== 'VIEWER' && !item.archived) edit({ kind: 'account' });
  });
  useDestination('newLoan', () => {
    if (item.role !== 'VIEWER' && !item.archived) edit({ kind: 'account', loan: true });
  });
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
          editable && (
            <>
              <button className="plain" aria-expanded={types} onClick={() => showTypes(!types)}>
                {accountsRu.manageTypes}
              </button>
              <button className="secondary" onClick={() => edit({ kind: 'account' })}>
                {ru.addAccount}
              </button>
            </>
          )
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
        {item.accounts.map((a) => {
          const type = item.types.find((t) => t.id === a.typeId)!;
          const text = flags
            .filter((key) => a.flags[key])
            .map((key) => ru.flags[key])
            .join(' · ');
          const fields = (
            <>
              <span>
                {a.name}
                <small>
                  {label(type)} ·{' '}
                  {a.archivedOn
                    ? ru.archivedPortfolio
                    : a.opening > date
                      ? accountsRu.futureAccount
                      : text || accountsRu.excluded}
                </small>
              </span>
              <strong>{rubles(a.balance)}</strong>
            </>
          );
          return editable ? (
            <button key={a.id} className="plain account-row" onClick={() => edit({ kind: 'account', existing: a })}>
              {fields}
            </button>
          ) : (
            <div key={a.id} className="account-row">
              {fields}
            </div>
          );
        })}
      </div>
      {editor && editable && <EditorForm {...props} editor={editor} close={() => edit(undefined)} />}
    </section>
  );
}
