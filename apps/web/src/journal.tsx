import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ru } from './ru';
import { finance, Dialog, rubles, kopecks } from './finance';
import { today } from './accounts';
import type { Data, Portfolio } from './workspace';
import './journal.css';
import { TransferForm } from './transfer';
import { Forecast } from './forecast';
import { CancelRemainder, Progress, RefundForm, RemainderOptions } from './remainder';

type Kind = keyof typeof ru.opTypes;
function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}
export interface Entry {
  position: string;
  id: string;
  portfolioId: string;
  kind: Kind | keyof typeof ru.legs | 'REFUND';
  paid: string;
  outstanding: string;
  cancelled: boolean;
  batch: string | null;
  sourceId: string | null;
  group: string | null;
  transfer: keyof typeof ru.transferTypes | null;
  detached: boolean;
  parts: { kind: keyof typeof ru.legs; portfolioId: string; accountId: string; delta: string }[];
  actual: boolean;
  name: string;
  categoryId: string | null;
  accountId: string | null;
  comment: string;
  amount: string;
  planned: string;
  date: string;
  delta: string;
  free: string;
  included: boolean;
  at: string;
}
function dateLabel(date: string, full = false) {
  return new Date(date + 'T12:00:00')
    .toLocaleDateString('ru-RU', full ? {} : { day: 'numeric', month: 'short' })
    .replace(/\.$/, '');
}
function details(row: Entry, portfolio: Portfolio) {
  const category = portfolio.categories.find((c) => c.id === row.categoryId)?.name;
  const account = portfolio.accounts.find((a) => a.id === row.accountId)?.name;
  if (row.transfer) {
    const title = row.detached
      ? row.kind === 'TRANSFER_IN'
        ? ru.removedSource
        : ru.removedTarget
      : ru.transferTypes[row.transfer];
    return { title, line: ru.transfer, account };
  }
  if (row.kind === 'REFUND')
    return { title: row.name ? ru.refund + ' · ' + row.name : ru.refund, line: category ?? ru.refund, account };
  const kind = ru.opTypes[row.kind as Kind];
  return { title: row.name || (category ? kind + ' · ' + category : kind), line: category ?? kind, account };
}
function canWrite(p: Portfolio) {
  return !p.archived && p.role !== 'VIEWER';
}
type Draft = { portfolioId: string; entry?: Entry };

