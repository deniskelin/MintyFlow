import { lateCharge } from '@mintyflow/core';
import type { Portfolio } from './workspace';
import type { Entry } from './journal';
import { kopecks, rubles } from './finance';
import { today } from './account-shared';
import { loanPaymentRu as copy } from './loan-payment-ru';
export function LoanOverdue({
  item,
  loanId,
  open,
}: {
  item: Portfolio;
  loanId?: string;
  open?: (entry: Entry) => void;
}) {
  const now = today();
  return (
    <>
      {item.rows.map((row) => {
        if (row.transfer !== 'LOAN_PAYMENT' || row.actual || row.date >= now || !BigInt(row.outstanding))
          return null;
        const id = row.parts.find((p) => p.kind === 'TRANSFER_IN')?.accountId;
        if (!id || (loanId && loanId !== id)) return null;
        const loan = item.accounts.find((a) => a.id === id);
        const rule = item.loanRules?.[id];
        const days = Math.round((Date.parse(now) - Date.parse(row.date)) / 86400000);
        const charge = lateCharge(
          days,
          rule?.flatPenalty ? BigInt(kopecks(rule.flatPenalty)) : undefined,
          rule?.dailyPenalty ? BigInt(kopecks(rule.dailyPenalty)) : undefined,
          row.loanPenalty !== undefined ? BigInt(row.loanPenalty) : undefined,
        );
        const text = (
          <>
            <svg
              className="loan-overdue-icon"
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M12 3 2.5 20h19ZM12 9v5M12 17h.01" />
            </svg>{' '}
            {loan?.name} · {copy.overdue}
            {days} {copy.days} · {rubles(row.outstanding)}
            {charge !== null && (
              <small>
                {' '}
                · {row.loanPenalty === undefined ? copy.estimate : copy.bank} {rubles(String(charge))}
              </small>
            )}
          </>
        );
        return (
          <div className="error loan-overdue" key={row.id}>
            {open ? (
              <button className="plain" onClick={() => open(row)}>
                {text}
              </button>
            ) : (
              text
            )}
          </div>
        );
      })}
    </>
  );
}
