import { lazy, Suspense, useEffect, useState } from 'react';
import {
  introStep,
  introSteps,
  type Intro,
  type Portfolio,
  type WorkspaceData,
  type ProjectionDay,
} from '@mintyflow/contracts';
import { today } from './account-shared';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient as client } from './portfolio-client';
import { useNavigation, type Destination } from './navigation-context';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import './intro.css';

const t = settingsRu.intro;
const IntroLoan = lazy(() => import('./intro-loan'));
type Step = Intro['completed'][number];
type Goal = Intro['goals'][number];
function FirstForecast({ id }: { id: string }) {
  const [days, setDays] = useState<ProjectionDay[]>();
  const [failed, fail] = useState(false);
  const [retry, refresh] = useState(0);
  const date = today();
  useEffect(() => {
    let active = true;
    void client
      .forecast({ portfolio: id, today: date, start: date.slice(0, 7) + '-01', metric: 'free', months: 2 })
      .then((result) => {
        if (active) setDays(result.filter((d) => d.date >= date));
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [id, date, retry]);
  if (failed)
    return (
      <button
        type="button"
        onClick={() => {
          fail(false);
          refresh(retry + 1);
        }}
      >
        {ru.retry}
      </button>
    );
  const end = days?.at(-1);
  if (!days || !end) return <p role="status">{ru.wait}</p>;
  const low = days.reduce((a, b) => (BigInt(a.low) < BigInt(b.low) ? a : b));
  return (
    <>
      <p>
        {t.end}
        <br />
        <strong>{rubles(end.close)}</strong>
      </p>
      <p className={BigInt(low.low) < 0n ? 'error' : ''}>
        {t.low} · {low.date}
        <br />
        {rubles(low.low)}
      </p>
      <button>{t.finish}</button>
    </>
  );
}

function FurtherSteps({ item, state, hide }: { item: Portfolio; state: Intro; hide: () => void }) {
  const nav = useNavigation();
  const goals = state.goals;
  const accounts = item.accounts.filter((a) => !a.archivedOn);
  const rows: [string, boolean, Destination][] = [[ru.addAccount, accounts.length > 0, 'newAccount']];
  if (!goals.length || goals.some((g) => g !== 'loans')) {
    rows.push([t.regular, item.series.length > 0, 'series']);
    if (!goals.length || goals.includes('expenses') || goals.includes('family'))
      rows.push([t.budget, item.envelopes.length > 0, 'envelopes']);
  }
  if (goals.includes('savings')) rows.push([t.goal, !!item.hasGoals, 'goals']);
  if (goals.includes('loans'))
    rows.push([t.steps.loan, accounts.some((a) => ['LOAN', 'CREDIT'].includes(a.base)), 'newLoan']);
  if (goals.includes('analytics')) rows.push([t.review, item.rows.length > 0, 'plan']);
  if (item.role === 'OWNER' && (state.family || goals.includes('family')))
    rows.push([t.invite, !!item.members?.length || !!item.invites, 'members']);
  return (
    <details className="sheet intro-card" open>
      <summary>
        {t.checklist} · {rows.filter(([, done]) => done).length} / {rows.length}
      </summary>
      {rows.map(([name, done, target]) => (
        <button key={target} className="plain" onClick={() => nav.open(target, item.id)}>
          {done ? '✓ ' : '○ '}
          {name}
        </button>
      ))}
      <button className="secondary" onClick={hide}>
        {t.hide}
      </button>
    </details>
  );
}

function Fields({
  state,
  step,
  item,
  items,
}: {
  state: Intro;
  step: Step;
  item: Portfolio | undefined;
  items: Portfolio[];
}) {
  const [adding, add] = useState(false);
  const [selected, select] = useState(item?.id ?? items[0]?.id ?? '');
  if (step === 'goals')
    return (
      <>
        <p>{t.hint}</p>
        {(Object.keys(t.interests) as Goal[]).map((goal) => (
          <label key={goal} className="toggle">
            <input type="checkbox" name="goals" value={goal} defaultChecked={state.goals.includes(goal)} />
            {t.interests[goal]}
          </label>
        ))}
        <button>{t.next}</button>
      </>
    );
  if (step === 'portfolio')
    return (
      <>
        {items.length > 0 && (
          <label>
            {t.existing}
            <select name="id" value={selected} onChange={(e) => select(e.target.value)}>
              {items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="">{t.new}</option>
            </select>
          </label>
        )}
        {!selected && (
          <label>
            {t.type}
            <select name="type" defaultValue={state.goals.includes('family') ? 'family' : 'personal'}>
              <option value="personal">{t.personal}</option>
              <option value="family">{ru.family}</option>
            </select>
          </label>
        )}
        <button>{t.next}</button>
      </>
    );
  if (!item) return null;
  if (step === 'forecast') return <FirstForecast id={item.id} />;
  const account = step === 'account',
    loan = step === 'loan',
    income = step === 'income';
  const active = item.accounts.filter((a) => !a.archivedOn && a.opening <= today());
  const existing =
    account || loan
      ? active
          .filter((a) => (loan ? ['CREDIT', 'LOAN'].includes(a.base) : !['CREDIT', 'LOAN'].includes(a.base)))
          .map((a) => ({ id: a.id, name: a.name, amount: a.balance }))
      : item.series.flatMap((s) => {
          const v = s.versions.at(-1);
          return v && !v.stopped && v.plan.kind === (income ? 'INCOME' : 'EXPENSE')
            ? [{ id: s.id, name: v.plan.name, amount: v.plan.amount }]
            : [];
        });
  return (
    <>
      {existing.map((a) => (
        <p key={a.id}>
          {a.name} · {rubles(a.amount)}
        </p>
      ))}
      {existing.length > 0 && !adding ? (
        <>
          <button name="reuse">{t.reuse}</button>
          <button type="button" className="secondary" onClick={() => add(true)}>
            {t.another}
          </button>
        </>
      ) : loan ? (
        <Suspense fallback={<p role="status">{ru.wait}</p>}>
          <IntroLoan accounts={active} preferred={state.links.account} />
        </Suspense>
      ) : (
        <>
          <label>
            {t.name}
            <input
              required
              maxLength={80}
              name="name"
              defaultValue={account ? t.debit : income ? ru.salary : t.rent}
            />
          </label>
          {account && (
            <label>
              {t.kind}
              <select name="base">
                <option value="DEBIT">{t.debit}</option>
                <option value="CASH">{t.cash}</option>
                <option value="SAVINGS">{t.savings}</option>
              </select>
            </label>
          )}
          <label>
            {account ? ru.balance : ru.opAmount}
            <MoneyInput name="amount" required />
          </label>
          {!account && (
            <>
              <label>
                {ru.opAccount}
                <select name="accountId" defaultValue={state.links.account ?? active[0]?.id ?? ''}>
                  {active.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                  <option value="">{ru.noAccount}</option>
                </select>
              </label>
              <label>
                {t.startDate}
                <input type="date" name="date" required min={today()} defaultValue={today()} />
              </label>
              <small>{t.monthly}</small>
            </>
          )}
          <button>{ru.save}</button>
        </>
      )}
    </>
  );
}

async function submitStep(fields: FormData, state: Intro, step: Step, item: Portfolio | undefined) {
  const revision = state.revision;
  const field = (name: string) => {
    const value = fields.get(name);
    return typeof value === 'string' ? value : '';
  };
  if (step === 'goals') return client.intro({ revision, action: 'goals', goals: fields.getAll('goals') as Goal[] });
  if (step === 'portfolio') {
    const id = field('id');
    return client.intro({
      action: 'portfolio',
      revision,
      ...(id ? { id } : {}),
      family: id ? state.family || state.goals.includes('family') : field('type') === 'family',
    });
  }
  if (!item) return;
  if (step === 'forecast') return client.intro({ action: 'finish', revision });
  if (fields.has('reuse')) return client.intro({ action: 'next', revision });
  const name = field('name'),
    amount = kopecks(field('amount'), step === 'account');
  if (step === 'account' || step === 'loan') {
    const base = step === 'loan' ? 'LOAN' : field('base');
    const scheduled = step === 'loan' && fields.has('sourceId');
    if (scheduled && field('reviewed') !== today()) throw Error(t.checkLoan);
    if (step === 'loan' && amount === '0') throw Error(t.positiveDebt);
    return client.saveAccount(item.id, undefined, {
      ...(scheduled
        ? {
            introLoan: {
              sourceId: field('sourceId'),
              firstDue: field('firstDue'),
              months: Number(field('months')),
              ...(field('annual').trim() ? { annualBp: Number(kopecks(field('annual'))) } : {}),
              ...(field('payment').trim() ? { payment: kopecks(field('payment')) } : {}),
            },
          }
        : {}),
      introRevision: revision,
      name,
      typeId: item.types.find((type) => type.base === base)?.id,
      opening: today(),
      balance: step === 'loan' ? String(-BigInt(amount)) : amount,
    });
  }
  const start = field('date');
  return client.createSeries(item.id, {
    introRevision: revision,
    name,
    kind: step === 'income' ? 'INCOME' : 'EXPENSE',
    amount,
    accountId: field('accountId') || null,
    schedule: { unit: 'MONTH', start, days: [Number(start.slice(-2))], missing: 'LAST' },
  });
}

type Props = {
  data: WorkspaceData;
  requested: boolean;
  consume: (() => void) | undefined;
  reload: () => Promise<void>;
  onHome: () => void;
  showCard: boolean;
};
export function Introduction({ data, requested, consume, reload, onHome, showCard }: Props) {
  const [open, show] = useState(requested);
  const [choose, menu] = useState(requested);
  const [busy, wait] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (requested) consume?.();
  }, [requested, consume]);
  const state = data.intro;
  const items = data.portfolios.filter((p) => !p.archived && p.role !== 'VIEWER');
  const item = items.find((p) => p.id === state?.portfolioId);
  const revision = state?.revision ?? 0;
  const step = state && introStep(state);
  const pending = state && (state.status === 'active' || state.status === 'later') && step;
  async function run(work: () => Promise<unknown>, stay: boolean) {
    if (busy) return;
    wait(true);
    setError('');
    try {
      await work();
      await reload();
      menu(false);
      show(stay);
      if (!stay) onHome();
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      await reload();
    } finally {
      wait(false);
    }
  }
  function act(action: 'start' | 'later' | 'skip' | 'next' | 'hide') {
    void run(() => client.intro({ action, revision }), action === 'start' || action === 'next');
  }
  const message = error && (
    <p role="alert" className="error">
      {error}
    </p>
  );
  const start = (
    <button disabled={busy} onClick={() => act('start')}>
      {pending ? t.restart : t.start}
    </button>
  );
  const resume = (
    <button
      disabled={busy}
      onClick={() => {
        menu(false);
        show(true);
      }}
    >
      {t.resume}
    </button>
  );
  if (open)
    return (
      <Dialog
        close={() => {
          if (!busy) {
            menu(false);
            show(false);
          }
        }}
      >
        {!choose && pending && state && step ? (
          <form
            key={revision}
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget, event.nativeEvent.submitter);
              void run(() => submitStep(fields, state, step, item), step !== 'forecast');
            }}
          >
            <fieldset className="intro-fields" disabled={busy}>
              <small>
                {item?.name} · {state.completed.length + 1} / {introSteps(state.goals).length}
              </small>
              <h2>{t.steps[step]}</h2>
              <Fields state={state} items={items} item={item} step={step} />
              {step === 'goals' ? (
                <button
                  className="plain"
                  type="button"
                  onClick={() => void run(() => client.intro({ revision, action: 'goals', goals: [] }), true)}
                >
                  {ru.skip}
                </button>
              ) : (
                step !== 'portfolio' &&
                step !== 'forecast' && (
                  <button className="plain" type="button" onClick={() => act('next')}>
                    {ru.skip}
                  </button>
                )
              )}
              {message}
              <button type="button" className="secondary" onClick={() => act('later')}>
                {t.later}
              </button>
              <button type="button" className="plain" onClick={() => act('skip')}>
                {t.quit}
              </button>
              <small>{t.saved}</small>
            </fieldset>
          </form>
        ) : (
          <div className="intro-fields">
            <h2>{t.title}</h2>
            <p>{t.saved}</p>
            {pending && resume}
            {start}
            {message}
          </div>
        )}
      </Dialog>
    );
  if (!showCard) return message;
  if (!data.onboarded && !data.portfolios.length)
    return (
      <section className="sheet intro-card">
        {start}
        <button
          className="secondary"
          disabled={busy}
          onClick={() => void run(() => client.skipOnboarding(), false)}
        >
          {ru.skip}
        </button>
        {message}
      </section>
    );
  if (pending && step)
    return (
      <section className="sheet intro-card">
        {state.status === 'active' && (
          <p>
            {t.offer} «{t.steps[step]}»
          </p>
        )}
        {resume}
        {start}
        <button disabled={busy} className="plain" onClick={() => act('skip')}>
          {t.quit}
        </button>
        {message}
      </section>
    );
  if (state?.status === 'finished' && !state.hidden && item)
    return (
      <>
        <FurtherSteps item={item} state={state} hide={() => act('hide')} />
        {message}
      </>
    );
  return message;
}