function OperationForm({
  draft,
  portfolios,
  all,
  date,
  close,
  saved,
}: {
  draft: Draft;
  portfolios: Portfolio[];
  all: Portfolio[];
  date: string;
  close: () => void;
  saved: (date: string) => void;
}) {
  const row = draft.entry;
  const [portfolioId, select] = useState(draft.portfolioId);
  const item = portfolios.find((p) => p.id === portfolioId);
  const [done, setDone] = useState(!!row);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>(row?.kind === 'INCOME' ? 'INCOME' : 'EXPENSE');
  const [transfer, setTransfer] = useState(!!row?.group);
  const [refund, setRefund] = useState(false);
  if (transfer)
    return (
      <TransferForm
        portfolios={all}
        initial={portfolioId}
        row={row}
        date={date}
        close={close}
        saved={saved}
        back={() => setTransfer(false)}
      />
    );
  if (!item || (!row && !canWrite(item)))
    return (
      <Dialog close={close}>
        <p>{ru.denied}</p>
      </Dialog>
    );
  const readOnly = row && (row.actual || !canWrite(item));
  const info = row && details(row, item);
  const accounts = item.accounts.filter(
    (a) => !['BROKERAGE', 'LOAN'].includes(item.types.find((t) => t.id === a.typeId)!.base),
  );
  const available =
    row?.kind === 'EXPENSE' && row.actual && canWrite(item)
      ? item.rows.filter((r) => r.sourceId === row.id).reduce((sum, r) => sum - BigInt(r.delta), BigInt(row.paid))
      : 0n;
  if (refund && row)
    return <RefundForm row={row} accounts={accounts} saved={saved} close={close} available={String(available)} />;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try {
      await finance('/' + portfolioId + '/operations' + (row ? '/' + row.id + '/confirm' : ''), {
        ...values,
        expectedPaid: row?.paid,
        kind,
        done,
        amount: kopecks(String(values.amount)),
        allowNegative: error === ru.negativeWarning,
      });
      saved(String(values.date));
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
      <form className="operation-form" onSubmit={submit} onChange={() => setError('')}>
        <h2>{info?.title ?? ru.createOperation}</h2>
        {row && (
          <div className="plan-info">
            <small>
              {item.name} · {info?.line}
            </small>
            <p>
              {ru.originalPlan} · {dateLabel(row.planned, true)} · {rubles(row.amount)}
            </p>
            {row.actual && (
              <p>
                {ru.actualResult} · {dateLabel(row.date, true)} · {rubles(row.delta)}
              </p>
            )}
            {info?.account && <p>{info.account}</p>}
            <Progress row={row} />
            {row.comment && <p>{row.comment}</p>}
            {!row.included && <p>{ru.excludedOp}</p>}
          </div>
        )}
        {available > 0n && (
          <button type="button" onClick={() => setRefund(true)}>
            {ru.planRefund}
          </button>
        )}
        {!readOnly && (
          <>
            {!row ? (
              <>
                <div className="switcher">
                  {(Object.keys(ru.opTypes) as Kind[]).map((k) => (
                    <button
                      type="button"
                      className="plain"
                      key={k}
                      aria-pressed={kind === k}
                      onClick={() => setKind(k)}
                    >
                      {ru.opTypes[k]}
                    </button>
                  ))}
                  <button className="plain" type="button" onClick={() => setTransfer(true)}>
                    {ru.transfer}
                  </button>
                </div>
                <label>
                  {ru.opPortfolio}
                  <select value={portfolioId} onChange={(event) => select(event.target.value)}>
                    {portfolios.filter(canWrite).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <h3>{ru.actualOperation}</h3>
            )}
            <label>
              {ru.opAmount}
              <input
                autoFocus
                required
                name="amount"
                inputMode="decimal"
                defaultValue={row ? rubles(row.outstanding, false) : ''}
              />
            </label>
            {!row && (
              <label>
                {ru.opTitle}
                <input name="name" maxLength={120} />
              </label>
            )}
            <label>
              {ru.opDate}
              <input name="date" type="date" defaultValue={row ? today() : date} required />
            </label>
            <div key={item.id}>
              <label>
                {ru.opAccount}
                <select name="accountId" required={done} defaultValue={row?.accountId ?? ''}>
                  <option value="">{done ? ru.pickAccount : ru.noAccount}</option>
                  {accounts.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              {!row && (
                <>
                  <label>
                    {ru.opCategory}
                    <select name="categoryId">
                      <option value="">{ru.noCategory}</option>
                      {item.categories
                        .filter((c) => !c.archived)
                        .map((c) => (
                          <option value={c.id} key={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    {ru.opComment}
                    <input name="comment" maxLength={2000} />
                  </label>
                  <label className="toggle">
                    <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
                    {ru.markActual}
                  </label>
                </>
              )}
            </div>
            {row && <RemainderOptions row={row} />}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {done && !accounts.length && <p>{ru.opAccountWarning}</p>}
            <button disabled={busy || (done && !accounts.length)}>
              {error === ru.negativeWarning ? ru.allowNegative : row ? ru.markDone : ru.save}
            </button>
            {row && <CancelRemainder {...{ row, saved, busy, setBusy, setError }} />}
          </>
        )}
      </form>
    </Dialog>
  );
}

export function Journal({
  data,
  initial,
  date,
  exit,
  reload,
}: {
  data: Data;
  initial: string;
  date: string;
  exit: (id: string) => void;
  reload: () => void;
}) {
  const [id, select] = useState(initial);
  const [forecast, setForecast] = useState(false);
  const [month, setMonth] = useState(date.slice(0, 7));
  const [query, search] = useState('');
  const [filter, choose] = useState<keyof typeof ru.opFilters>('all');
  const [draft, edit] = useState<Draft>();
  const searchBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchBox.current?.focus();
      }
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, []);
  const single = data.portfolios.find((p) => p.id === id);
  const scope = single ? [single] : data.portfolios.filter((p) => data.selection.includes(p.id));
  const writable = scope.find(canWrite);
  const map = new Map(scope.map((p) => [p.id, p]));
  const rows = (single?.rows ?? data.rows).filter((row) => row.date.startsWith(month));
  const visible = rows.filter((row) => {
    if (filter !== 'all' && row.actual !== (filter === 'done')) return false;
    const p = map.get(row.portfolioId)!;
    const info = details(row, p);
    return [info.title, info.line, info.account, row.comment, p.name]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  const gap = scope
    .flatMap((p) =>
      p.rows
        .filter((r) => r.included && r.date.startsWith(month) && BigInt(r.free) < 0n)
        .map((row) => ({ row, p })),
    )
    .sort((a, b) => a.row.at.localeCompare(b.row.at))[0];
  const newEntry = () => {
    if (writable) edit({ portfolioId: writable.id });
  };
  const portfolioSelect = (
    <select aria-label={ru.opPortfolio} value={single?.id ?? ''} onChange={(e) => select(e.target.value)}>
      <option value="">{ru.overview}</option>
      {data.portfolios.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
          {p.archived ? ' · ' + ru.archivedPortfolio : ''}
        </option>
      ))}
    </select>
  );
  const open = (row: Entry) => edit({ entry: row, portfolioId: row.portfolioId });
  const newButton = writable && (
    <button className="add-op" onClick={newEntry}>
      <Icon path="M5 12h14M12 5v14" />
      {ru.operation}
    </button>
  );
  return (
    <div className="journal">
      <nav>
        {portfolioSelect}
        {newButton}
        <button className="plain" aria-label={ru.overview} onClick={() => exit('overview')}>
          <Icon path="M3 10 12 3l9 7v11h-7v-7h-4v7H3Z" />
          <span className="wide-title">{ru.overview}</span>
          <span className="short-title">{ru.shortOverview}</span>
        </button>
        <button
          className="plain"
          aria-current={forecast ? undefined : 'page'}
          onClick={() => {
            setForecast(false);
            choose('all');
            search('');
          }}
        >
          <Icon path="M3 7h17l-4-4M21 17H4l4 4" />
          {ru.operations}
        </button>
        <button className="plain" aria-current={forecast ? 'page' : undefined} onClick={() => setForecast(true)}>
          <Icon path="M3 18l6-7 4 4 8-10m-7 0h7v7" />
          {ru.forecast}
        </button>
        <button className="plain" onClick={() => exit(single?.id ?? scope[0]?.id ?? '')}>
          <Icon path="M3 5h18v14H3ZM3 10h18M7 15h4" />
          {ru.accounts}
        </button>
      </nav>
      <section className="ledger">
        <div className="line">
          <div>
            <h1>{forecast ? ru.forecast : ru.operations}</h1>
            <small className="scope-label">{single?.name ?? ru.overview}</small>
            <div className="mobile-select">{portfolioSelect}</div>
          </div>
          {newButton}
        </div>
        {forecast ? (
          <Forecast
            key={(single?.id ?? '') + month}
            single={single}
            rows={single?.rows ?? data.rows}
            month={month}
            setMonth={setMonth}
            reload={reload}
            open={open}
            title={(row) => details(row, map.get(row.portfolioId)!).title}
          />
        ) : (
          <>
            <div className="ledger-filters">
              <div className="switcher">
                {(Object.keys(ru.opFilters) as (keyof typeof ru.opFilters)[]).map((key) => (
                  <button className="plain" key={key} aria-pressed={filter === key} onClick={() => choose(key)}>
                    {ru.opFilters[key]}
                  </button>
                ))}
              </div>
              <input
                type="search"
                ref={searchBox}
                placeholder={ru.searchOps}
                aria-label={ru.searchOps}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <input
                type="month"
                aria-label={ru.month}
                value={month}
                onChange={(e) => {
                  if (e.target.value) setMonth(e.target.value);
                }}
              />
              <small>
                {visible.length} {ru.shownOf} {rows.length}
              </small>
            </div>
            <div className="sheet ledger-sheet">
              <div className="ledger-row headings">
                <span>{ru.opDate}</span>
                <span>{ru.operation}</span>
                <span>{ru.opStatus}</span>
                <span>{ru.amountHeading}</span>
                <span>{ru.remainingHeading}</span>
              </div>
              {!visible.length && <p>{rows.length ? ru.noMatches : ru.noOps}</p>}
              {visible.map((row, index) => {
                const p = map.get(row.portfolioId)!;
                const info = details(row, p);
                const overdue = !row.actual && row.date < today();
                const positive = BigInt(row.delta) > 0n;
                return (
                  <button className="ledger-row plain" key={row.id + '-' + index} onClick={() => open(row)}>
                    <span>{dateLabel(row.date)}</span>
                    <span className="entry-name">
                      <i aria-hidden="true" className={row.group ? 'plan' : positive ? 'income' : 'expense'}>
                        {row.group ? '⇄' : positive ? '↙' : '↗'}
                      </i>
                      <span>
                        {info.title}
                        <small>
                          {!single && p.name + ' · '}
                          {info.line}
                          {overdue &&
                            ' · ' +
                              ru.overdueOp +
                              ' ' +
                              Math.round((Date.parse(today()) - Date.parse(row.date)) / 86400000) +
                              ' ' +
                              ru.lateDays}
                        </small>
                      </span>
                    </span>
                    <span>
                      <span className={'badge ' + (row.actual ? '' : 'plan')}>
                        {row.actual ? ru.performed : row.paid !== '0' ? ru.partial : ru.plannedStatus}
                      </span>
                    </span>
                    <span className={positive ? 'success' : 'error'}>
                      {positive ? '+' : ''}
                      {rubles(row.delta)}
                    </span>
                    <strong className={BigInt(row.free) < 0n ? 'error' : ''}>
                      {row.included ? rubles(row.free) : '—'}
                    </strong>
                  </button>
                );
              })}
            </div>
            {gap && (
              <button className="gap" onClick={() => open(gap.row)}>
                ⚠ {dateLabel(gap.row.at)} · {ru.gap} · {gap.p.name}
                <small>
                  {details(gap.row, gap.p).title} · {ru.missingFunds} {rubles(String(-BigInt(gap.row.free)))}
                </small>
              </button>
            )}
          </>
        )}
      </section>
      {draft && (
        <OperationForm
          draft={draft}
          portfolios={scope}
          all={data.portfolios}
          date={month === date.slice(0, 7) ? date : month + '-01'}
          close={() => edit(undefined)}
          saved={(savedDate) => {
            edit(undefined);
            choose('all');
            search('');
            setMonth(savedDate.slice(0, 7));
            reload();
          }}
        />
      )}
    </div>
  );
}
