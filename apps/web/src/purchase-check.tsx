import { useEffect, useState, type FormEvent } from 'react';
import type {
  PurchaseBlocker,
  PurchaseCheckResponse,
  PurchaseEvaluation,
  PurchaseLimiting,
} from '@mintyflow/contracts';
import { DatePicker } from './date-picker';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { offlineBlocked } from './offline-capability';
import { offlineRuntimeSnapshot } from './offline';
import { portfolioClient } from './portfolio-client';
import type { Seed } from './operation-tools';
import { calendarRu } from './calendar-ru';
import { ru } from './ru';
import type { Portfolio } from './workspace';
import { accountLabel } from './account-shared';
import './purchase-check.css';

export type PurchaseDraft = {
  today: string;
  through: string;
  price: string;
  accountId: string;
  categoryId: string | null;
  before: string | null;
  date: string;
  slot: number;
  token: string;
};

type Entry = Portfolio['rows'][number];
type Checked = {
  price: string;
  accountId: string;
  categoryId: string | null;
  before: string | null;
  through: string;
  requestedDate: string;
};

type Variant = { key: string; label: string; result: PurchaseCheckResponse };

const copy = calendarRu.purchaseCheck;
const DEBIT_BASES = new Set(['CASH', 'DEBIT', 'SAVINGS', 'DEPOSIT', 'OTHER']);

function formatDate(value: string) {
  return value.split('-').reverse().join('.');
}

export function purchaseErrorMessage(result: PurchaseCheckResponse) {
  if (result.status === 'INCOMPLETE') return copy.incomplete;
  if (result.status === 'INVALID') return result.reason ? copy.reasons[result.reason] : copy.checkFailed;
  if (result.status === 'BLOCKED') return copy.purchaseUnavailable;
  const blocker = result.nearest?.blockers[0] ?? result.requested?.blockers[0];
  return blocker ? copy.purchaseUnavailable : copy.checkFailed;
}

function blockerText(kind: PurchaseBlocker['kind']) {
  return copy.blockers[kind];
}

function variantSummary(result: PurchaseCheckResponse) {
  if (result.status === 'OK' && result.nearest) {
    return (
      formatDate(result.nearest.date) +
      ' · ' +
      rubles(result.nearest.balanceAfter) +
      ' · ' +
      rubles(result.nearest.low)
    );
  }
  if (result.status === 'INCOMPLETE') return copy.variantIncomplete;
  if (result.status === 'INVALID') return result.reason ? copy.reasons[result.reason] : copy.checkFailed;
  return copy.variantBlocked;
}

