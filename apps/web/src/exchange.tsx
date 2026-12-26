import { useId, useState, type ReactNode } from 'react';
import { Dialog, rubles } from './finance';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import type { ImportChoice, ImportMatchReason, ImportPreviewRow } from './contracts';
import {
  confirmNegativeBalance,
  negativeFailure,
  negativeWritePayload,
  type NegativeConfirmation,
  type NegativeConfirmationChallenge,
} from './negative-confirmation';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import { readWorkbook } from './workbook';
import { csv, fields, guess, parseRow, saveFile, type Mapping, type Separator } from './exchange-format';
import type { Portfolio } from './workspace';
import './exchange.css';
import { PeriodPicker } from './date-picker';
import { formatDmy, singleMonth, type PeriodRange } from './period';
type Props = {
  portfolios: Portfolio[];
  scope: Portfolio[];
  month: string;
  reload: () => void;
  onOpenImport?: (() => void) | undefined;
};
type Row = NonNullable<ReturnType<typeof parseRow>['row']>;
type Review = {
  rows: Row[];
  numbers: number[];
  errors: string[];
  token: string;
  duplicates: number[];
  info: ImportPreviewRow[];
};
type Decision = { planId: string | null; completion: 'partial' | 'finish'; nextDate?: string | undefined };
const message = (e: unknown) => (e instanceof Error && e.message ? e.message : ru.connectionError);
const reasonLabels: Record<ImportMatchReason, string> = {
  direction: operationsRu.fileReasonDirection,
  account: operationsRu.fileReasonAccount,
  'open-account': operationsRu.fileReasonOpenAccount,
  'same-date': operationsRu.fileReasonSameDate,
  'near-date': operationsRu.fileReasonNearDate,
  'amount-equal': operationsRu.fileReasonAmountEqual,
  'amount-less': operationsRu.fileReasonAmountLess,
  'amount-more': operationsRu.fileReasonAmountMore,
  name: operationsRu.fileReasonName,
  category: operationsRu.fileReasonCategory,
  comment: operationsRu.fileReasonComment,
  tags: operationsRu.fileReasonTags,
};
function planById(info: ImportPreviewRow, id: string | null | undefined) {
  return id ? info.plans.find((plan) => plan.id === id) : undefined;
}
function initialDecision(row: Row, info: ImportPreviewRow, duplicate: boolean): Decision {
  if (info.classification === 'plan-match' && !duplicate && info.suggestedPlanId) {
    const plan = planById(info, info.suggestedPlanId);
    if (plan) {
      return {
        planId: plan.id,
        completion: BigInt(row.amount) < BigInt(plan.outstanding) ? 'partial' : 'finish',
      };
    }
  }
  return { planId: null, completion: 'finish' };
}
function defaultDecision(row: Row, info: ImportPreviewRow, duplicates: readonly number[], index: number): Decision {
  return initialDecision(row, info, duplicates.includes(index));
}
function defaultSelected(rows: readonly Row[], info: readonly ImportPreviewRow[], duplicates: readonly number[]) {
  return rows
    .map((_, index) => index)
    .filter(
      (index) =>
        !duplicates.includes(index) && !(info[index]!.classification === 'plan-match' && info[index]!.ambiguous),
    );
}
function Picker({
  name,
  value,
  set,
  children,
}: {
  name: string;
  value: string;
  set: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <label>
      {name}
      <select aria-label={name} value={value} onChange={(e) => set(e.target.value)}>
        {children}
      </select>
    </label>
  );
}
function ImportPanel({
  p,
  finish,
  busy,
  wait,
}: {
  p: Portfolio;
  finish: (result: { created: number; confirmed: number }) => void;
  busy: boolean;
  wait: (v: boolean) => void;
}) {
  const [filename, labelFile] = useState('');
  const [book, setBook] = useState<Awaited<ReturnType<typeof readWorkbook>>>(),
    [raw, setRaw] = useState<ArrayBuffer>(),
    [sheet, change] = useState('0'),
    [separator, split] = useState<Separator>('auto');
  const [table, set] = useState<string[][]>([]),
    [map, bind] = useState<Mapping>({}),
    [format, dates] = useState('auto'),
    [decimal, units] = useState('auto'),
    [account, assign] = useState(''),
    [actual, status] = useState(false);
  const [review, check] = useState<Review>(),
    [selected, select] = useState<number[]>([]),
    [decisions, setDecisions] = useState<Record<number, Decision>>({}),
    [conflict, setConflict] = useState<number[]>([]),
    [error, fail] = useState(''),
    [negativeChallenge, setNegativeChallenge] = useState<NegativeConfirmationChallenge>(),
    [negativeConfirmation, setNegativeConfirmation] = useState<NegativeConfirmation>();
  const groupId = useId();
  function populate(rows: string[][]) {
    if (rows.length > 301) throw Error(ru.fileSize);
    if (rows.length < 2 || rows[0]!.length < 2) throw Error();
    set(rows);
    bind(guess(rows[0]!));
  }
  async function load(action: () => Promise<string[][]>) {
    wait(true);
    set([]);
    fail('');
    check(undefined);
    try {
      populate(await action());
    } catch (e) {
      fail(message(e) === ru.fileSize ? ru.fileSize : operationsRu.fileBad);
    } finally {
      wait(false);
    }
  }
  async function file(f?: File) {
    labelFile(f?.name ?? '');
    status(false);
    assign('');
    dates('auto');
    units('auto');
    setBook(undefined);
    setRaw(undefined);
    change('0');
    split('auto');
    set([]);
    fail('');
    setConflict([]);
    check(undefined);
    if (!f) return;
    await load(async () => {
      if (f.size > 5 * 1024 * 1024) throw Error();
      const bytes = await f.arrayBuffer();
      if (/\.xlsx$/i.test(f.name)) {
        const reader = await readWorkbook(bytes);
        setBook(reader);
        return reader.load(0);
      }
      if (!/\.csv$/i.test(f.name)) throw Error();
      setRaw(bytes);
      return csv(bytes, 'auto');
    });
  }
  async function applyPreview(
    rows: Row[],
    numbers: number[],
    errors: string[],
    previous?: { review: Review; decisions: Record<number, Decision>; selected: number[] },
  ) {
    if (new TextEncoder().encode(JSON.stringify(rows)).length > 90000) throw Error(ru.fileSize);
    const response = rows.length
      ? await portfolioClient.importPreview(p.id, { rows })
      : { token: '', duplicates: [], rows: [] };
    const nextDecisions: Record<number, Decision> = {};
    rows.forEach((row, index) => {
      const info = response.rows[index]!;
      let decision = defaultDecision(row, info, response.duplicates, index);
      const prior = previous?.decisions[index];
      if (prior) {
        if (prior.planId === null) decision = { planId: null, completion: 'finish' };
        else {
          const plan = planById(info, prior.planId);
          if (plan) {
            const less = BigInt(row.amount) < BigInt(plan.outstanding);
            decision = {
              planId: plan.id,
              completion: less ? prior.completion : 'finish',
              ...(less && prior.completion === 'partial' && prior.nextDate ? { nextDate: prior.nextDate } : {}),
            };
          } else decision = { planId: null, completion: 'finish' };
        }
      }
      nextDecisions[index] = decision;
    });
    const nextSelected = previous
      ? rows
          .map((_, index) => index)
          .filter(
            (index) =>
              previous.selected.includes(index) ||
              (!response.duplicates.includes(index) &&
                !(response.rows[index]!.classification === 'plan-match' && response.rows[index]!.ambiguous) &&
                response.rows[index]!.classification !== 'already-recorded'),
          )
      : defaultSelected(rows, response.rows, response.duplicates);
    check({
      rows,
      numbers,
      errors,
      token: response.token,
      duplicates: response.duplicates,
      info: response.rows,
    });
    setDecisions(nextDecisions);
    select(nextSelected);
  }
  async function preview() {
    const rows: Row[] = [],
      numbers: number[] = [],
      errors: string[] = [];
    table.slice(1).forEach((cells, i) => {
      const result = parseRow(cells, map, p, format, book?.old ?? false, decimal, account, actual);
      if (result.row) {
        rows.push(result.row);
        numbers.push(i + 2);
      } else errors.push(operationsRu.fileLine + ' ' + (i + 2) + ' · ' + result.error);
    });
    wait(true);
    fail('');
    setConflict([]);
    setNegativeChallenge(undefined);
    setNegativeConfirmation(undefined);
    try {
      await applyPreview(rows, numbers, errors);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  async function refreshPreview() {
    if (!review) return;
    wait(true);
    fail('');
    setConflict([]);
    try {
      await applyPreview(review.rows, review.numbers, review.errors, { review, decisions, selected });
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  function choosePlan(index: number, planId: string | null) {
    if (!review) return;
    const row = review.rows[index]!,
      info = review.info[index]!;
    const chosen = planById(info, planId);
    setDecisions((current) => ({
      ...current,
      [index]: chosen
        ? {
            planId: chosen.id,
            completion: BigInt(row.amount) < BigInt(chosen.outstanding) ? 'partial' : 'finish',
          }
        : { planId: null, completion: 'finish' },
    }));
    if (chosen)
      select((current) => (current.includes(index) ? current : [...current, index].sort((a, b) => a - b)));
  }
  function chooseCompletion(index: number, completion: 'partial' | 'finish') {
    setDecisions((current) => {
      const decision = current[index] ?? { planId: null, completion: 'finish' };
      return {
        ...current,
        [index]: {
          ...decision,
          completion,
          ...(completion === 'finish' ? { nextDate: undefined } : {}),
        },
      };
    });
  }
  function setNextDate(index: number, value: string) {
    setDecisions((current) => {
      const decision = current[index] ?? { planId: null, completion: 'finish' };
      return { ...current, [index]: { ...decision, nextDate: value || undefined } };
    });
  }
  function toggle(index: number, checked: boolean) {
    select((current) =>
      checked
        ? current.includes(index)
          ? current
          : [...current, index].sort((a, b) => a - b)
        : current.filter((value) => value !== index),
    );
  }
  async function commit(r: Review) {
    wait(true);
    fail('');
    setConflict([]);
    const choices: ImportChoice[] = [];
    for (const index of selected) {
      const row = r.rows[index]!,
        info = r.info[index]!;
      const decision = decisions[index] ?? defaultDecision(row, info, r.duplicates, index);
      const plan = planById(info, decision.planId);
      if (!plan) {
        choices.push({ index, action: 'create' });
        continue;
      }
      const partial = BigInt(row.amount) < BigInt(plan.outstanding) && decision.completion === 'partial';
      choices.push({
        index,
        action: 'confirm',
        planId: plan.id,
        completion: partial ? 'partial' : 'finish',
        ...(partial && decision.nextDate ? { nextDate: decision.nextDate } : {}),
      });
    }
    try {
      const result = await portfolioClient.importConfirm(
        p.id,
        negativeWritePayload(
          {
            rows: r.rows,
            selected,
            choices,
            confirm: r.token,
          },
          negativeConfirmation,
        ),
      );
      finish(result);
    } catch (e) {
      const failure = negativeFailure(e);
      if (failure) {
        fail(failure.message);
        setNegativeChallenge(failure.challenge);
      } else if (e instanceof PortfolioClientError && e.kind === 'file-stale') {
        setConflict(e.conflictRows?.length ? e.conflictRows : selected);
        fail(operationsRu.fileConflictReview);
        setNegativeChallenge(undefined);
      } else {
        fail(message(e));
        setNegativeChallenge(undefined);
      }
    } finally {
      wait(false);
    }
  }
  function renderRow(r: Row, index: number) {
    if (!review) return null;
    const info = review.info[index]!;
    const decision = decisions[index] ?? defaultDecision(r, info, review.duplicates, index);
    const plan = planById(info, decision.planId);
    const status =
      info.classification === 'already-recorded'
        ? operationsRu.fileStatusRecorded
        : info.classification === 'plan-match'
          ? operationsRu.fileStatusMatch
          : operationsRu.fileStatusNew;
    const amount = BigInt(r.amount);
    const less = !!plan && amount < BigInt(plan.outstanding);
    const more = !!plan && amount > BigInt(plan.outstanding);
    const remainder = plan ? BigInt(plan.outstanding) - amount : 0n;
    const accountName = p.accounts.find((item) => item.id === r.accountId)?.name ?? ru.noAccount;
    const categoryName = r.categoryId
      ? (p.categories.find((item) => item.id === r.categoryId)?.name ?? ru.noCategory)
      : ru.noCategory;
    const planAccount = plan
      ? (p.accounts.find((item) => item.id === plan.accountId)?.name ?? ru.noAccount)
      : ru.noAccount;
    const planCategory = plan?.categoryId
      ? (p.categories.find((item) => item.id === plan.categoryId)?.name ?? ru.noCategory)
      : null;
    const dateDelta =
      plan && plan.dateDeltaDays !== 0
        ? ` · ${Math.abs(plan.dateDeltaDays)} ${operationsRu.fileDays} ${
            plan.dateDeltaDays > 0 ? operationsRu.fileDaysAfter : operationsRu.fileDaysBefore
          }`
        : '';
    const amountDelta = plan ? BigInt(plan.amountDelta) : 0n;
    const amountDeltaText =
      amountDelta !== 0n
        ? ` · ${
            amountDelta < 0n ? operationsRu.fileAmountLessDiff : operationsRu.fileAmountMoreDiff
          } ${rubles(String(amountDelta < 0n ? -amountDelta : amountDelta))}`
        : '';
    const conflictRow = conflict.includes(index);
    return (
      <div
        className={`import-row${conflictRow ? ' is-conflict' : ''}`}
        key={index}
        role="group"
        aria-label={`${operationsRu.fileLine} ${review.numbers[index]}`}
      >
        <input
          type="checkbox"
          aria-label={`${operationsRu.fileChoose}: ${review.numbers[index]}`}
          checked={selected.includes(index)}
          onChange={(event) => toggle(index, event.target.checked)}
        />
        <div className="import-row-body">
          <div className="import-row-head">
            <span className={`import-badge is-${info.classification}`}>{status}</span>
            <span className="import-row-title">
              {review.numbers[index]} · {r.name || ru.opTypes[r.kind as keyof typeof ru.opTypes]}
            </span>
            <strong>
              {r.kind === 'EXPENSE' ? '−' : '+'}
              {rubles(r.amount)}
            </strong>
          </div>
          <small>
            {formatDmy(r.date)} · {accountName} · {categoryName} · {r.done ? ru.performed : ru.plannedStatus}
          </small>
          {conflictRow && <b className="error">⚠ {operationsRu.fileConflictRow}</b>}
          {info.duplicate && !conflictRow && <b className="error">⚠ {operationsRu.fileDuplicate}</b>}
          {info.classification === 'already-recorded' && <small>{operationsRu.fileAlreadyHint}</small>}
          {info.classification === 'plan-match' && info.ambiguous && (
            <p className="import-warning" role="note">
              {operationsRu.fileAmbiguous}
            </p>
          )}
          {plan && (
            <>
              <dl className="import-compare">
                <div>
                  <dt>{operationsRu.fileFact}</dt>
                  <dd>
                    {formatDmy(r.date)} · {rubles(r.amount)}
                  </dd>
                  <dd>{accountName}</dd>
                  <dd>
                    {r.name || ru.opTypes[r.kind as keyof typeof ru.opTypes]}
                    {r.categoryId ? ' · ' + categoryName : ''}
                  </dd>
                </div>
                <div>
                  <dt>{operationsRu.filePlan}</dt>
                  <dd>
                    {formatDmy(plan.due)} · {rubles(plan.amount)}
                  </dd>
                  <dd>
                    {operationsRu.filePlanOutstanding} · {rubles(plan.outstanding)}
                  </dd>
                  <dd>
                    {planAccount} · {plan.name || ru.opTypes[plan.kind]}
                    {planCategory ? ' · ' + planCategory : ''}
                  </dd>
                  {plan.paid !== '0' && (
                    <dd>
                      {operationsRu.filePlanPaid} · {rubles(plan.paid)}
                    </dd>
                  )}
                  {plan.tags.length > 0 && <dd>{plan.tags.join(', ')}</dd>}
                </div>
              </dl>
              <small>
                {operationsRu.fileWhyMatch}: {plan.reasons.map((reason) => reasonLabels[reason]).join(' · ')}
                {dateDelta}
                {amountDeltaText}
              </small>
            </>
          )}
          {info.classification === 'plan-match' && (
            <fieldset className="import-options">
              <legend>{operationsRu.fileChoosePlan}</legend>
              {info.plans.map((option) => (
                <label className="import-option" key={option.id}>
                  <input
                    type="radio"
                    name={`import-plan-${groupId}-${index}`}
                    checked={decision.planId === option.id}
                    onChange={() => choosePlan(index, option.id)}
                  />
                  <span>
                    <strong>{option.name || ru.opTypes[option.kind]}</strong> · {formatDmy(option.due)} ·{' '}
                    {rubles(option.amount)} · {operationsRu.filePlanOutstanding} {rubles(option.outstanding)}
                    {option.id === info.suggestedPlanId && <> · {operationsRu.fileSuggested}</>}
                  </span>
                </label>
              ))}
              <label className="import-option">
                <input
                  type="radio"
                  name={`import-plan-${groupId}-${index}`}
                  checked={decision.planId === null}
                  onChange={() => choosePlan(index, null)}
                />
                <span>{operationsRu.fileKeepSeparate}</span>
              </label>
            </fieldset>
          )}
          {plan && less && (
            <fieldset className="import-options import-completion">
              <legend>{operationsRu.smallerAmount}</legend>
              <label className="import-option">
                <input
                  type="radio"
                  name={`import-completion-${groupId}-${index}`}
                  checked={decision.completion === 'partial'}
                  onChange={() => chooseCompletion(index, 'partial')}
                />
                <span>
                  {operationsRu.filePartialChoice} · {operationsRu.filePartialHint} {rubles(String(remainder))}
                </span>
              </label>
              <label className="import-option">
                <input
                  type="radio"
                  name={`import-completion-${groupId}-${index}`}
                  checked={decision.completion === 'finish'}
                  onChange={() => chooseCompletion(index, 'finish')}
                />
                <span>
                  {operationsRu.fileFinishChoice} · {operationsRu.fileFinishHint}
                </span>
              </label>
              {decision.completion === 'partial' && (
                <label className="import-next-date">
                  {operationsRu.fileNextDate}
                  <input
                    type="date"
                    value={decision.nextDate ?? ''}
                    min={r.date}
                    onChange={(event) => setNextDate(index, event.target.value)}
                  />
                </label>
              )}
            </fieldset>
          )}
          {plan && more && <small>{operationsRu.fileOverpayHint}</small>}
          {plan && !less && !more && <small>{operationsRu.fileExactHint}</small>}
          {info.classification === 'plan-match' && !plan && <small>{operationsRu.filePlanHint}</small>}
        </div>
      </div>
    );
  }
  if (review) {
    const groups: ImportPreviewRow['classification'][] = ['already-recorded', 'plan-match', 'new'];
    const labels: Record<ImportPreviewRow['classification'], string> = {
      'already-recorded': operationsRu.fileStatusRecorded,
      'plan-match': operationsRu.fileStatusMatch,
      new: operationsRu.fileStatusNew,
    };
    return (
      <div>
        <h3>{operationsRu.fileReview}</h3>
        <small>
          {filename}
          {book ? ' · ' + book.sheets[+sheet]!.name : ''}
        </small>
        <p>
          {operationsRu.fileChoose} · {selected.length} • {operationsRu.fileDuplicates} · {review.duplicates.length}{' '}
          • {operationsRu.fileInvalid} · {review.errors.length}
        </p>
        <small>{operationsRu.fileHintReview}</small>
        <div className="exchange-list">
          {review.errors.map((e) => (
            <p className="error" key={e}>
              {e}
            </p>
          ))}
          {groups.map((classification) => {
            const indices = review.info.flatMap((item, index) =>
              item.classification === classification ? [index] : [],
            );
            if (!indices.length) return null;
            const headingId = `${groupId}-${classification}`;
            return (
              <section className="import-group" key={classification} aria-labelledby={headingId}>
                <h4 id={headingId}>
                  {labels[classification]} <span className="import-count">{indices.length}</span>
                </h4>
                {indices.map((index) => renderRow(review.rows[index]!, index))}
              </section>
            );
          })}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {(negativeChallenge || negativeConfirmation) && (
          <label className="toggle">
            <input
              type="checkbox"
              checked={!!negativeConfirmation}
              onChange={(e) =>
                setNegativeConfirmation(
                  e.target.checked && negativeChallenge ? confirmNegativeBalance(negativeChallenge) : undefined,
                )
              }
            />
            {operationsRu.fileNegative}
          </label>
        )}
        <div className="file-actions">
          <button
            className="plain"
            onClick={() => {
              check(undefined);
              fail('');
              setConflict([]);
              setNegativeChallenge(undefined);
              setNegativeConfirmation(undefined);
            }}
          >
            {operationsRu.fileBack}
          </button>
          {conflict.length > 0 && (
            <button className="secondary" onClick={() => void refreshPreview()}>
              {operationsRu.fileReviewAgain}
            </button>
          )}
          <button disabled={busy || !selected.length} onClick={() => void commit(review)}>
            {operationsRu.fileAccept}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div hidden={!!review}>
      <label>
        {operationsRu.fileLabel}
        <input type="file" accept=".csv,.xlsx" onChange={(e) => file(e.target.files?.[0])} />
      </label>
      {filename && <small>{filename}</small>}
      <small>{operationsRu.fileHint}</small>
      {book && (
        <Picker
          name={operationsRu.fileSheet}
          value={sheet}
          set={(v) => {
            status(false);
            assign('');
            change(v);
            void load(() => book.load(+v));
          }}
        >
          {book.sheets.map((s, i) => (
            <option key={i} value={i}>
              {s.name}
            </option>
          ))}
        </Picker>
      )}
      {raw && (
        <Picker
          name={operationsRu.fileDelimiter}
          value={separator}
          set={(v) => {
            split(v as Separator);
            void load(() => Promise.resolve(csv(raw, v as Separator)));
          }}
        >
          {Object.entries(operationsRu.fileSeparators).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </Picker>
      )}
      {table.length > 0 && (
        <>
          <h3>{operationsRu.fileMapping}</h3>
          <div className="file-grid">
            {fields.map((k) => (
              <Picker
                key={k}
                name={operationsRu.fileColumns[k]}
                value={String(map[k] ?? '')}
                set={(v) => bind({ ...map, [k]: v === '' ? undefined : +v })}
              >
                <option value="">{k === 'kind' ? operationsRu.fileSigned : operationsRu.fileSkip}</option>
                {table[0]!.map((n, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {n.slice(0, 40)} · {table[1]?.[i]?.slice(0, 25)}
                  </option>
                ))}
              </Picker>
            ))}
          </div>
          <div className="file-grid">
            <Picker name={operationsRu.fileDates} value={format} set={dates}>
              <option value="auto">{operationsRu.fileAuto}</option>
              <option value="DMY">31.12.2026</option>
              <option value="MDY">12/31/2026</option>
              <option value="YMD">2026-12-31</option>
            </Picker>
            <Picker name={operationsRu.fileNumber} value={decimal} set={units}>
              <option value="auto">{operationsRu.fileAuto}</option>
              <option value=",">1 234,56</option>
              <option value=".">1 234.56</option>
            </Picker>
            <Picker name={operationsRu.fileFallback} value={account} set={assign}>
              <option value="">{ru.noAccount}</option>
              {p.accounts
                .filter((a) => !a.archivedOn)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </Picker>
            <Picker name={operationsRu.fileStatus} value={String(actual)} set={(v) => status(v === 'true')}>
              <option value="false">{ru.plannedStatus}</option>
              <option value="true">{ru.performed}</option>
            </Picker>
          </div>
          <small>{operationsRu.fileAccountHint}</small>
          <button
            disabled={busy || map.date === undefined || map.amount === undefined || map.amount === map.date}
            onClick={preview}
          >
            {operationsRu.filePreview}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

function Checks({
  label,
  items,
  values,
  set,
}: {
  label: string;
  items: { id: string; name: string }[];
  values: string[] | undefined;
  set: (v: string[] | undefined) => void;
}) {
  return (
    <details className="file-check">
      <summary>
        {label} · {values?.length ?? operationsRu.fileAll}
      </summary>
      <button className="plain" onClick={() => set(undefined)}>
        {operationsRu.fileAll}
      </button>
      {items.map((item) => (
        <label key={item.id} className="toggle">
          <input
            type="checkbox"
            checked={!values || values.includes(item.id)}
            onChange={(e) => {
              const current = values ?? items.map((v) => v.id);
              set(e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id));
            }}
          />
          {item.name}
        </label>
      ))}
    </details>
  );
}
function ExportPanel({
  portfolios,
  scope,
  month,
  busy,
  wait,
}: Props & { busy: boolean; wait: (v: boolean) => void }) {
  const defaultPeriod = singleMonth(month + '-01');
  const [period, changePeriod] = useState<PeriodRange>(defaultPeriod);
  const from = period.from;
  const to = period.to;
  const [format, choose] = useState('xlsx');
  const [ids, pick] = useState<string[] | undefined>(scope.map((p) => p.id)),
    [accounts, select] = useState<string[]>(),
    [categories, filter] = useState<string[]>();
  const [error, fail] = useState(''),
    [count, show] = useState(0);
  const selected = portfolios.filter((p) => !ids || ids.includes(p.id));
  const allDates = selected.flatMap((p) => p.rows.map((row) => row.date)).sort();
  const allTime: PeriodRange | null = allDates.length
    ? { mode: 'dates', from: allDates[0]!, to: allDates[allDates.length - 1]! }
    : null;
  const options = (key: 'accounts' | 'categories') =>
    selected.flatMap((p) => p[key].map((i) => ({ id: i.id, name: p.name + ' · ' + i.name })));
  async function download() {
    wait(true);
    fail('');
    show(0);
    try {
      const rows = await portfolioClient.exportOperations({
        portfolios: selected.map((p) => p.id),
        accounts,
        categories,
        from,
        to,
      });
      if (!rows.length) throw Error(operationsRu.fileNone);
      saveFile(rows, format, from + '_' + to);
      show(rows.length);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="file-grid">
        <div className="file-period">
          <PeriodPicker
            value={period}
            onApply={changePeriod}
            onReset={() => changePeriod(defaultPeriod)}
            canReset={
              period.mode !== defaultPeriod.mode ||
              period.from !== defaultPeriod.from ||
              period.to !== defaultPeriod.to
            }
            ariaLabel={ru.period}
            allowAllTime
            allTime={allTime}
          />
        </div>
      </div>
      <Picker name={operationsRu.fileFormats} value={format} set={choose}>
        {['xlsx', 'csv', 'json'].map((f) => (
          <option key={f} value={f}>
            {f.toUpperCase()}
          </option>
        ))}
      </Picker>
      <Checks
        label={operationsRu.portfolios}
        items={portfolios}
        values={ids}
        set={(v) => {
          pick(v);
          select(undefined);
          filter(undefined);
        }}
      />
      <Checks label={ru.accounts} items={options('accounts')} values={accounts} set={select} />
      <Checks label={ru.categories} items={options('categories')} values={categories} set={filter} />
      <small>{operationsRu.fileExportHint}</small>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {count > 0 && (
        <p role="status">
          {operationsRu.fileTotal} · {count}
        </p>
      )}
      <button
        disabled={
          busy ||
          !from ||
          !to ||
          from > to ||
          !selected.length ||
          accounts?.length === 0 ||
          categories?.length === 0
        }
        onClick={download}
      >
        {operationsRu.fileDownload}
      </button>
    </>
  );
}
export function Exchange(props: Props) {
  const [mode, open] = useState<'import' | 'export'>(),
    [id, pick] = useState(''),
    [busy, wait] = useState(false),
    [result, done] = useState<{ created: number; confirmed: number }>();
  const writable = props.portfolios.filter((p) => !p.archived && p.role !== 'VIEWER');
  const p = writable.find((p) => p.id === id);
  return (
    <>
      {writable.length > 0 && (
        <button
          className="secondary"
          onClick={() => {
            props.onOpenImport?.();
            pick(writable.find((p) => props.scope.includes(p))?.id ?? writable[0]!.id);
            done(undefined);
            open('import');
          }}
        >
          {operationsRu.fileImport}
        </button>
      )}
      <button className="secondary" onClick={() => open('export')}>
        {operationsRu.fileExport}
      </button>
      {mode && (
        <Dialog
          close={() => {
            if (!busy) open(undefined);
          }}
        >
          <h2>{mode === 'import' ? operationsRu.fileImport : operationsRu.fileExport}</h2>
          <fieldset className="file-panel" disabled={busy}>
            {mode === 'export' ? (
              <ExportPanel {...props} busy={busy} wait={wait} />
            ) : result ? (
              <>
                {result.created > 0 && (
                  <p role="status">
                    {operationsRu.fileDone} · {result.created}
                  </p>
                )}
                {result.confirmed > 0 && (
                  <p role="status">
                    {operationsRu.fileConfirmed} · {result.confirmed}
                  </p>
                )}
                <button onClick={() => open(undefined)}>{ru.close}</button>
              </>
            ) : (
              <>
                <Picker name={operationsRu.filePortfolio} value={id} set={pick}>
                  {writable.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Picker>
                {p ? (
                  <ImportPanel
                    key={p.id}
                    p={p}
                    wait={wait}
                    busy={busy}
                    finish={(summary) => {
                      done(summary);
                      props.reload();
                    }}
                  />
                ) : (
                  <p>{operationsRu.fileNoAccess}</p>
                )}
              </>
            )}
          </fieldset>
        </Dialog>
      )}
    </>
  );
}
