import { useState, type FormEvent } from 'react';
import { ru } from './ru';
import { Dialog, finance, kopecks, rubles } from './finance';
import type { Portfolio } from './workspace';
import { ArchiveAccount, Reconcile } from './reconcile';
import { DatePicker } from './date-picker';
type Base = keyof typeof ru.bases;
type Flag = keyof typeof ru.flags;
type Flags = Record<Flag, boolean>;
type Totals = Record<Flag | 'borrowed', string>;
type AccountType = {
  id: string;
  name: string | null;
  base: Base;
  flags: Flags;
  color: string | null;
  icon: string | null;
};
export type Account = {
  statements: import('./bank').Statement[];
  credit: import('./credit').Policy | null;
  creditRevision: number;
  archivedOn: string | null;
  id: string;
  name: string;
  typeId: string;
  balance: string;
  limit: string;
  opening: string;
  flags: Flags;
  rule: Record<Flag, boolean | null> & { creditMode: string };
  overdueIncome: boolean;
  overdueExpense: boolean;
  forbidNegative: boolean;
};
export interface AccountData {
  types: AccountType[];
  accounts: Account[];
  totals: Totals;
}
const flags = Object.keys(ru.flags) as Flag[];
const label = (type: AccountType) => (type.name ? type.icon + ' ' + type.name : ru.bases[type.base]);
export function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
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
          {ru.borrowed} · {rubles(totals.borrowed)} · {ru.available} ·{' '}
          {rubles(String(BigInt(totals.free) + BigInt(totals.borrowed)))}
        </div>
      )}
    </>
  );
}
type Editor = { kind: 'account'; existing?: Account } | { kind: 'type'; existing?: AccountType };
type Props = { item: Portfolio; all: Portfolio[]; date: string; reload: () => void };
function EditorForm({ item, all, date, reload, editor, close }: Props & { editor: Editor; close: () => void }) {
  const account = editor.kind === 'account' ? editor.existing : undefined;
  const type = editor.kind === 'type' ? editor.existing : undefined;
  const isAccount = editor.kind === 'account';
  const [copy, setCopy] = useState<AccountType>();
  const [action, choose] = useState<'balance' | 'archive'>();
  const [typeId, setType] = useState(
    account?.typeId ?? type?.id ?? item.types.find((t) => t.base === 'DEBIT' && !t.name)!.id,
  );
  const selected = item.types.find((t) => t.id === typeId)!;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sources = all
    .filter((p) => p.id !== item.id)
    .flatMap((p) => p.types.filter((t) => t.name).map((t) => ({ portfolio: p.name, type: t })));
  const start = account && date < account.opening ? account.opening : date;
  const title = isAccount ? (account ? ru.editAccount : ru.addAccount) : type ? label(type) : ru.addType;
  if (account && (account.archivedOn || action === 'archive'))
    return <ArchiveAccount {...{ account, date, item, close, reload }} />;
  if (account && action === 'balance') return <Reconcile {...{ account, date: start, item, close, reload }} />;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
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
      await finance(
        '/' + item.id + (isAccount ? '/accounts' : '/types') + (editor.existing ? '/' + editor.existing.id : ''),
        { ...values, ...settings, ...rules },
      );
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
        {account && (
          <div className="account-actions">
            <button type="button" className="secondary" onClick={() => choose('balance')}>
              {ru.reconcile}
            </button>
            <button type="button" className="plain" onClick={() => choose('archive')}>
              {ru.archiveAccount}
            </button>
          </div>
        )}
        {!isAccount && !type && sources.length > 0 && (
          <label>
            {ru.copyType}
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
              {isAccount ? ru.accountName : ru.typeName}
              <input name="name" required maxLength={80} defaultValue={account?.name ?? copy?.name ?? ''} />
            </label>
          )}
          {!editor.existing && (
            <label>
              {isAccount ? ru.accountType : ru.baseType}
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
                {ru.icon}
                <input name="icon" maxLength={10} required defaultValue={copy?.icon ?? '●'} />
              </label>
              <label>
                {ru.color}
                <input name="color" type="color" defaultValue={copy?.color ?? '#059669'} />
              </label>
            </div>
          )}
          {isAccount && !account && (
            <>
              <label>
                {ru.balance}
                <input name="balance" required inputMode="text" defaultValue="0" />
              </label>
              {['CREDIT', 'LOAN'].includes(selected.base) && <small>{ru.debtHint}</small>}
              {selected.base === 'CREDIT' && (
                <label>
                  {ru.limit}
                  <input name="limit" inputMode="decimal" defaultValue="0" required />
                </label>
              )}
            </>
          )}
          <label>
            {isAccount && !account ? ru.opening : ru.since}
            <DatePicker
              required
              name={isAccount && !account ? 'opening' : 'since'}
              min={account?.opening}
              defaultValue={start}
              ariaLabel={isAccount && !account ? ru.opening : ru.since}
            />
          </label>
          <fieldset className="flags" key={typeId}>
            <legend>{ru.rules}</legend>
            {flags.map((flag) => (
              <label key={flag}>
                {ru.flags[flag]}
                <select
                  name={flag}
                  defaultValue={
                    isAccount ? String(account?.rule[flag] ?? 'inherit') : String((copy ?? selected).flags[flag])
                  }
                >
                  {isAccount && (
                    <option value="inherit">
                      {ru.inherit} · {selected.flags[flag] ? ru.enabled : ru.flagOff}
                    </option>
                  )}
                  <option value="true">{ru.enabled}</option>
                  <option value="false">{ru.flagOff}</option>
                </select>
              </label>
            ))}
          </fieldset>
          {isAccount && selected.base === 'CREDIT' && (
            <label>
              {ru.creditMode}
              <select name="creditMode" defaultValue={account?.rule.creditMode ?? 'OWN'}>
                {Object.entries(ru.modes).map(([key, title]) => (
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
                {ru[key]}
              </label>
            ))}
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
  const { item, date } = props;
  const [editor, edit] = useState<Editor>();
  const [types, showTypes] = useState(false);
  const editable = item.role !== 'VIEWER' && !item.archived;
  return (
    <section className="sheet accounts">
      <div className="line">
        <h2>{ru.accounts}</h2>
        {editable && (
          <div className="line">
            <button className="plain" aria-expanded={types} onClick={() => showTypes(!types)}>
              {ru.manageTypes}
            </button>
            <button className="secondary" onClick={() => edit({ kind: 'account' })}>
              {ru.addAccount}
            </button>
          </div>
        )}
      </div>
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
            {ru.addType}
          </button>
        </div>
      )}
      {!item.accounts.length && <p>{ru.noAccounts}</p>}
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
                {a.archivedOn ? ru.archivedPortfolio : a.opening > date ? ru.futureAccount : text || ru.excluded}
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
      {editor && editable && <EditorForm {...props} editor={editor} close={() => edit(undefined)} />}
    </section>
  );
}
