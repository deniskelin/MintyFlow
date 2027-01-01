import { currencyRu } from './currency-ru';
import { lazySection } from './lazy-section';
import { navRu } from './navigation.ru';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { actions, Icon, type NavigationPage, type QuickAction } from './navigation';
import { WorkspaceSidebar } from './workspace-sidebar';
import { useNavigation, useDestination, type SidebarPages } from './navigation-context';
import { FormSection } from './form-section';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import { operationsRu } from './operations-ru';
import { Dialog, rubles, kopecks } from './finance';
import { selectionLabel, workspaceScope } from './workspace-scope';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import {
  confirmNegativeBalance,
  negativeFailure,
  negativeWritePayload,
  type NegativeConfirmationChallenge,
} from './negative-confirmation';
import { accountLabel, today } from './account-shared';
import type { Data, Portfolio } from './workspace';
import './journal.css';
import { TransferForm } from './transfer';

import './snapshots.css';
import './month-close.css';
import './scenarios.css';
import './forecast.css';
import './calendar.css';
import { Warning, warningKind } from './spending';
import { purchaseErrorMessage, type PurchaseDraft } from './purchase-check';
import { GapRepairAction } from './gap-repair';
import {
  Regular,
  ScheduleFields,
  defaultSchedule,
  describeSchedule,
  dottedDate,
  scheduleError,
  type DateRow,
  type ScheduleRule,
  type SeriesTarget,
} from './series';
import { History } from './history';
import { Batch, Classification, Reuse, Templates, tags, splitValues, type Seed } from './operation-tools';
import { CancelRemainder, DeleteOperation, Progress, RefundForm, RemainderOptions } from './remainder';
import { DatePicker, PeriodPicker } from './date-picker';
import type { Jump } from './dashboard';
import { insightsRu } from './insights-ru';
import { singleMonth, type PeriodRange } from './period';
import { payerName } from './payers';
import type { Entry as ContractEntry } from './contracts';
import { formValues } from './api';
const Exchange = lazySection(async () => (await import('./exchange')).Exchange);
const Forecast = lazySection(async () => (await import('./forecast')).Forecast);

