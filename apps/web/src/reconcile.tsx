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
type Props = { item: Portfolio; account: Account; date: string; close: () => void; reload: () => void };
export function Reconcile({ item, account, date, close, reload }: Props) {
  const [day, changeDay] = useState(date);
  const [snapshot, update] = useState({ day: date, balance: account.balance });
  const [amount, enter] = useState('');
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
      return BigInt(kopecks(amount, true)) - BigInt(expected);
    } catch {
      return null;
    }
  }
  const delta = difference();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!delta) return;
    working(true);
    try {
      const comment = new FormData(event.currentTarget).get('comment');
      await portfolioClient.reconcileAccount(item.id, account.id, {
        date: day,
        balance: kopecks(amount, true),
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
      size="md"
      close={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <h2>{accountsRu.reconcile}</h2>
        <p>{account.name}</p>
        <label>
          {ru.opDate}
          <DatePicker
            name="date"
            required
            min={account.opening}
            value={day}
            onChange={(next) => {
              changeDay(next);
              report('');
            }}
            ariaLabel={ru.opDate}
          />
        </label>
        <label>
          {accountsRu.bankBalance}
          <MoneyInput name="actualBalance" required value={amount} onValueChange={enter} />
        </label>
        <div className="plan-info">
          <p>
            {accountsRu.bookBalance} · {expected === null ? '—' : rubles(expected)}
          </p>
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
        <button disabled={busy || !delta}>{accountsRu.applyAdjustment}</button>
      </form>
    </Dialog>
  );
}

export function ArchiveAccount({ item, account, date, close, reload }: Props) {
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
      size="md"
      close={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <h2>{restore ? accountsRu.restoreAccount : accountsRu.archiveAccount}</h2>
        <p>
          {account.name} · {rubles(account.balance)}
        </p>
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
        <button disabled={blocked || busy}>{ru.confirm}</button>
      </form>
    </Dialog>
  );
}
