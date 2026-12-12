import { useState, type FormEvent } from 'react';
import { type Account, today } from './accounts';
import { Dialog, finance, kopecks, rubles } from './finance';
import { ru } from './ru';
import type { Portfolio } from './workspace';
import './credit.css';
type Bill = { due: string; amount: string };
export type Policy = {
  mode: keyof typeof ru.creditModes;
  manual: Bill[];
  start: string;
  cycle: number;
  grace: number;
  eligible: string[];
  strategy: keyof typeof ru.creditStrategies;
  minimum: string;
  rate: number;
  percent: number;
  fixed: string;
  source: string | null;
  planning: keyof typeof ru.creditPlans;
  targets: Record<string, string>;
};
export type CreditReport = {
  id: string;
  bills: (Bill & { remaining: string; minimum: string; target: string; paid: string; covered: string })[];
  payments: { group: string; date: string; amount: string }[];
};
type Props = { item: Portfolio; reload: () => void; date: string };
type CardProps = Props & { card: Account; report?: CreditReport; close: () => void };
const label = (v: string) => v.split('-').reverse().join('.');
const money = (v: bigint) => rubles(String(v));
const debt = (card: Account) => (BigInt(card.balance) < 0n ? -BigInt(card.balance) : 0n);
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([v, t]) => (
    <option key={v} value={v}>
      {t}
    </option>
  ));
