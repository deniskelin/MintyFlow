import { useEffect, useMemo, useRef, useState } from 'react';
import { today } from './account-shared';
import { Dialog, rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { calendarRu } from './calendar-ru';
import type { Portfolio } from './workspace';
import type { GapRepairOption, GapRepairResult } from './contracts';
import './gap-repair.css';

const g = calendarRu.gapRepair;

function defaultThrough(day: string) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 12, 0);
  return date.toISOString().slice(0, 10);
}

function formatDate(date: string) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

function money(value: string | bigint) {
  return rubles(String(value));
}

function accountName(item: Portfolio, id: string | null) {
  return item.accounts.find((account) => account.id === id)?.name ?? ru.noAccount;
}

function operationName(item: Portfolio, id: string) {
  const row = item.rows.find((entry) => entry.id === id);
  if (!row) return ru.operation;
  if (row.name) return row.name;
  if (row.transfer) return ru.transferTypes[row.transfer] ?? ru.transfer;
  return ru.opTypes[row.kind as keyof typeof ru.opTypes] ?? ru.operation;
}

function describeOption(option: GapRepairOption, item: Portfolio) {
  const change = option.change;
  if (change.type === 'TRANSFER') {
    const lines = [
      `${g.changes.transfer}: ${accountName(item, change.fromAccountId)} → ${accountName(item, change.toAccountId)} · ${money(change.amount)} · ${formatDate(change.date)}`,
    ];
    if (change.fee !== '0') {
      lines.push(
        `${g.changes.fee}: ${money(change.fee)}${
          change.feeAccountId ? ' · ' + accountName(item, change.feeAccountId) : ''
        }`,
      );
    }
    return lines;
  }
  if (change.type === 'MOVE') {
    const prefix = change.scope === 'GROUP' ? g.changes.moveGroup : g.changes.move;
    return [
      `${prefix}: ${operationName(item, change.operationId)} · ${formatDate(change.from)} → ${formatDate(change.to)}`,
    ];
  }
  if (change.type === 'REDUCE') {
    return [
      `${g.changes.reduce}: ${operationName(item, change.operationId)} · ${money(change.previousAmount)} → ${money(change.amount)} · ${formatDate(change.date)}`,
    ];
  }
  return [
    `${g.changes.reorder}: ${operationName(item, change.operationId)} ⇄ ${operationName(item, change.otherId)} · ${formatDate(change.date)}`,
  ];
}

function reasonText(reason: keyof typeof g.reasons) {
  return g.reasons[reason] ?? reason;
}

function Comparison({ option, item }: { option: GapRepairOption; item: Portfolio }) {
  const comparison = option.comparison;
  const baselineFree = BigInt(comparison.freeLow) - BigInt(comparison.freeLowDelta);
  const newDeficits = comparison.newDeficits.length
    ? comparison.newDeficits.map((deficit) => `${formatDate(deficit.date)} · ${money(deficit.amount)}`).join('; ')
    : g.noDeficits;
  return (
    <span className="gap-repair-comparison">
      <span>
        <small>{g.freeLow}</small>
        <strong>{money(comparison.freeLow)}</strong>
        <small>
          {g.baseline} {money(baselineFree)}
        </small>
      </span>
      {comparison.accountLows.map((row) => (
        <span key={row.accountId}>
          <small>
            {g.accountLow} · {accountName(item, row.accountId)}
          </small>
          <strong>{money(row.low)}</strong>
          <small>
            {g.baseline} {money(row.baselineLow)}
          </small>
        </span>
      ))}
      <span>
        <small>{g.newDeficits}</small>
        <strong>{newDeficits}</strong>
      </span>
      <span>
        <small>{g.remainingGap}</small>
        <strong className={BigInt(comparison.remainingGap) > 0n ? 'error' : ''}>
          {money(comparison.remainingGap)}
        </strong>
        {option.reasons.includes('DEFICIT_PRESERVED') && <em>{g.preserved}</em>}
      </span>
      <span>
        <small>{g.recovery}</small>
        <strong>{comparison.recoveryDate ? formatDate(comparison.recoveryDate) : g.noRecovery}</strong>
        <small>
          {g.baselineRecovery}:{' '}
          {comparison.baselineRecoveryDate ? formatDate(comparison.baselineRecoveryDate) : g.noRecovery}
        </small>
      </span>
    </span>
  );
}