type Kind = keyof typeof ru.opTypes;
export type Entry = ContractEntry;
function dateLabel(date: string, full = false) {
  return new Date(date + 'T12:00:00')
    .toLocaleDateString('ru-RU', full ? {} : { day: 'numeric', month: 'short' })
    .replace(/\.$/, '');
}
export function details(row: Entry, portfolio: Portfolio) {
  const category = row.splits.length
    ? row.splits.map((s) => portfolio.categories.find((c) => c.id === s.categoryId)?.name).join(' · ')
    : portfolio.categories.find((c) => c.id === row.categoryId)?.name;
  const target = portfolio.accounts.find((a) => a.id === row.accountId);
  const account = target ? accountLabel(target) : undefined;
  if (row.kind.startsWith('ADJUST_')) return { title: ru.adjustment, line: account ?? ru.opAccount, account };
  if (row.transfer) {
    const title = row.detached
      ? row.kind === 'TRANSFER_IN'
        ? operationsRu.removedSource
        : operationsRu.removedTarget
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
export type Draft = {
  accountId?: string;
  action?: QuickAction | undefined;
  date?: string;
  portfolioId: string;
  entry?: Entry;
  seed?: Seed;
  purchase?: PurchaseDraft;
};

export function OperationForm({
  copy,
  draft,
  portfolios,
  all,
  date,
  close,
  saved,
  manageSeries,
}: {
  draft: Draft;
  copy: (seed: Seed) => void;
  portfolios: Portfolio[];
  all: Portfolio[];
  date: string;
  close: () => void;
  saved: (date: string) => void;
  manageSeries?: ((target: SeriesTarget) => void) | undefined;
}) {
  const row = draft.entry;
  const seed = draft.seed;
  const adjustment = !!row && row.kind.startsWith('ADJUST_');
  const [portfolioId, select] = useState(draft.portfolioId);
  const item = portfolios.find((p) => p.id === portfolioId);
  const [done, setDone] = useState(!!row || draft.action === 'EXPENSE' || draft.action === 'INCOME');
  const [error, setError] = useState('');
  const [negativeChallenge, setNegativeChallenge] = useState<NegativeConfirmationChallenge>();
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  function clearError(value: string) {
    setError(value);
    setNegativeChallenge(undefined);
  }
  useEffect(() => {
    if (!busy && error) errorRef.current?.focus();
  }, [busy, error]);
  const [kind, setKind] = useState<Kind>(
    (row ?? seed)?.kind === 'INCOME' || draft.action === 'INCOME' ? 'INCOME' : 'EXPENSE',
  );
  const [adjustKind, setAdjustKind] = useState<'ADJUST_UP' | 'ADJUST_DOWN'>(
    row?.kind === 'ADJUST_UP' ? 'ADJUST_UP' : 'ADJUST_DOWN',
  );
  const [transfer, setTransfer] = useState(
    !!row?.group || !!seed?.from || draft.action === 'transfer' || draft.action === 'payment',
  );
  const [refund, setRefund] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleRule>();
  const [previewRows, setPreviewRows] = useState<DateRow[]>();
  const [showAllPreview, expandPreview] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const actualValue = row?.actual ? (BigInt(row.delta) < 0n ? String(-BigInt(row.delta)) : row.delta) : '';
  const [amountText, setAmountText] = useState(
    row ? rubles(row.actual ? actualValue : row.outstanding, false) : seed ? rubles(seed.amount, false) : '',
  );
  const [accountId, setAccountId] = useState(row?.accountId ?? seed?.accountId ?? draft.accountId ?? '');
  const [nameText, setNameText] = useState(row?.actual ? row.name : (seed?.name ?? ''));
  const [opDate, setOpDate] = useState(row ? (row.actual ? row.date : today()) : date);
  const purchaseKey = useRef(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'purchase-' + Date.now(),
  );
  const [payerId, setPayerId] = useState(row?.payerId ?? '');
  const markDone = done && !repeat;
  const scheduleKey = schedule ? JSON.stringify(schedule) : '';
  useEffect(() => {
    if (!repeat || !schedule || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.start)) {
      setPreviewRows(undefined);
      setPreviewError('');
      return;
    }
    if (schedule.unit === 'DATES' && !(schedule.dates ?? []).length) {
      setPreviewRows(undefined);
      setPreviewError('');
      return;
    }
    const invalid = scheduleError(schedule);
    if (invalid) {
      setPreviewRows(undefined);
      setPreviewError(invalid);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const rows: DateRow[] = await portfolioClient.previewSeries(portfolioId, schedule);
          if (!active) return;
          setPreviewRows(rows);
          setPreviewError(rows.length ? '' : operationsRu.emptyDates);
          expandPreview(false);
        } catch (e) {
          if (!active) return;
          setPreviewRows(undefined);
          setPreviewError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
        }
      })();
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [repeat, scheduleKey, portfolioId]);
  if (transfer)
    return (
      <TransferForm
        payment={draft.action === 'payment'}
        seed={seed}
        copy={copy}
        portfolios={all}
        initial={portfolioId}
        initialFrom={draft.accountId}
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
  const foreign = !!row && item.accounts.some((a) => a.id === row.accountId && a.fx);
  const editingActual =
    !!row &&
    row.actual &&
    canWrite(item) &&
    !foreign &&
    !row.group &&
    !row.sourceId &&
    !!row.paymentId &&
    (adjustment || row.kind === 'INCOME' || row.kind === 'EXPENSE');
  const readOnly = !!row && (foreign || !canWrite(item) || (row.actual && !editingActual));
  const info = row && details(row, item);
  const actualSeed: Seed | undefined =
    editingActual && row
      ? {
          name: row.name,
          kind: row.kind,
          accountId: row.accountId,
          categoryId: row.categoryId,
          comment: row.comment,
          amount: actualValue,
          tags: row.tags,
          splits: row.allocations.length ? row.allocations : row.splits,
        }
      : undefined;
  const accounts = item.accounts.filter(
    (a) =>
      !a.fx &&
      !a.archivedOn &&
      !['BROKERAGE', 'RECEIVABLE', 'LOAN'].includes(item.types.find((t) => t.id === a.typeId)!.base),
  );
  const purchase = row?.sourceId ? item.rows.find((r) => r.id === row.sourceId && r.actual) : row;
  const available =
    purchase?.kind === 'EXPENSE' && purchase.actual && canWrite(item)
      ? item.rows
          .filter((r) => r.sourceId === purchase.id)
          .reduce((sum, r) => sum - BigInt(r.delta), BigInt(purchase.paid))
      : 0n;
  if (refund && purchase)
    return (
      <RefundForm
        row={purchase}
        duplicate={row?.sourceId ? row : undefined}
        accounts={accounts}
        saved={saved}
        close={close}
        available={String(available)}
      />
    );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = formValues(form);
    setBusy(true);
    try {
      const amount = kopecks(String(values.amount));
      if (repeat) {
        if (!schedule) throw new Error(operationsRu.emptyDates);
        const invalid = scheduleError(schedule);
        if (invalid) throw new Error(invalid);
        if (amount === '0') throw new Error(ru.invalidMoney);
        const recurringSchedule = { ...schedule, start: opDate };
        const preview: DateRow[] = await portfolioClient.previewSeries(portfolioId, recurringSchedule);
        if (!preview.length) throw new Error(operationsRu.emptyDates);
        const categoryId = String(values.categoryId ?? '');
        const category = item?.categories.find((c) => c.id === categoryId);
        const fallback = ru.opTypes[kind] + (category ? ' · ' + category.name : '');
        const name = String(values.name ?? '').trim() || fallback;
        await portfolioClient.createSeries(portfolioId, {
          name,
          kind,
          amount,
          date: opDate,
          accountId: values.accountId ?? '',
          categoryId,
          comment: values.comment ?? '',
          tags: tags(String(values.tags ?? '')),
          schedule: recurringSchedule,
          ...(kind === 'EXPENSE' ? { payerId: values.payerId || null } : {}),
        });
      } else if (!row && draft.purchase) {
        const purchase = draft.purchase;
        const accountId = String(values.accountId ?? '');
        const categoryId = String(values.categoryId ?? '') || null;
        const changed =
          amount !== purchase.price ||
          opDate !== purchase.date ||
          accountId !== purchase.accountId ||
          categoryId !== purchase.categoryId;
        let target = {
          date: purchase.date,
          slot: purchase.slot,
          token: purchase.token,
          price: purchase.price,
          accountId: purchase.accountId,
          categoryId: purchase.categoryId,
          before: purchase.before,
        };
        if (changed) {
          const checked = await portfolioClient.purchaseCheck(portfolioId, {
            today: purchase.today,
            through: purchase.through,
            price: amount,
            accountId,
            categoryId,
            ...(purchase.before ? { before: purchase.before } : {}),
            date: opDate,
          });
          if (checked.status !== 'OK' || !checked.complete || !checked.requested?.available || !checked.token)
            throw new Error(purchaseErrorMessage(checked));
          target = {
            date: checked.requested.date,
            slot: checked.requested.slot,
            token: checked.token,
            price: amount,
            accountId,
            categoryId,
            before: purchase.before,
          };
        }
        await portfolioClient.savePurchase(
          portfolioId,
          {
            today: purchase.today,
            through: purchase.through,
            price: target.price,
            accountId: target.accountId,
            categoryId: target.categoryId,
            ...(target.before ? { before: target.before } : {}),
            date: target.date,
            slot: target.slot,
            token: target.token,
            name: String(values.name ?? ''),
            comment: String(values.comment ?? ''),
            tags: tags(String(values.tags ?? '')),
          },
          purchaseKey.current,
        );
      } else {
        const challenge = negativeChallenge ? confirmNegativeBalance(negativeChallenge) : undefined;
        if (row?.actual) {
          const splits = adjustment ? undefined : splitValues(form, amount);
          const body = negativeWritePayload(
            {
              ...values,
              ...(adjustment
                ? { kind: adjustKind }
                : {
                    tags: tags(String(values.tags ?? '')),
                    splits: splits ?? [],
                    categoryId: splits && splits.length ? '' : String(values.categoryId ?? ''),
                  }),
              paymentId: row.paymentId,
              expectedPaid: row.paid,
              ...(row.revision !== undefined ? { revision: row.revision } : {}),
              amount,
            },
            challenge,
          );
          await portfolioClient.editOperation(portfolioId, row.id, body);
        } else {
          const body = negativeWritePayload(
            {
              ...values,
              tags: tags(String(values.tags ?? '')),
              splits: splitValues(form, amount),
              expectedPaid: row?.paid,
              kind,
              done,
              amount,
            },
            challenge,
          );
          if (row) await portfolioClient.confirmOperation(portfolioId, row.id, body);
          else await portfolioClient.createOperation(portfolioId, body);
        }
      }
      saved(opDate);
    } catch (e) {
      const failure = negativeFailure(e);
      if (failure) {
        setError(failure.message);
        setNegativeChallenge(failure.challenge);
      } else {
        setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
        setNegativeChallenge(undefined);
      }
      setBusy(false);
    }
  }
  const visiblePreview = previewRows?.slice(0, showAllPreview ? undefined : 5) ?? [];
  const payers = item.payers ?? [];
  async function savePayer() {
    if (!row) return;
    setBusy(true);
    clearError('');
    try {
      await portfolioClient.setOperationPayer(portfolioId, row.id, { payerId: payerId || null });
      saved(opDate);
    } catch (e) {
      clearError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  let previewTotal = rubles('0');
  try {
    previewTotal = rubles(String(BigInt(kopecks(amountText)) * BigInt(visiblePreview.length)));
  } catch {
    // Сумма ещё вводится — показываем нулевой итог до корректного значения.
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="operation-form" onSubmit={submit} onChange={() => clearError('')}>
        <h2>{info?.title ?? operationsRu.createOperation}</h2>
        {row && (
          <div className="plan-info">
            <small>
              {item.name} · {info?.line}
            </small>
            <p>
              {operationsRu.originalPlan} · {dateLabel(row.planned, true)} · {rubles(row.amount)}
            </p>
            {row.actual && (
              <p>
                {operationsRu.actualResult} · {dateLabel(row.date, true)} · {rubles(row.delta)}
              </p>
            )}
            {info?.account && <p>{info.account}</p>}
            {row.payerId && payerName(item, row.payerId) && (
              <p>
                {operationsRu.payer}: {payerName(item, row.payerId)}
              </p>
            )}
            {!row.actual &&
              row.kind === 'EXPENSE' &&
              !row.group &&
              !item.archived &&
              item.role !== 'VIEWER' &&
              payers.length > 0 && (
                <div className="payer-editor">
                  <label>
                    {operationsRu.payerLabel}
                    <select name="planPayerId" value={payerId} onChange={(e) => setPayerId(e.target.value)}>
                      <option value="">{operationsRu.payerUnassigned}</option>
                      {payers.map((payer) => (
                        <option key={payer.id} value={payer.id}>
                          {payer.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {payerId !== (row.payerId ?? '') && (
                    <button type="button" className="secondary" disabled={busy} onClick={() => void savePayer()}>
                      {operationsRu.savePayer}
                    </button>
                  )}
                  <small>{operationsRu.payerHint}</small>
                </div>
              )}
            {row.allocations.map((s) => (
              <p key={s.categoryId}>
                {item.categories.find((c) => c.id === s.categoryId)?.name} · {rubles(s.amount)}
              </p>
            ))}
            {row.tags.length > 0 && <p>{row.tags.map((t) => '#' + t).join(' ')}</p>}
            <Progress row={row} />
            {row.comment && <p>{row.comment}</p>}
            {!row.included && <p>{ru.excludedOp}</p>}
          </div>
        )}
        {(foreign || (!row && item.accounts.some((a) => a.fx))) && <small>{currencyRu.viaAccount}</small>}
        {!foreign && available > 0n && (
          <button type="button" onClick={() => setRefund(true)}>
            {row?.sourceId ? operationsRu.duplicateOp : operationsRu.planRefund}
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
                {portfolios.filter(canWrite).length > 1 && (
                  <label>
                    {operationsRu.opPortfolio}
                    <select
                      value={portfolioId}
                      onChange={(event) => {
                        select(event.target.value);
                        setAccountId(
                          event.target.value === draft.portfolioId
                            ? (seed?.accountId ?? draft.accountId ?? '')
                            : '',
                        );
                      }}
                    >
                      {portfolios.filter(canWrite).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            ) : (
              <h3>{row.actual ? operationsRu.editOperation : operationsRu.actualOperation}</h3>
            )}
            {editingActual && adjustment && (
              <label>
                {operationsRu.adjustDirection}
                <select
                  name="kind"
                  value={adjustKind}
                  onChange={(event) => setAdjustKind(event.target.value as 'ADJUST_UP' | 'ADJUST_DOWN')}
                >
                  <option value="ADJUST_DOWN">{operationsRu.adjustDown}</option>
                  <option value="ADJUST_UP">{operationsRu.adjustUp}</option>
                </select>
              </label>
            )}
            {editingActual && <p>{operationsRu.editActualHint}</p>}
            <label>
              {ru.opAmount}
              <MoneyInput autoFocus required name="amount" value={amountText} onValueChange={setAmountText} />
            </label>
            <label>
              {repeat ? operationsRu.startSeries : ru.opDate}
              <DatePicker
                name="date"
                value={opDate}
                onChange={(next) => next && setOpDate(next)}
                required
                ariaLabel={repeat ? operationsRu.startSeries : ru.opDate}
              />
            </label>
            <div key={item.id}>
              <label>
                {ru.opAccount}
                <select
                  name="accountId"
                  required={markDone}
                  value={accountId}
                  onChange={(event) => setAccountId(event.target.value)}
                >
                  <option value="">{markDone ? operationsRu.pickAccount : ru.noAccount}</option>
                  {accounts.map((a) => (
                    <option value={a.id} key={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
                </select>
              </label>
              {!row && kind === 'EXPENSE' && !markDone && payers.length > 0 && (
                <label>
                  {operationsRu.payerLabel}
                  <select name="payerId" value={payerId} onChange={(e) => setPayerId(e.target.value)}>
                    <option value="">{operationsRu.payerUnassigned}</option>
                    {payers.map((payer) => (
                      <option key={payer.id} value={payer.id}>
                        {payer.name}
                      </option>
                    ))}
                  </select>
                  <small>{operationsRu.payerHint}</small>
                </label>
              )}
              {(!row || row.actual) && !adjustment && (
                <Classification
                  name={nameText}
                  kind={kind}
                  accounts={accounts}
                  accountId={accountId}
                  setAccountId={setAccountId}
                  done={done}
                  item={item}
                  seed={actualSeed ?? (portfolioId === draft.portfolioId ? seed : undefined)}
                  recurring={repeat}
                >
                  <label>
                    {ru.opTitle}
                    <input
                      name="name"
                      maxLength={120}
                      value={nameText}
                      onChange={(e) => setNameText(e.target.value)}
                    />
                  </label>
                  <label>
                    {ru.opComment}
                    <input
                      name="comment"
                      maxLength={2000}
                      defaultValue={row?.actual ? row.comment : seed?.comment}
                    />
                  </label>
                  {!row && !repeat && (
                    <label className="toggle">
                      <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
                      {operationsRu.markActual}
                    </label>
                  )}
                  {!row && (
                    <label className="toggle">
                      <input
                        type="checkbox"
                        name="repeat"
                        checked={repeat}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setRepeat(checked);
                          if (checked) {
                            setSchedule(defaultSchedule(opDate));
                            setPreviewRows(undefined);
                            setPreviewError('');
                          } else {
                            setSchedule(undefined);
                            setPreviewRows(undefined);
                            setPreviewError('');
                          }
                        }}
                      />
                      {operationsRu.repeat}
                    </label>
                  )}
                  {!row && repeat && (
                    <div className="series repeat-settings">
                      <ScheduleFields start={opDate} onChange={setSchedule} />
                      {schedule && <p className="series-description">{describeSchedule(schedule)}</p>}
                      {previewError && (
                        <p role="alert" className="error">
                          {previewError}
                        </p>
                      )}
                      {visiblePreview.length > 0 && (
                        <div className="series-preview">
                          <strong>{showAllPreview ? operationsRu.allDates : operationsRu.firstDates}</strong>
                          <ol>
                            {visiblePreview.map((r) => (
                              <li key={r.slot}>
                                {r.slot !== r.date && dottedDate(r.slot) + ' → '}
                                {dottedDate(r.date)}
                                <small>
                                  {[
                                    r.slot !== r.scheduled && operationsRu.missingMoved,
                                    r.date !== r.scheduled && operationsRu.dayMoved,
                                    r.provisional && ru.provisional,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </small>
                              </li>
                            ))}
                          </ol>
                          <p>
                            {operationsRu.sumDates} · <strong>{previewTotal}</strong>
                          </p>
                          {(previewRows?.length ?? 0) > 5 && (
                            <button type="button" className="plain" onClick={() => expandPreview(!showAllPreview)}>
                              {showAllPreview ? operationsRu.firstDates : operationsRu.allDates}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </Classification>
              )}
              {editingActual && adjustment && (
                <label>
                  {ru.opComment}
                  <input name="comment" maxLength={2000} defaultValue={row.comment} />
                </label>
              )}
            </div>
            {row && !row.actual && <RemainderOptions row={row} />}
            <div className="operation-form-actions">
              {error && (
                <p role="alert" className="error" tabIndex={-1} ref={errorRef}>
                  {error}
                </p>
              )}
              {markDone && !accounts.length && <p>{operationsRu.opAccountWarning}</p>}
              <button disabled={busy || (markDone && !accounts.length)}>
                {negativeChallenge
                  ? operationsRu.allowNegative
                  : editingActual
                    ? operationsRu.saveEdit
                    : row
                      ? operationsRu.markDone
                      : ru.save}
              </button>
              {row && !row.actual && <CancelRemainder {...{ row, saved, busy, setBusy, setError: clearError }} />}
              {row && row.actual && <DeleteOperation row={row} saved={saved} />}
            </div>
          </>
        )}
        {readOnly && row?.actual && canWrite(item) && (
          <div className="operation-form-actions">
            <DeleteOperation row={row} saved={saved} />
          </div>
        )}
        {row && canWrite(item) && !row.sourceId && !row.kind.startsWith('ADJUST_') && (
          <FormSection actions>
            {row.seriesId && manageSeries && (
              <button
                type="button"
                className="secondary"
                onClick={() => manageSeries({ id: row.seriesId!, slot: row.slot ?? undefined })}
              >
                {operationsRu.manageSeries}
              </button>
            )}
            <Reuse row={row} saved={saved} copy={() => copy(row)} />
          </FormSection>
        )}
      </form>
    </Dialog>
  );
}

function AddOperation({ open }: { open: () => void }) {
  return (
    <button className="add-op" title={ru.operation} aria-label={ru.operation} onClick={open}>
      <Icon path="M5 12h14M12 5v14" />
      <span>{ru.operation}</span>
    </button>
  );
}
export function HomeActions({
  scope,
  data,
  date,
  reload,
}: {
  scope: Portfolio[];
  data: Data;
  date: string;
  reload: () => void;
}) {
  const { open } = useNavigation();
  const [draft, edit] = useState<Draft>();
  const writable = scope.find(canWrite);
  if (!writable) return null;
  const empty = !scope.some((p) =>
    p.accounts.some((a) => a.opening <= date && (!a.archivedOn || date < a.archivedOn)),
  );
  return (
    <section className="daily-actions" aria-label={operationsRu.dailyActions}>
      {empty && (
        <>
          <small>{operationsRu.emptyBalance}</small>
          <button onClick={() => open('newAccount', writable.id)}>{ru.addAccount}</button>
        </>
      )}
      {(['EXPENSE', 'INCOME', 'transfer'] as const).map((action) => (
        <button
          key={action}
          className="secondary"
          aria-label={operationsRu.quickEntry + ' ' + actions[action]}
          onClick={() => edit({ portfolioId: writable.id, action })}
        >
          {actions[action]}
        </button>
      ))}
      {draft && (
        <OperationForm
          draft={draft}
          portfolios={scope}
          all={data.portfolios}
          date={date}
          copy={(seed) => edit({ ...draft, seed })}
          close={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            reload();
          }}
        />
      )}
    </section>
  );
}

export function PortfolioNavigation({
  content,
  data,
  active,
  single,
  date,
  routes,
  reload,
  createPortfolio,
  bin,
  onCombined,
  onPortfolio,
  onLogout,
}: {
  content?: (add: ((action: QuickAction) => void) | undefined) => React.ReactNode;
  data: Data;
  single?: Portfolio | undefined;
  active: NavigationPage;
  date: string;
  routes: SidebarPages;
  onCombined: () => void;
  onPortfolio: (id: string) => void;
  reload: () => void;
  createPortfolio: React.ReactNode;
  bin: React.ReactNode;
  onLogout?: (() => void) | undefined;
}) {
  const scope = single ? [single] : workspaceScope(data).selected;
  const writable = scope.find(canWrite);
  const [draft, edit] = useState<Draft>();
  const add = writable && ((action?: QuickAction) => edit({ portfolioId: writable.id, action }));
  return (
    <>
      <WorkspaceSidebar
        data={data}
        active={active}
        navigate={routes}
        addOperation={add}
        combinedPressed={!single}
        onCombined={onCombined}
        portfolioPressed={(id) => !!single && single.id === id}
        onPortfolio={onPortfolio}
        createPortfolio={createPortfolio}
        bin={bin}
        onLogout={onLogout}
        compactMobile={!!single}
      >
        {draft && (
          <OperationForm
            draft={draft}
            portfolios={scope}
            all={data.portfolios}
            date={date}
            copy={(seed) => edit({ ...draft, seed })}
            close={() => edit(undefined)}
            saved={() => {
              edit(undefined);
              reload();
            }}
          />
        )}
      </WorkspaceSidebar>
      {content?.(add)}
    </>
  );
}
export function Journal({
  hint,
  viewerId,
  page,
  jump,
  data,
  selection,
  onSelectionChange,
  operationId,
  onClearOperation,
  onJumpConsumed,
  routes,
  date,
  reload,
  createPortfolio,
  bin,
  period,
  applyPeriod,
  resetPeriod,
  onTopic,
  onLogout,
}: {
  hint: React.ReactNode;
  data: Data;
  viewerId: string;
  page: 'operations' | 'forecast';
  jump?: Jump | undefined;
  selection: readonly string[];
  onSelectionChange: (ids: readonly string[]) => void;
  operationId: string | null;
  onClearOperation: () => void;
  onJumpConsumed?: (() => void) | undefined;
  routes: SidebarPages;
  date: string;
  reload: () => void;
  createPortfolio: React.ReactNode;
  bin: React.ReactNode;
  period: PeriodRange | null;
  applyPeriod: (period: PeriodRange) => void;
  resetPeriod: () => void;
  onTopic?: ((topic: 'recurring' | 'import') => void) | undefined;
  onLogout?: (() => void) | undefined;
}) {
  const [hideLoanPlans, hideLoans] = useState(false);
  const forecast = page === 'forecast';
  const [forecastJump, setForecastJump] = useState(page === 'forecast' ? jump?.date : undefined);
  const [expenses, setExpenses] = useState(jump?.expenses);
  const journalDefault = singleMonth(date);
  const [localPeriod, setLocalPeriod] = useState<PeriodRange>(() =>
    expenses
      ? { mode: 'dates', from: expenses.from, to: expenses.to }
      : jump?.date
        ? singleMonth(jump.date)
        : journalDefault,
  );
  const [query, search] = useState('');
  const [filter, choose] = useState<keyof typeof operationsRu.opFilters>('all');
  const [draft, edit] = useState<Draft | undefined>(
    jump?.entry ? { entry: jump.entry, portfolioId: jump.entry.portfolioId } : undefined,
  );
  const [tools, tool] = useState<'templates' | 'batch' | 'history' | 'series'>();
  const [toolsOpen, setToolsOpen] = useState(false);
  useDestination('series', () => tool('series'));
  useDestination('history', () => tool('history'));
  useDestination('exchange', () => setToolsOpen(true));
  const [seriesTarget, setSeriesTarget] = useState<SeriesTarget>();
  const [tag, filterTag] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);
  const summary = workspaceScope(data);
  const single = summary.selected.length === 1 ? summary.selected[0] : undefined;
  const scope = single ? [single] : summary.selected;
  const deepOperation = useRef<string | null>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [forecast, selection.join(',')]);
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
  useEffect(() => {
    if (!jump) return;
    if (page === 'forecast' && jump.date) setForecastJump(jump.date);
    if (jump.date) setLocalPeriod(singleMonth(jump.date));
    if (jump.entry) edit({ entry: jump.entry, portfolioId: jump.entry.portfolioId });
    onJumpConsumed?.();
  }, [jump, page, onJumpConsumed]);
  useEffect(() => {
    if (page !== 'forecast') setForecastJump(undefined);
  }, [page]);
  useEffect(() => {
    if (operationId) {
      if (deepOperation.current === operationId) return;
      const portfolio = data.portfolios.find((item) =>
        item.rows.some((row) => row.id === operationId && row.kind !== 'TRANSFER_IN'),
      );
      const entry = portfolio?.rows.find((row) => row.id === operationId && row.kind !== 'TRANSFER_IN');
      if (!portfolio || !entry || !summary.selected.some((item) => item.id === portfolio.id)) return;
      deepOperation.current = operationId;
      setLocalPeriod(singleMonth(entry.date));
      edit({ entry, portfolioId: portfolio.id });
      return;
    }
    const opened = deepOperation.current;
    if (!opened) return;
    deepOperation.current = null;
    edit((current) => (current?.entry?.id === opened ? undefined : current));
  }, [operationId, data, summary.selected]);
  const writable = scope.find(canWrite);
  const warningItem = single ?? (scope.length === 1 ? scope[0] : undefined);
  const map = new Map(scope.map((p) => [p.id, p]));
  const allRows = single?.rows ?? data.rows;
  const rows = allRows.filter((row) => row.date >= localPeriod.from && row.date <= localPeriod.to);
  const choices = [...new Map(rows.flatMap((r) => r.tags).map((t) => [t.toLowerCase(), t])).values()].sort();
  const activeTag = choices.includes(tag) ? tag : '';
  const sourceCategories = new Map(allRows.map((r) => [r.id, r.categoryId]));
  const visible = rows.filter((row) => {
    if (expenses) {
      if (
        !row.actual ||
        (!['EXPENSE', 'INTEREST', 'FEE'].includes(row.kind) && !(expenses.refunds && row.kind === 'REFUND'))
      )
        return false;
      const category = row.sourceId ? (sourceCategories.get(row.sourceId) ?? row.categoryId) : row.categoryId;
      if (
        row.allocations.length
          ? !row.allocations.some((a) => a.categoryId === expenses.categoryId && BigInt(a.amount) !== 0n)
          : category !== expenses.categoryId
      )
        return false;
    }
    if (hideLoanPlans && !row.actual && row.transfer === 'LOAN_PAYMENT') return false;
    if (activeTag && !row.tags.some((t) => t.toLowerCase() === activeTag.toLowerCase())) return false;
    if (filter === 'mine') {
      if (
        row.actual ||
        row.cancelled ||
        row.kind !== 'EXPENSE' ||
        row.payerId !== viewerId ||
        BigInt(row.outstanding) <= 0n
      )
        return false;
    } else if (filter !== 'all' && row.actual !== (filter === 'done')) return false;
    const p = map.get(row.portfolioId)!;
    const info = details(row, p);
    return [info.title, info.line, info.account, row.comment, p.name, ...row.tags.map((t) => '#' + t)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  const gap = scope
    .flatMap((p) =>
      p.rows
        .filter((r) => r.included && r.date >= localPeriod.from && r.date <= localPeriod.to && BigInt(r.free) < 0n)
        .map((row) => ({ row, p })),
    )
    .sort((a, b) => a.row.at.localeCompare(b.row.at))[0];
  const allDates = allRows.map((row) => row.date).sort();
  const allTime: PeriodRange | null = allDates.length
    ? { mode: 'dates', from: allDates[0]!, to: allDates[allDates.length - 1]! }
    : null;
  const newEntry = (action?: QuickAction) => {
    if (writable) edit({ portfolioId: writable.id, action });
  };
  const overviewLabel = selectionLabel(summary);
  const batchBlocked = offlineBlocked('batchOperations', !!offlineRuntimeSnapshot());
  const portfolioSelect = (
    <select
      aria-label={operationsRu.opPortfolio}
      value={single?.id ?? ''}
      onChange={(e) => onSelectionChange(e.target.value ? [e.target.value] : [])}
    >
      <option value="">
        {overviewLabel} · {ru.overview}
      </option>
      {data.portfolios
        .filter((p) => !p.archived)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
    </select>
  );
  const open = (row: Entry) => edit({ entry: row, portfolioId: row.portfolioId });
  const closeDraft = () => {
    const entry = draft?.entry;
    if (entry && operationId && entry.id === operationId) {
      deepOperation.current = null;
      onClearOperation();
    }
    edit(undefined);
  };
  const savedDraft = (savedDate: string) => {
    const editing = !!draft?.entry;
    const closeOperation = !!draft?.entry && !!operationId && draft.entry.id === operationId;
    if (closeOperation) {
      deepOperation.current = null;
      onClearOperation();
    }
    edit(undefined);
    if (!editing) {
      filterTag('');
      choose('all');
      search('');
      setLocalPeriod(singleMonth(savedDate));
    } else if (savedDate < localPeriod.from || savedDate > localPeriod.to) {
      setLocalPeriod(singleMonth(savedDate));
    }
    reload();
  };
  const addPurchase = writable
    ? (date: string, seed: Seed, purchase: PurchaseDraft) =>
        edit({ portfolioId: writable.id, date, seed, purchase })
    : undefined;
  const newButton = writable && <AddOperation open={() => newEntry()} />;
  return (
    <>
      <WorkspaceSidebar
        data={data}
        active={forecast ? 'forecast' : 'operations'}
        navigate={{
          analytics: routes.analytics,
          overview: routes.overview,
          accounts: routes.accounts,
          forecast: routes.forecast,
          operations: () => {
            routes.operations();
            choose('all');
            search('');
          },
        }}
        addOperation={writable && newEntry}
        combinedPressed={!single}
        onCombined={() => onSelectionChange([])}
        portfolioPressed={(id) => single?.id === id}
        onPortfolio={(id) => onSelectionChange([id])}
        createPortfolio={createPortfolio}
        bin={bin}
        onLogout={onLogout}
      />
      <section
        id="workspace-content"
        tabIndex={-1}
        className="ledger workspace-main"
        data-tour={forecast ? 'calendar' : undefined}
      >
        {!forecast && hint}
        <div className="line">
          <div>
            <h1 tabIndex={-1}>{forecast ? navRu.calendar : ru.operations}</h1>
            <small className="scope-label">{single?.name ?? overviewLabel}</small>
            <div className="mobile-select">{portfolioSelect}</div>
          </div>
          {newButton}
        </div>
        {forecast ? (
          <Forecast
            key={single?.id ?? 'all'}
            viewerId={viewerId}
            jump={forecastJump}
            scope={scope}
            add={writable ? (day) => edit({ portfolioId: writable.id, date: day }) : undefined}
            single={single}
            rows={single?.rows ?? data.rows}
            date={date}
            period={period}
            applyPeriod={applyPeriod}
            resetPeriod={resetPeriod}
            reload={reload}
            addPurchase={addPurchase}
            open={open}
            title={(row) => details(row, map.get(row.portfolioId)!).title}
          />
        ) : !scope.length ? (
          <section className="sheet empty-selection">
            <p role="status">{dashboardRu.noSelection}</p>
          </section>
        ) : (
          <>
            {expenses && (
              <button className="plain" onClick={() => setExpenses(undefined)}>
                {expenses.name} · {insightsRu.clear}
              </button>
            )}
            <div className="ledger-filters">
              <div className="switcher">
                {(Object.keys(operationsRu.opFilters) as (keyof typeof operationsRu.opFilters)[]).map((key) => (
                  <button className="plain" key={key} aria-pressed={filter === key} onClick={() => choose(key)}>
                    {operationsRu.opFilters[key]}
                  </button>
                ))}
              </div>
              <input
                type="search"
                ref={searchBox}
                placeholder={operationsRu.searchOps}
                aria-label={operationsRu.searchOps}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <PeriodPicker
                value={localPeriod}
                onApply={setLocalPeriod}
                onReset={() => setLocalPeriod(journalDefault)}
                canReset={
                  localPeriod.mode !== journalDefault.mode ||
                  localPeriod.from !== journalDefault.from ||
                  localPeriod.to !== journalDefault.to
                }
                ariaLabel={ru.period}
                allowAllTime
                allTime={allTime}
              />
              <small>
                {visible.length} {operationsRu.shownOf} {rows.length}
              </small>
            </div>
            <button
              type="button"
              className="secondary journal-tools-toggle"
              aria-expanded={toolsOpen}
              aria-controls="journal-tools"
              onClick={() => setToolsOpen((value) => !value)}
            >
              {operationsRu.tools}
            </button>
            <div id="journal-tools" className={'journal-tools' + (toolsOpen ? ' open' : '')}>
              {allRows.some((r) => r.transfer === 'LOAN_PAYMENT' && !r.actual) && (
                <label className="toggle">
                  <input type="checkbox" checked={hideLoanPlans} onChange={(e) => hideLoans(e.target.checked)} />
                  {operationsRu.hideLoanPlans}
                </label>
              )}
              <Exchange
                portfolios={data.portfolios}
                {...{ scope, month: date.slice(0, 7), reload }}
                onOpenImport={() => onTopic?.('import')}
              />
              {single && (
                <button
                  className="secondary"
                  onClick={() => {
                    onTopic?.('recurring');
                    setSeriesTarget(undefined);
                    tool('series');
                  }}
                >
                  {operationsRu.regular}
                </button>
              )}
              {single && (
                <button className="plain" onClick={() => tool('history')}>
                  {operationsRu.history}
                </button>
              )}
              {choices.length > 0 && (
                <select aria-label={operationsRu.tag} value={activeTag} onChange={(e) => filterTag(e.target.value)}>
                  <option value="">{operationsRu.allTags}</option>
                  {choices.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>
              )}
              {single && canWrite(single) && single.templates.length > 0 && (
                <button className="plain" onClick={() => tool('templates')}>
                  {operationsRu.templates}
                </button>
              )}
              {single && canWrite(single) && visible.some((r) => !r.actual) && (
                <button
                  disabled={batchBlocked}
                  title={batchBlocked ? ru.offlineUnavailable : undefined}
                  className="secondary"
                  onClick={() => tool('batch')}
                >
                  {operationsRu.batchTitle}
                </button>
              )}
            </div>
            <div className="sheet ledger-sheet">
              <table className="ledger-table">
                <caption className="visually-hidden">{ru.operations}</caption>
                <thead>
                  <tr className="headings">
                    <th scope="col">{ru.opDate}</th>
                    <th scope="col">{ru.operation}</th>
                    <th scope="col">{operationsRu.opStatus}</th>
                    <th scope="col">{operationsRu.amountHeading}</th>
                    <th scope="col">{operationsRu.remainingHeading}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row, index) => {
                    const p = map.get(row.portfolioId)!;
                    const info = details(row, p);
                    const payer = !row.actual ? payerName(p, row.payerId) : null;
                    const overdue = !row.actual && row.date < today();
                    const overdueDays = overdue
                      ? Math.round((Date.parse(today()) - Date.parse(row.date)) / 86400000)
                      : 0;
                    const positive = BigInt(row.delta) > 0n;
                    const stateLabel = row.actual
                      ? ru.performed
                      : row.paid !== '0'
                        ? operationsRu.partial
                        : ru.plannedStatus;
                    const rowLabel = [
                      dateLabel(row.date),
                      info.title,
                      stateLabel,
                      `${positive ? '+' : ''}${rubles(row.delta)}`,
                      payer ? operationsRu.payer + ': ' + payer : '',
                      overdue ? `${ru.overdueOp} · ${overdueDays} ${operationsRu.lateDays}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <tr
                        className={'ledger-row' + (overdue ? ' overdue' : '')}
                        key={row.id + '-' + index}
                        onClick={(event) => {
                          event.currentTarget.querySelector<HTMLButtonElement>('.ledger-open')?.focus();
                          open(row);
                        }}
                      >
                        <td className="ledger-date">{dateLabel(row.date)}</td>
                        <td className="ledger-operation">
                          <button
                            type="button"
                            className="plain ledger-open"
                            aria-label={rowLabel}
                            onClick={(event) => {
                              event.stopPropagation();
                              open(row);
                            }}
                          >
                            <span className="entry-name">
                              <i
                                aria-hidden="true"
                                className={row.group ? 'plan' : positive ? 'income' : 'expense'}
                              >
                                {row.group ? '⇄' : positive ? '↙' : '↗'}
                              </i>
                              <span>
                                <span className="entry-title">{info.title}</span>
                                <small>
                                  {!single && p.name + ' · '}
                                  {info.line}
                                  {row.seriesId && ' · ' + operationsRu.regular}
                                  {row.provisional && ' · ' + ru.provisional}
                                  {payer && ' · ' + operationsRu.payer + ': ' + payer}
                                  {row.tags.map((t) => ' #' + t).join('')}
                                </small>
                                {warningItem && <Warning item={warningItem} row={row} />}
                              </span>
                            </span>
                          </button>
                          {warningItem && warningKind(row, warningItem) && (
                            <GapRepairAction
                              item={warningItem}
                              operationId={row.id}
                              reload={reload}
                              className="gap-repair-row"
                            />
                          )}
                        </td>
                        <td className="ledger-status">
                          <span className={'badge ' + (row.actual ? '' : 'plan')}>{stateLabel}</span>
                          {overdue && (
                            <span className="ledger-overdue">
                              {ru.overdueOp} · {overdueDays} {operationsRu.lateDays}
                            </span>
                          )}
                        </td>
                        <td className={'ledger-amount ' + (positive ? 'success' : 'error')}>
                          {positive ? '+' : ''}
                          {rubles(row.delta)}
                        </td>
                        <td className="ledger-remaining">
                          <strong className={BigInt(row.free) < 0n ? 'error' : ''}>
                            {row.included ? rubles(row.free) : '—'}
                          </strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!visible.length && (
                <p>
                  {rows.length
                    ? filter === 'mine'
                      ? operationsRu.minePaymentsEmpty
                      : operationsRu.noMatches
                    : operationsRu.noOps}
                </p>
              )}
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
        {forecast && hint}
      </section>
      {single && tools === 'series' && (
        <Regular
          item={single}
          month={localPeriod.from.slice(0, 7)}
          writable={canWrite(single)}
          target={seriesTarget}
          close={() => {
            tool(undefined);
            setSeriesTarget(undefined);
          }}
          reload={reload}
        />
      )}
      {single && tools === 'history' && <History item={single} close={() => tool(undefined)} reload={reload} />}
      {single && canWrite(single) && tools === 'batch' && (
        <Batch
          item={single}
          rows={visible}
          title={(row) => details(row, single).title}
          close={() => tool(undefined)}
          saved={(savedDate) => {
            tool(undefined);
            filterTag('');
            search('');
            choose('all');
            setLocalPeriod(singleMonth(savedDate));
            reload();
          }}
        />
      )}
      {single && canWrite(single) && tools === 'templates' && (
        <Templates
          item={single}
          close={() => tool(undefined)}
          reload={reload}
          apply={(seed) => {
            tool(undefined);
            edit({ portfolioId: single.id, seed });
          }}
        />
      )}
      {draft && (
        <OperationForm
          key={
            draft.entry
              ? `${draft.entry.id}:${draft.entry.paymentId ?? ''}:${draft.entry.actual ? draft.entry.date : 'plan'}`
              : 'new'
          }
          copy={(seed) => edit({ portfolioId: draft.portfolioId, seed })}
          draft={draft}
          portfolios={scope}
          all={data.portfolios}
          date={draft.date ?? (localPeriod.from.slice(0, 7) === date.slice(0, 7) ? date : localPeriod.from)}
          manageSeries={(target) => {
            const portfolioId = draft.entry?.portfolioId;
            if (portfolioId) onSelectionChange([portfolioId]);
            edit(undefined);
            setSeriesTarget(target);
            tool('series');
          }}
          close={closeDraft}
          saved={savedDraft}
        />
      )}
    </>
  );
}