export function PurchaseCheckPanel({
  item,
  day,
  max,
  defaultThrough,
  before,
  title,
  canWrite,
  onAddPurchase,
}: {
  item: Portfolio;
  day: string;
  max: string;
  defaultThrough: string;
  before?: string | null | undefined;
  title: (row: Entry) => string;
  canWrite: boolean;
  onAddPurchase?: ((date: string, seed: Seed, purchase: PurchaseDraft) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [through, setThrough] = useState(defaultThrough);
  const [requestedDate, setRequestedDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PurchaseCheckResponse>();
  const [checked, setChecked] = useState<Checked>();
  const [variants, setVariants] = useState<Variant[]>([]);
  useEffect(() => {
    setThrough(defaultThrough);
  }, [defaultThrough]);

  const accounts = item.accounts.filter(
    (account) =>
      !account.archivedOn &&
      DEBIT_BASES.has(account.base) &&
      account.opening <= max &&
      (!account.archivedOn || account.archivedOn > day),
  );
  const account = accounts.some((entry) => entry.id === accountId) ? accountId : (accounts[0]?.id ?? '');
  const categories = item.categories.filter((category) => !category.archived);
  const offline = offlineBlocked('savePurchase', !!offlineRuntimeSnapshot());

  function operationLabel(id: string) {
    const row = item.rows.find((entry) => entry.id === id);
    return row ? title(row) : copy.unknownOperation + ' ' + id.slice(0, 8);
  }

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!account) {
      setError(copy.noAccounts);
      return;
    }
    let priceKopeks: string;
    try {
      priceKopeks = kopecks(price);
      if (BigInt(priceKopeks) <= 0n) throw new Error();
    } catch {
      setError(copy.invalidPrice);
      return;
    }
    if (through < day || through > max || (requestedDate && (requestedDate < day || requestedDate > through))) {
      setError(calendarRu.pickHorizon);
      return;
    }
    setBusy(true);
    try {
      const data = await portfolioClient.purchaseCheck(item.id, {
        today: day,
        through,
        price: priceKopeks,
        accountId: account,
        categoryId: categoryId || null,
        ...(before ? { before } : {}),
        ...(requestedDate ? { date: requestedDate } : {}),
      });
      setResult(data);
      setChecked({
        price: priceKopeks,
        accountId: account,
        categoryId: categoryId || null,
        before: before ?? null,
        through,
        requestedDate,
      });
      const key = [account, through, priceKopeks, categoryId, before ?? '', requestedDate].join('|');
      const name = accounts.find((entry) => entry.id === account)?.name ?? account;
      setVariants((previous) =>
        [
          {
            key,
            label: [name, formatDate(requestedDate || through), rubles(priceKopeks)].join(' · '),
            result: data,
          },
          ...previous.filter((entry) => entry.key !== key),
        ].slice(0, 3),
      );
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : e instanceof Error ? e.message : copy.checkFailed);
    } finally {
      setBusy(false);
    }
  }

  function addToPlan(evaluation: PurchaseEvaluation, token: string | null) {
    if (!checked || !token || !onAddPurchase) return;
    onAddPurchase(
      evaluation.date,
      {
        kind: 'EXPENSE',
        name: '',
        comment: '',
        tags: [],
        splits: [],
        amount: checked.price,
        accountId: checked.accountId,
        categoryId: checked.categoryId,
      },
      {
        today: day,
        through: checked.through,
        price: checked.price,
        accountId: checked.accountId,
        categoryId: checked.categoryId,
        before: checked.before,
        date: evaluation.date,
        slot: evaluation.slot,
        token,
      },
    );
  }

  function renderBlockers(blockers: PurchaseBlocker[]) {
    if (!blockers.length) return null;
    return (
      <ul className="purchase-blockers">
        {blockers.map((blocker) => (
          <li key={blocker.kind}>
            <strong>{blockerText(blocker.kind)}</strong> · {rubles(blocker.amount)} · {formatDate(blocker.date)}
            {blocker.operationId ? ' · ' + operationLabel(blocker.operationId) : ''}
            {blocker.purchase ? ' · ' + copy.atPurchase : ''}
          </li>
        ))}
      </ul>
    );
  }

  function renderLimiting(limiting: PurchaseLimiting | null) {
    if (!limiting) return null;
    return (
      <p className="purchase-limiting">
        {copy.limiting}: {operationLabel(limiting.operationId)} · {rubles(limiting.amount)} ·{' '}
        {formatDate(limiting.date)}
      </p>
    );
  }

  function renderMetrics(evaluation: PurchaseEvaluation) {
    return (
      <>
        {evaluation.condition && (
          <p className="purchase-condition">
            {copy.conditionAfter}: {operationLabel(evaluation.condition.operationId)} ·{' '}
            {formatDate(evaluation.condition.date)}
          </p>
        )}
        <dl className="purchase-metrics">
          <div>
            <dt>{copy.balanceAfter}</dt>
            <dd>{rubles(evaluation.balanceAfter)}</dd>
          </div>
          <div>
            <dt>{copy.subsequentLow}</dt>
            <dd>
              {rubles(evaluation.low)} · {formatDate(evaluation.lowDate)}
            </dd>
          </div>
        </dl>
      </>
    );
  }

  function renderAdd(evaluation: PurchaseEvaluation, token: string | null, requested: boolean) {
    if (!canWrite) return <p className="purchase-note">{copy.viewer}</p>;
    if (!onAddPurchase) return null;
    if (offline) return <p className="purchase-note">{copy.offline}</p>;
    if (!token) return <p className="purchase-note">{copy.offline}</p>;
    return (
      <button
        type="button"
        className="secondary purchase-add"
        disabled={busy}
        onClick={() => addToPlan(evaluation, token)}
      >
        {requested ? copy.addRequested : copy.add}
      </button>
    );
  }

  return (
    <div className="purchase-check">
      <button
        type="button"
        className="secondary purchase-toggle"
        aria-expanded={open}
        aria-controls="purchase-check-panel"
        onClick={() => setOpen(!open)}
      >
        {copy.open}
      </button>
      {open && (
        <div id="purchase-check-panel" className="purchase-panel">
          <h3>{copy.title}</h3>
          <p className="purchase-hint">{copy.hint}</p>
          <form className="purchase-form" onSubmit={(event) => void check(event)}>
            <label>
              {copy.price}
              <MoneyInput name="purchasePrice" value={price} onValueChange={setPrice} />
            </label>
            <label>
              {copy.account}
              <select
                name="purchaseAccount"
                value={account}
                disabled={!accounts.length}
                onChange={(event) => setAccountId(event.target.value)}
              >
                {accounts.length ? (
                  accounts.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {accountLabel(entry)}
                    </option>
                  ))
                ) : (
                  <option value="">{copy.noAccounts}</option>
                )}
              </select>
            </label>
            <label>
              {copy.category}
              <select
                name="purchaseCategory"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">{ru.noCategory}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {copy.through}
              <DatePicker
                name="purchaseThrough"
                value={through}
                onChange={(next) => next && setThrough(next)}
                min={day}
                max={max}
                ariaLabel={copy.through}
              />
            </label>
            <label>
              {copy.date}
              <DatePicker
                name="purchaseDate"
                value={requestedDate}
                onChange={(next) => setRequestedDate(next ?? '')}
                min={day}
                max={through}
                clearable
                ariaLabel={copy.date}
              />
            </label>
            <div className="purchase-actions">
              <button type="submit" className="secondary" disabled={busy || !accounts.length}>
                {busy ? copy.checking : copy.submit}
              </button>
            </div>
          </form>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!accounts.length && <p role="status">{copy.noAccounts}</p>}
          {result && checked && (
            <div className="purchase-results">
              {result.status === 'INCOMPLETE' && (
                <div className="purchase-result" role="alert">
                  <h4>{copy.incomplete}</h4>
                  <ul className="purchase-issues">
                    {result.issues.map((issue) => (
                      <li key={issue.operationId + ':' + issue.reason}>
                        {operationLabel(issue.operationId)} · {copy.issues[issue.reason]}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {result.status === 'INVALID' && (
                <div className="purchase-result" role="alert">
                  <p>{result.reason ? copy.reasons[result.reason] : copy.checkFailed}</p>
                </div>
              )}
              {result.status === 'BLOCKED' && (
                <div className="purchase-result" role="status">
                  <h4>{copy.noDate}</h4>
                  {renderBlockers(result.blockers)}
                  {renderLimiting(result.limiting)}
                </div>
              )}
              {result.status === 'OK' && result.nearest && (
                <div className="purchase-result" role="status">
                  <h4>
                    {copy.nearest}: {formatDate(result.nearest.date)}
                  </h4>
                  {renderMetrics(result.nearest)}
                  {result.earlier && result.earlier.blockers.length > 0 && (
                    <div className="purchase-earlier">
                      <h5>
                        {copy.earlier} · {formatDate(result.earlier.date)}
                      </h5>
                      {renderBlockers(result.earlier.blockers)}
                      {renderLimiting(result.earlier.limiting)}
                    </div>
                  )}
                  {renderAdd(result.nearest, result.token, false)}
                </div>
              )}
              {checked.requestedDate && result.requested && (
                <div className="purchase-result purchase-requested" role="status">
                  <h4>
                    {copy.requested}: {formatDate(result.requested.date)} ·{' '}
                    {result.requested.available ? copy.requestedAvailable : copy.requestedBlocked}
                  </h4>
                  {result.requested.available
                    ? renderMetrics(result.requested)
                    : renderBlockers(result.requested.blockers)}
                  {!result.requested.available && renderLimiting(result.requested.limiting)}
                  {result.requested.available && renderAdd(result.requested, result.token, true)}
                </div>
              )}
              {variants.length > 1 && (
                <div className="purchase-comparison">
                  <h4>{copy.comparison}</h4>
                  <ul>
                    {variants.map((variant) => (
                      <li key={variant.key}>
                        <strong>{variant.label}</strong> — {variantSummary(variant.result)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
