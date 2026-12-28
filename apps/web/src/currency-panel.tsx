import { useState, type FormEvent } from 'react';
import { rateAt } from '@mintyflow/core';
import type { Account, Portfolio } from '@mintyflow/contracts';
import { currencyRu as t, rateInput, displayRate } from './currency-ru';
import { rubles, kopecks } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { today } from './timezone';
import { offlineRuntimeSnapshot } from './offline';
import { formValues } from './api';
import { ru } from './ru';

export function CurrencyPanel({
  account,
  item,
  date,
  reload,
}: {
  account: Account;
  item: Portfolio;
  date: string;
  reload: () => void;
}) {
  const book = account.fx!;
  function peerDetails(entry: (typeof book.entries)[number]) {
    if (!entry.peer) return null;
    const peer = item.accounts.find((a) => a.id === entry.peerAccountId);
    const leg = peer?.fx?.entries.find((e) => e.id === entry.peer);
    if (!peer || !entry.peerRub) return null;
    return (
      <small>
        ↔ {peer.name} ·{' '}
        {leg ? (
          <>
            {rubles(leg.minor, false)} {peer.currency} × {displayRate(leg.micros)} ₽ · {leg.rateDate}
          </>
        ) : (
          rubles(entry.peerRub)
        )}
      </small>
    );
  }
  const entries = book.entries.filter((e) => e.date <= date);
  const rate = rateAt(book.rates, account.currency, date);
  const minor = entries.reduce((n, e) => n + BigInt(e.minor), 0n);
  const [kind, setKind] = useState('RATE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const peers = item.accounts.filter(
    (a) => a.id !== account.id && !a.archivedOn && ['DEBIT', 'CASH', 'SAVINGS', 'BROKERAGE'].includes(a.base),
  );
  const [other, setOther] = useState(peers[0]?.id ?? '');
  const transfer = kind.startsWith('TRANSFER');
  const planning = kind.startsWith('PLAN_');
  const revision = book.entries.length + (book.plansCreated ?? 0);
  async function execute(planId: string) {
    setBusy(true);
    setError('');
    try {
      await portfolioClient.saveAccount(item.id, account.id, {
        name: t.execute,
        since: today(),
        movement: { kind: 'EXECUTE', planId, revision },
      });
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const editable = item.role !== 'VIEWER' && !item.archived && !account.archivedOn;
  const last = book.entries.at(-1)!.date;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = formValues(new FormData(form));
    setError('');
    setBusy(true);
    try {
      await portfolioClient.saveAccount(item.id, account.id, {
        name: data.name || t.kinds.RATE,
        since: data.date,
        ...(kind === 'RATE' ? { micros: rateInput(String(data.rate)) } : {}),
        movement: {
          kind,
          revision,
          ...(kind === 'RATE' ? {} : { minor: kopecks(String(data.minor)) }),
          ...(transfer ? { other, received: kopecks(String(data.received)) } : {}),
        },
      });
      form.reset();
      setKind('RATE');
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="sheet account-inspector">
      {rate && (
        <>
          <h2>
            {rubles(String(minor), false)} {account.currency} · {rubles(account.balance)}
          </h2>
          <p>
            1 {account.currency} = {displayRate(rate.micros)} ₽ · {rate.date}
          </p>
        </>
      )}
      <p>{t.assumption}</p>
      <p>{t.limits}</p>
      {editable &&
        (offlineRuntimeSnapshot() ? (
          <p>{ru.offlineUnavailable}</p>
        ) : (
          <form onSubmit={save} key={revision}>
            <label>
              {t.action}
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(t.kinds)
                  .filter(([k]) => k !== 'OPEN')
                  .map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t.date}
              <input
                name="date"
                type="date"
                required
                min={planning ? today() : last}
                max={planning ? undefined : today()}
                defaultValue={date < last || date > today() ? today() : date}
              />
            </label>
            {kind === 'RATE' ? (
              <label>
                {t.rateNow}
                <input name="rate" inputMode="decimal" required />
              </label>
            ) : (
              <>
                <label>
                  {t.name}
                  <input name="name" required maxLength={100} />
                </label>
                <label>
                  {t.amount} · {account.currency}
                  <MoneyInput name="minor" required />
                </label>
                {transfer && (
                  <>
                    <label>
                      {t.other}
                      <select required value={other} onChange={(e) => setOther(e.target.value)}>
                        {peers.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} · {a.currency}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t.otherAmount} · {peers.find((a) => a.id === other)?.currency}
                      <MoneyInput name="received" required />
                    </label>
                  </>
                )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button disabled={busy}>{t.record}</button>
          </form>
        ))}
      {!!book.plans?.length && (
        <>
          <h2>{t.plans}</h2>
          {book.plans.map((plan) => (
            <div key={plan.id}>
              <div className="account-posting">
                <span>
                  {plan.date} · {plan.name}
                  <small>
                    {t.kinds[plan.kind]} · {rubles(plan.minor, false)} {account.currency} ×{' '}
                    {displayRate(plan.micros)} ₽ · {plan.rateDate}
                  </small>
                </span>
                <strong>{rubles(plan.rub)}</strong>
              </div>
              {editable && !offlineRuntimeSnapshot() && (
                <button disabled={busy} onClick={() => void execute(plan.id)}>
                  {t.execute}
                </button>
              )}
            </div>
          ))}
        </>
      )}
      <h2>{t.history}</h2>
      {entries.reverse().map((e) => (
        <div key={e.id} className="account-posting">
          <span>
            {e.date} · {e.name}
            <small>
              {e.kind === 'RATE' || e.kind.startsWith('ADJUST_')
                ? '1 ' + account.currency + ' = '
                : rubles(e.minor, false) + ' ' + account.currency + ' × '}
              {displayRate(e.micros)} ₽ · {e.rateDate}
            </small>
            {peerDetails(e)}
          </span>
          {e.kind !== 'RATE' && <strong>{rubles(e.rub)}</strong>}
        </div>
      ))}
    </div>
  );
}
