import { loanPlanRu } from '../loan-plan-ru';
import { ru } from '../ru';
import { formatAmount } from './shared';

export function formatCommandDate(body: Record<string, unknown>) {
  return typeof body.date === 'string' ? body.date.split('-').reverse().join('.') : '';
}

function loanPaymentLabel(body: Record<string, unknown>) {
  return [
    ru.transferTypes.LOAN_PAYMENT,
    formatAmount(body.amount),
    formatCommandDate(body),
    typeof body.loanRevision === 'number' ? loanPlanRu.version + body.loanRevision : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function commandLabel(body: Record<string, unknown>, render: () => string) {
  if (body.transfer === 'LOAN_PAYMENT' || body.loanRevision !== undefined) return loanPaymentLabel(body);
  return render();
}
