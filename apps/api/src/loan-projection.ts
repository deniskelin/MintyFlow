import { randomUUID } from 'node:crypto';
import { loanRowSchema, idSchema, type LoanRow } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import { horizon } from './schedule.js';

export const storedRows = loanRowSchema.extend({ group: idSchema, prepaymentSource: idSchema.optional() }).array();
export type StoredRow = LoanRow & { group: string; prepaymentSource?: string | undefined };
export function paymentLegs(
  portfolioId: string,
  accountId: string,
  sourceId: string,
  row: StoredRow,
  authorId: string | null,
) {
  sourceId = row.prepaymentSource ?? sourceId;
  const base = {
    portfolioId,
    authorId,
    transfer: 'LOAN_PAYMENT',
    group: row.group,
    planned: row.due,
    due: row.due,
    comment: '',
    name: '',
  };
  const legs = [
    { kind: 'TRANSFER_OUT', accountId: sourceId, amount: BigInt(row.principal) },
    { kind: 'TRANSFER_IN', accountId, amount: BigInt(row.principal) },
    { kind: 'INTEREST', accountId: sourceId, amount: BigInt(row.interest) },
    { kind: 'FEE', accountId: sourceId, amount: BigInt(row.fee) },
  ] as const;
  return legs
    .filter((l) => l.amount > 0n)
    .map((l) => ({
      ...base,
      ...l,
      loanPenalty: l.kind === 'TRANSFER_OUT' ? (row.penalty ?? null) : null,
      id: randomUUID(),
    }));
}

// Блокировка портфеля защищает границу горизонта от одновременного продления.
// Отменённые и оплаченные платежи в старом интервале не создаём заново.
export async function extendLoanPlans(tx: Prisma.TransactionClient, portfolioId: string) {
  const through = horizon();
  const plans = await tx.loanPlan.findMany({
    where: { through: { lt: through }, account: { archivedOn: null, type: { portfolioId } } },
  });
  for (const plan of plans) {
    const next = storedRows.parse(plan.rows).filter((r) => r.due > plan.through && r.due <= through);
    if (next.length) {
      const source = await tx.account.findFirst({
        where: { id: plan.sourceId, archivedOn: null, type: { portfolioId } },
      });
      if (!source) continue;
      await tx.operation.createMany({
        data: next.flatMap((row) => paymentLegs(portfolioId, plan.accountId, plan.sourceId, row, null)),
      });
    }
    await tx.loanPlan.update({ where: { accountId: plan.accountId }, data: { through } });
  }
}
