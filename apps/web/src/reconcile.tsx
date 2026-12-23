import { useEffect, useState, type FormEvent } from 'react';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { today } from './accounts';
import type { Data, Portfolio } from './workspace';
import { DatePicker } from './date-picker';

type Account = Portfolio['accounts'][number];
type Props = {
  back: () => void;
  cancel: () => void;
  touch: () => void;
  exit: () => void;
  item: Portfolio;
  account: Account;
  date: string;
  close: () => void;
  reload: () => void;
};
export function Reconcile({ item, account, date, close, reload, back, exit, cancel, touch }: Props) {
  const [day, changeDay] = useState(date);
  const [snapshot, update] = useState({ day: date, balance: account.balance });
  const [amount, enter] = useState('');
  const signed = account.base === 'CREDIT' || account.base === 'LOAN';
  const [debt, isDebt] = useState(BigInt(account.balance) <= 0n);
  const [accepted, approve] = useState(false);
  function actual() {
    if (!signed) return kopecks(amount, true);
    const value = BigInt(kopecks(amount));
    return String(debt ? -value : value);
  }

  const [error, report] = useState('');
  const [busy, working] = useState(false);
  const expected = day === snapshot.day ? snapshot.balance : null;
  useEffect(() => {
    let active = true;
    if (day && day !== snapshot.day) {
      portfolioClient
        .workspace(day, today())
        .then((data: Data) => {
          if (!active) return;
          const a = data.portfolios.find((p) => p.id === item.id)?.accounts.find((a) => a.id === account.id);
          if (a && !a.archivedOn) update({ day, balance: a.balance });
          else report(ru.denied);
        })
        .catch(() => {
          if (active) report(ru.connectionError);
        });
    }
    return () => {
      active = false;
    };
  }, [account.id, item.id, day, snapshot.day]);
  function difference() {
    if (expected === null || !amount) return null;
    try {
      return BigInt(actual()) - BigInt(expected);
    } catch {
      return null;
    }
  }
  const delta = difference();
  const crossing = signed && delta !== null && expected !== null && BigInt(expected) * BigInt(actual()) < 0n;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!delta || (crossing && !accepted)) return;
    working(true);
    try {
      const comment = new FormData(event.currentTarget).get('comment');
      await portfolioClient.reconcileAccount(item.id, account.id, {
        date: day,
        balance: actual(),
        expected,
        comment,
      });
      close();
      reload();
    } catch (e) {
      report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      working(false);
    }
  }
  return (
    <Dialog
      className="account-settings"
      title="Исправить остаток на дату"
      description={account.name}
      initialFocus=".account-back"
      size="md"
      close={() => {
        if (!busy) exit();
      }}
    >
      <form onSubmit={submit}>
        <button type="button" className="plain account-back" disabled={busy} onClick={back}>
          ← Настройки счёта
        </button>

        <label>
          {ru.opDate}
          <DatePicker
            name="date"
            required
            min={account.opening}
            value={day}
            onChange={(next) => {
              touch();
              changeDay(next);
              approve(false);
              report('');
            }}
            ariaLabel={ru.opDate}
          />
        </label>
        {signed && (
          <>
            <label>
              Что показывает банк?
              <select
                value={debt ? 'debt' : 'own'}
                onChange={(e) => {
                  isDebt(e.target.value === 'debt');
                  approve(false);
                }}
              >
                <option value="debt">Задолженность</option>
                <option value="own">Собственные средства</option>
              </select>
            </label>
            <small>Введите сумму без знака. Задолженность учитывается со знаком минус.</small>
          </>
        )}
        <label>
          {signed ? (debt ? 'Сумма задолженности, ₽' : 'Собственные средства, ₽') : accountsRu.bankBalance}
          <MoneyInput
            name="actualBalance"
            required
            value={amount}
            onValueChange={(v) => {
              enter(v);
              approve(false);
            }}
          />
        </label>
        <div className="plan-info">
          <p>
            {accountsRu.bookBalance} · {expected === null ? '—' : rubles(expected)}
          </p>
          {delta !== null && <p>Новый баланс · {rubles(actual())}</p>}
          <strong>
            {ru.adjustment} · {delta === null ? '—' : (delta > 0n ? '+' : '') + rubles(String(delta))}
          </strong>
          <small>
            {delta === 0n
              ? accountsRu.matches
              : amount && delta === null && expected !== null
                ? ru.invalidMoney
                : accountsRu.adjustHint}
          </small>
        </div>
        <label>
          {ru.opComment}
          <input name="comment" maxLength={2000} />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {crossing && (
          <label className="toggle">
            <input type="checkbox" checked={accepted} onChange={(e) => approve(e.target.checked)} />
            Подтверждаю смену знака баланса
          </label>
        )}
        <div className="account-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={cancel}>
            Отмена
          </button>
          <button disabled={busy || !delta || (crossing && !accepted)}>{accountsRu.applyAdjustment}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function ArchiveAccount({ item, account, date, close, reload, back, exit, cancel }: Props) {
  const [error, report] = useState('');
  const [busy, working] = useState(false);
  const [choices, choose] = useState<Record<string, string>>({});
  const restore = !!account.archivedOn;
  const plans = item.rows.filter((r) => !r.actual && r.parts.some((p) => p.accountId === account.id));
  const later = item.rows.some((r) => r.actual && r.date > date && r.parts.some((p) => p.accountId === account.id));
  const blocked = !restore && (later || account.balance !== '0' || date < account.opening);
  const destinations = item.accounts.filter(
    (a) => !a.archivedOn && a.id !== account.id && item.types.find((t) => t.id === a.typeId)?.base !== 'BROKERAGE',
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    working(true);
    try {
      const decisions = plans.map((r) => {
        const id = r.group ?? r.id,
          choice = choices[id];
        return choice === 'UNASSIGN' || choice === 'CANCEL'
          ? { id, action: choice }
          : { id, action: 'MOVE', accountId: choice };
      });
      await portfolioClient.archiveAccount(item.id, account.id, {
        action: restore ? 'RESTORE' : 'ARCHIVE',
        date,
        plans: decisions,
      });
      close();
      reload();
    } catch (e) {
      report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      working(false);
    }
  }
  const options = (linked: boolean) => (
    <>
      <option value="">{accountsRu.planChoice}</option>
      {!linked && <option value="UNASSIGN">{ru.noAccount}</option>}
      {destinations.map((a) => (
        <option value={a.id} key={a.id}>
          {accountsRu.moveTo} · {a.name}
        </option>
      ))}
      <option value="CANCEL">{ru.cancelAmount}</option>
    </>
  );
  return (
    <Dialog
      className="account-settings"
      title={restore ? accountsRu.restoreAccount : accountsRu.archiveAccount}
      description={account.name + ' · ' + rubles(account.balance)}
      initialFocus=".account-back"
      size="md"
      close={() => {
        if (!busy) exit();
      }}
    >
      <form onSubmit={submit}>
        {!restore && (
          <button className="plain account-back" type="button" disabled={busy} onClick={back}>
            ← Настройки счёта
          </button>
        )}

        {!restore && (
          <>
            <small>
              {ru.onDate} · {date.split('-').reverse().join('.')}
            </small>
            {blocked ? (
              <p role="alert">{accountsRu.archiveBlocked}</p>
            ) : (
              <>
                <p>{accountsRu.archiveAccountHint}</p>
                {plans.length > 1 && (
                  <label>
                    {accountsRu.allPlans}
                    <select
                      defaultValue=""
                      onChange={(e) =>
                        choose(Object.fromEntries(plans.map((r) => [r.group ?? r.id, e.target.value])))
                      }
                    >
                      {options(plans.some((r) => !!r.group))}
                    </select>
                  </label>
                )}
                {plans.map((r) => {
                  const id = r.group ?? r.id;
                  return (
                    <label key={id}>
                      {r.name || (r.transfer ? ru.transferTypes[r.transfer] : ru.operation)} · {rubles(r.delta)} ·{' '}
                      {r.date.split('-').reverse().join('.')}
                      <select
                        name="decision"
                        required
                        value={choices[id] ?? ''}
                        onChange={(e) => choose({ ...choices, [id]: e.target.value })}
                      >
                        {options(!!r.group)}
                      </select>
                    </label>
                  );
                })}
              </>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="account-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={restore ? exit : cancel}>
            Отмена
          </button>
          <button disabled={blocked || busy}>{ru.confirm}</button>
        </div>
      </form>
    </Dialog>
  );
}
