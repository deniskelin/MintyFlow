import type { Portfolio } from '@mintyflow/contracts';

export function payerName(portfolio: Pick<Portfolio, 'payers'> | undefined, payerId: string | null | undefined) {
  if (!payerId || !portfolio?.payers) return null;
  return portfolio.payers.find((payer) => payer.id === payerId)?.name ?? null;
}
