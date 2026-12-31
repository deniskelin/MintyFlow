import { useEffect, useState } from 'react';
import { Dialog, rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import { formatDateTime } from './timezone';
import type { Portfolio } from './workspace';
import type { HistoryRow, HistoryValue } from './contracts';
import { payerName } from './payers';
import './history.css';

type Author = { author: string; createdAt: string };
type Values = Record<string, HistoryValue>;
type RecordRow = HistoryRow;
const date = (text: string) => text.split('-').reverse().join('.');
const stamp = (time: string) => formatDateTime(time, { dateStyle: 'short', timeStyle: 'short' });
function by(actor: Author) {
  return actor.author + ' · ' + stamp(actor.createdAt);
}
function title(o: RecordRow) {
  if (o.transfer) return ru.transferTypes[o.transfer];
  if (o.kind === 'REFUND') return ru.refund + ' · ' + o.name;
  if (o.kind === 'INCOME' || o.kind === 'EXPENSE') return o.name || ru.opTypes[o.kind];
  return ru.adjustment;
}
function movement(row: RecordRow, amount: string) {
  return ['ADJUST_DOWN', 'EXPENSE', 'TRANSFER_OUT', 'FEE', 'INTEREST'].includes(row.kind)
    ? rubles('-' + amount)
    : '+' + rubles(amount);
}
export function History({ item, close, reload }: { item: Portfolio; close: () => void; reload: () => void }) {
  const [rows, load] = useState<RecordRow[]>();
  const [trash, bin] = useState(false);
  const [selected, select] = useState<string[]>([]);
  const [ask, confirm] = useState(false);
  const [busy, working] = useState(false);
  const [error, report] = useState('');
  const canEdit = !item.archived && item.role !== 'VIEWER';
  useEffect(() => {
    let active = true;
    portfolioClient
      .history(item.id)
      .then((data) => {
        if (active) load(data);
      })
      .catch(() => {
        if (active) report(ru.connectionError);
      });
    return () => {
      active = false;
    };
  }, [item.id]);
  const account = (id: string | null) => item.accounts.find((a) => a.id === id)?.name ?? ru.noAccount;
  function format(key: string, value: Values[string]) {
    if (key === 'purgeAt') return value ? ru.trash : operationsRu.inJournal;
    if (value === null) return '—';
    if (typeof value === 'boolean') return value ? ru.enabled : ru.flagOff;
    if (Array.isArray(value)) return value.join(', ') || '—';
    if (key === 'accountId' || key === 'paymentAccountId') return account(typeof value === 'string' ? value : null);
    if ((key === 'paymentAmount' || key === 'amount') && (typeof value === 'string' || typeof value === 'number'))
      return rubles(String(value));
    if ((key === 'due' || key === 'planned') && typeof value === 'string') return date(value);
    if (key === 'kind' && typeof value === 'string')
      return (
        ru.opTypes[value as keyof typeof ru.opTypes] ??
        (value === 'ADJUST_UP' ? operationsRu.adjustUp : value === 'ADJUST_DOWN' ? operationsRu.adjustDown : value)
      );
    if (key === 'payerId')
      return payerName(item, typeof value === 'string' ? value : null) ?? operationsRu.payerUnassigned;
    if (key === 'categoryId')
      return item.categories.find((c) => c.id === (typeof value === 'string' ? value : ''))?.name ?? '—';
    return String(value);
  }
  const groups = new Map<string, RecordRow[]>();
  for (const o of rows ?? []) {
    if (!!o.purgeAt !== trash) continue;
    const key = o.trashId ?? o.group ?? o.id;
    const group = groups.get(key) ?? [];
    group.push(o);
    groups.set(key, group);
  }
  async function apply() {
    working(true);
    try {
      await portfolioClient.operationsLifecycle(item.id, {
        action: trash ? 'RESTORE' : 'TRASH',
        ids: selected,
      });
      close();
      reload();
    } catch (e) {
      report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      working(false);
      confirm(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <section className="op-history">
        <h2>{operationsRu.history}</h2>
        <div className="switcher">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              className="plain"
              aria-pressed={value === trash}
              disabled={busy}
              onClick={() => {
                bin(value);
                select([]);
                confirm(false);
              }}
            >
              {value ? ru.trash : operationsRu.inJournal}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!rows && !error && <p>{ru.calculating}</p>}
        {rows && !groups.size && <p>{operationsRu.noOps}</p>}
        {canEdit && selected.length > 0 && (
          <div className="history-action">
            {ask && <p>{trash ? operationsRu.restoreHint : operationsRu.trashOperationHint}</p>}
            <button disabled={busy} onClick={() => (ask ? apply() : confirm(true))}>
              {ask ? ru.confirm : (trash ? ru.restore : operationsRu.toTrash) + ' (' + selected.length + ')'}
            </button>
            {ask && (
              <button className="plain" disabled={busy} onClick={() => confirm(false)}>
                {ru.cancel}
              </button>
            )}
          </div>
        )}
        {groups.size > 0 && (
          <div className="history-list">
            {[...groups].map(([key, parts]) => {
              const main =
                parts.find(
                  (o) =>
                    o.kind ===
                    (o.transfer === 'WITHDRAW' || o.transfer === 'LOAN_RECEIPT' ? 'TRANSFER_IN' : 'TRANSFER_OUT'),
                ) ??
                parts.find((o) => !o.sourceId && o.kind !== 'FEE' && o.kind !== 'INTEREST') ??
                parts[0]!;
              const checked = selected.includes(main.id);
              return (
                <div key={key} className="history-item">
                  {canEdit && (
                    <input
                      type="checkbox"
                      aria-label={title(main) + ' · ' + date(main.due)}
                      checked={checked}
                      disabled={busy || (!checked && selected.length >= 100)}
                      onChange={() => {
                        confirm(false);
                        select(checked ? selected.filter((id) => id !== main.id) : [...selected, main.id]);
                      }}
                    />
                  )}
                  <details>
                    <summary>
                      {title(main)} · {movement(main, main.amount)}
                      <small>
                        {date(main.due)} ·{' '}
                        {main.cancelled
                          ? ru.cancelledAmount
                          : main.closed
                            ? ru.performed
                            : main.payments.length
                              ? operationsRu.partial
                              : ru.plannedStatus}
                      </small>
                      {main.purgeAt && (
                        <small>
                          {operationsRu.restoreUntil} {stamp(main.purgeAt)}
                        </small>
                      )}
                    </summary>
                    {parts.map((o) => (
                      <div key={o.id} className="history-detail">
                        <strong>
                          {o.transfer ? ru.legs[o.kind as keyof typeof ru.legs] : title(o)} · {account(o.accountId)}
                        </strong>
                        <p>
                          {operationsRu.originalPlan} · {date(o.planned)} · {movement(o, o.amount)}
                        </p>
                        {o.payer && (
                          <p>
                            {operationsRu.payer}: {o.payer}
                          </p>
                        )}
                        {o.comment && <p>{o.comment}</p>}
                        <small>{by(o)}</small>
                        {o.payments.map((p, i) => (
                          <div key={i}>
                            <p>
                              {operationsRu.actualResult} · {date(p.date)} · {movement(o, p.amount)} ·{' '}
                              {account(p.accountId)}
                            </p>
                            <small>{by(p)}</small>
                          </div>
                        ))}
                        {o.changes.map((c, i) => (
                          <div key={i}>
                            {Object.keys(c.current).map((k) => (
                              <p key={k}>
                                {operationsRu.changed[k as keyof typeof operationsRu.changed] ?? ru.operation} ·{' '}
                                {format(k, c.previous[k] ?? null)} → {format(k, c.current[k] ?? null)}
                              </p>
                            ))}
                            <small>{by(c)}</small>
                          </div>
                        ))}
                      </div>
                    ))}
                  </details>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </Dialog>
  );
}