function Money({ name, title, value = '0' }: { name: string; title: string; value?: string }) {
  return (
    <label>
      {title}
      <input name={name} inputMode="decimal" required defaultValue={rubles(value, false)} />
    </label>
  );
}
function Settings({ card, report, item, close, reload }: CardProps) {
  const t = card.credit;
  const [mode, set] = useState(t?.mode ?? 'MANUAL'),
    [planning, plan] = useState(t?.planning ?? 'AUTO'),
    [strategy, choose] = useState(t?.strategy ?? 'GRACE');
  const [manual, edit] = useState(
    (t?.manual ?? [{ amount: String(debt(card)), due: today() }]).map((b) => ({
      ...b,
      amount: rubles(b.amount, false),
    })),
  );
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const sources = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      item.types.some((type) => type.id === a.typeId && !['CREDIT', 'LOAN', 'BROKERAGE'].includes(type.base)),
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      v = Object.fromEntries(f) as Record<string, string>;
    try {
      wait(true);
      fail('');
      const data = {
        ...t,
        ...v,
        mode,
        planning,
        strategy,
        revision: card.creditRevision,
        manual: mode === 'MANUAL' ? manual.map((b) => ({ ...b, amount: kopecks(b.amount) })) : [],
        targets: Object.fromEntries(
          Object.entries(v)
            .filter(([k, val]) => k.startsWith('target-') && val)
            .map(([k, val]) => [k.slice(7), val]),
        ),
        eligible: mode === 'MANUAL' ? t?.eligible : f.getAll('eligible'),
        cycle: Number(v.cycle || 30),
        grace: Number(v.grace || 50),
        minimum: kopecks(v.minimum),
        rate: Number(kopecks(v.rate)),
        percent: Number(kopecks(v.percent || '100')),
        fixed: kopecks(v.fixed || '0'),
      };
      await finance('/' + item.id + '/credit/' + card.id, data);
      close();
      reload();
    } catch (err) {
      fail((err as Error).message);
      wait(false);
    }
  }
  return (
    <Dialog close={close}>
      <form className="operation-form credit-form" onSubmit={submit}>
        <h2>{card.name}</h2>
        <label>
          {ru.creditStart}
          <input name="start" type="date" min={card.opening} defaultValue={t?.start ?? card.opening} required />
        </label>
        <label>
          {ru.graceMode}
          <select name="mode" value={mode} onChange={(e) => set(e.target.value as Policy['mode'])}>
            {options(ru.creditModes)}
          </select>
        </label>
        {mode === 'MANUAL' ? (
          <>
            {manual.map((b, i) => (
              <div key={i} className="credit-pair">
                <label>
                  {ru.creditDue}
                  <input
                    type="date"
                    required
                    name={'due' + i}
                    value={b.due}
                    onChange={(e) => edit(manual.map((m, j) => (j === i ? { ...m, due: e.target.value } : m)))}
                  />
                </label>
                <label>
                  {ru.creditAmount}
                  <input
                    name={'bill' + i}
                    required
                    inputMode="decimal"
                    value={b.amount}
                    onChange={(e) => edit(manual.map((m, j) => (j === i ? { ...m, amount: e.target.value } : m)))}
                  />
                </label>
                <button
                  className="plain"
                  type="button"
                  aria-label={ru.deleteBill}
                  onClick={() => edit(manual.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            ))}
            <button type="button" className="secondary" onClick={() => edit([...manual, { due: '', amount: '0' }])}>
              {ru.addBill}
            </button>
          </>
        ) : (
          <>
            {mode === 'CYCLE' && (
              <label>
                {ru.creditPeriod}
                <input type="number" name="cycle" min="1" max="366" required defaultValue={t?.cycle ?? 30} />
              </label>
            )}
            <label>
              {ru.graceLength}
              <input type="number" name="grace" min="1" max="730" required defaultValue={t?.grace ?? 50} />
            </label>
            {Object.entries(ru.creditKinds).map(([k, title]) => (
              <label className="credit-check" key={k}>
                <input
                  type="checkbox"
                  name="eligible"
                  value={k}
                  defaultChecked={(t?.eligible ?? ['PURCHASE']).includes(k)}
                />
                {title}
              </label>
            ))}
          </>
        )}
        <label>
          {ru.creditPayment}
          <select name="planning" value={planning} onChange={(e) => plan(e.target.value as Policy['planning'])}>
            {options(ru.creditPlans)}
          </select>
        </label>
        {planning !== 'ONLY' && (
          <label>
            {ru.creditSource}
            <select name="source" required defaultValue={t?.source ?? ''}>
              <option value="">{ru.noAccount}</option>
              {sources.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {ru.creditStrategy}
          <select name="strategy" value={strategy} onChange={(e) => choose(e.target.value as Policy['strategy'])}>
            {options(ru.creditStrategies)}
          </select>
        </label>
        {strategy === 'PERCENT' && (
          <Money name="percent" title={ru.cardPercent} value={String(t?.percent ?? 10000)} />
        )}
        {strategy === 'FIXED' && <Money name="fixed" title={ru.cardFixed} value={t?.fixed} />}
        <Money name="rate" title={ru.cardRate} value={String(t?.rate ?? 500)} />
        <Money name="minimum" title={ru.cardMinimum} value={t?.minimum} />
        {!!report?.payments.length && (
          <details>
            <summary>{ru.distribution}</summary>
            {report.payments.map((p) => (
              <label key={p.group}>
                {label(p.date)} · {rubles(p.amount)}
                <select name={'target-' + p.group} defaultValue={t?.targets[p.group] ?? ''}>
                  <option value="">{ru.byDeadline}</option>
                  {report.bills.map((b) => (
                    <option value={b.due} key={b.due}>
                      {label(b.due)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </details>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>{ru.save}</button>
      </form>
    </Dialog>
  );
}
export function CreditCards(props: Props) {
  const { item, date, reload } = props;
  const cards = item.accounts.filter(
    (a) => !a.archivedOn && item.types.some((t) => t.id === a.typeId && t.base === 'CREDIT'),
  );
  const [id, select] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  if (!cards.length) return null;
  const current = cards.find((a) => a.id === id);
  const editable = !item.archived && item.role !== 'VIEWER';
  const total = cards.reduce((sum, c) => sum + debt(c), 0n),
    limit = cards.reduce((sum, c) => sum + BigInt(c.limit), 0n);
  const next = item.credits
    .flatMap((r) => r.bills)
    .filter((b) => b.due >= date && Date.parse(b.due) - Date.parse(date) < 30 * 86400000)
    .reduce((sum, b) => sum + BigInt(b.amount) - BigInt(b.paid), 0n);
  async function offer(card: Account, bill: Bill) {
    try {
      wait(true);
      await finance('/transfers', {
        from: card.credit?.source,
        to: card.id,
        amount: bill.amount,
        date: bill.due,
        transfer: 'REPAY',
      });
      reload();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="sheet cards">
      <h2>{ru.cardsTitle}</h2>
      <div className="card-stats">
        <span>
          {ru.cardDebt}
          <strong>{money(total)}</strong>
        </span>
        <span>
          {ru.cardAvailable}
          <strong>{money(limit - total)}</strong>
        </span>
        <span>
          {ru.cardNext}
          <strong>{money(next)}</strong>
        </span>
      </div>
      {cards.map((card) => {
        const report = item.credits.find((r) => r.id === card.id),
          open = report?.bills.filter((b) => BigInt(b.paid) < BigInt(b.amount));
        return (
          <article key={card.id}>
            <div className="line">
              <strong>
                {card.name} · {money(debt(card))}
              </strong>
              {editable && (
                <button className="secondary" onClick={() => select(card.id)}>
                  {ru.creditSettings}
                </button>
              )}
            </div>
            <small>
              {ru.cardUsage} · {card.limit === '0' ? '—' : String((debt(card) * 100n) / BigInt(card.limit)) + '%'} ·{' '}
              {rubles(card.limit)}
            </small>
            {report && !open?.length && <p>{ru.cardNoBills}</p>}
            {open?.map((b) => (
              <details key={b.due}>
                <summary>
                  {label(b.due)} · {money(BigInt(b.amount) - BigInt(b.paid))}
                </summary>
                <p>
                  {ru.cardPaid} · {rubles(b.paid)}
                  <br />
                  {ru.cardCovered} · {rubles(b.covered)}
                  <br />
                  {card.credit?.planning === 'AUTO' ? ru.cardAuto : ru.cardRemaining} · {rubles(b.remaining)}
                </p>
                {editable && card.credit?.planning === 'OFFER' && b.remaining !== '0' && (
                  <button disabled={busy} onClick={() => offer(card, { ...b, amount: b.remaining })}>
                    {ru.cardOffer}
                  </button>
                )}
              </details>
            ))}
          </article>
        );
      })}
      {error && <p role="alert">{error}</p>}
      {current && (
        <Settings
          {...props}
          card={current}
          report={item.credits.find((r) => r.id === id)}
          close={() => select('')}
        />
      )}
    </section>
  );
}