function GapRepairDialog({
  item,
  operationId,
  date,
  through,
  reload,
  close,
}: {
  item: Portfolio;
  operationId?: string | undefined;
  date?: string | undefined;
  through?: string | undefined;
  reload?: (() => void) | undefined;
  close: () => void;
}) {
  const canApply = item.role !== 'VIEWER' && !item.archived;
  const day = today();
  const horizon = through ?? defaultThrough(day);
  const [result, setResult] = useState<GapRepairResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const [selectedId, select] = useState('');
  const firstOption = useRef<HTMLInputElement>(null);
  const body = useMemo(
    () => ({
      ...(operationId ? { operationId } : date ? { date } : {}),
      today: day,
      through: horizon,
    }),
    [operationId, date, day, horizon],
  );
  useEffect(() => {
    if (!canApply) return;
    let active = true;
    setError('');
    setResult(undefined);
    portfolioClient
      .previewGapRepair(item.id, body)
      .then((data) => {
        if (!active) return;
        setResult(data);
        select(data.options.find((option) => option.recommended)?.id ?? data.options[0]?.id ?? '');
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : g.error);
      });
    return () => {
      active = false;
    };
  }, [item.id, body, canApply, attempt]);
  useEffect(() => {
    if (result?.options.length) firstOption.current?.focus();
  }, [result]);
  const selected = result?.options.find((option) => option.id === selectedId);
  const loading = canApply && !result && !error;
  async function apply() {
    if (!result || !selected || !canApply || !selected.resolvesProblem) return;
    setBusy(true);
    setError('');
    try {
      await portfolioClient.applyGapRepair(item.id, {
        ...body,
        token: result.token,
        optionId: selected.id,
      });
      close();
      reload?.();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : g.error);
      setBusy(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
      title={g.title}
      size="md"
      mobile="sheet"
      className="gap-repair-dialog"
    >
      <div className="gap-repair-body">
        {!canApply ? (
          <p role="status" className="gap-repair-note">
            {g.viewer}
          </p>
        ) : loading ? (
          <p role="status">{g.loading}</p>
        ) : error && !result ? (
          <div role="alert" className="gap-repair-alert">
            <p className="error">{error}</p>
            <button type="button" className="secondary" onClick={() => retry((value) => value + 1)} disabled={busy}>
              {g.retry}
            </button>
          </div>
        ) : result ? (
          <>
            {result.incomplete && (
              <div className="gap-repair-alert" role="status">
                <strong>{g.incomplete}</strong>
                <ul>
                  {result.issues.map((issue, index) => (
                    <li key={issue.operationId + '-' + index}>
                      {g.issueKinds[issue.code]} · {issue.name || issue.operationId} · {formatDate(issue.date)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.problem && (
              <section className="gap-repair-problem">
                <h3>{g.problem}</h3>
                <p>
                  <strong>{g.problemKinds[result.problem.kind]}</strong> · {money(result.problem.amount)}
                </p>
              </section>
            )}
            {result.explanation && (
              <p className="gap-repair-explanation">
                <strong>{g.explanation}</strong> · {reasonText(result.explanation)}
              </p>
            )}
            <fieldset className="gap-repair-options">
              <legend>{g.choose}</legend>
              {result.options.length === 0 ? (
                <p>{g.noOptions}</p>
              ) : (
                result.options.map((option, index) => (
                  <label
                    key={option.id}
                    className={
                      'gap-repair-option' +
                      (selectedId === option.id ? ' selected' : '') +
                      (option.resolvesProblem ? '' : ' unresolved')
                    }
                  >
                    <span className="gap-repair-option-head">
                      <input
                        ref={index === 0 ? firstOption : undefined}
                        type="radio"
                        name="gap-repair-option"
                        value={option.id}
                        checked={selectedId === option.id}
                        onChange={() => select(option.id)}
                        disabled={busy}
                      />
                      <strong>
                        {index + 1}. {g.optionTypes[option.type]}
                      </strong>
                      {option.recommended && <em className="gap-repair-badge">{g.recommended}</em>}
                      <span className={option.resolvesProblem ? 'success' : 'error'}>
                        {option.resolvesProblem ? g.resolves : g.unresolved}
                      </span>
                    </span>
                    <span className="gap-repair-option-change">{describeOption(option, item).join(' · ')}</span>
                    <Comparison option={option} item={item} />
                    {option.reasons.length > 0 && (
                      <span className="gap-repair-reason-list">
                        {option.reasons.map((reason) => (
                          <small key={reason}>{reasonText(reason)}</small>
                        ))}
                      </span>
                    )}
                  </label>
                ))
              )}
            </fieldset>
            {selected ? (
              <section className="gap-repair-change" aria-live="polite">
                <h3>{g.changeTitle}</h3>
                {describeOption(selected, item).map((line) => (
                  <p key={line}>{line}</p>
                ))}
                {!selected.resolvesProblem && <p className="gap-repair-reason">{g.unresolved}</p>}
              </section>
            ) : (
              result.options.length > 0 && <p>{g.noSelection}</p>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <small className="gap-repair-online">{g.online}</small>
          </>
        ) : null}
      </div>
      <div className="cal-actions gap-repair-actions">
        <button
          type="button"
          className="secondary"
          disabled={!selected || !selected.resolvesProblem || busy || !canApply}
          onClick={() => void apply()}
        >
          {busy ? g.applying : g.confirm}
        </button>
        <button type="button" className="plain" disabled={busy} onClick={close}>
          {ru.cancel}
        </button>
      </div>
    </Dialog>
  );
}

export function GapRepairAction({
  item,
  operationId,
  date,
  through,
  reload,
  className,
}: {
  item: Portfolio;
  operationId?: string | undefined;
  date?: string | undefined;
  through?: string | undefined;
  reload?: (() => void) | undefined;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={'plain secondary gap-repair-open' + (className ? ' ' + className : '')}
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {g.action}
      </button>
      {open && (
        <GapRepairDialog
          item={item}
          operationId={operationId}
          date={date}
          through={through}
          reload={reload}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
