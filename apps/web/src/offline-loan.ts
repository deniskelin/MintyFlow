import { transferConfirmInputSchema } from '@mintyflow/contracts';
import {
  distributeLoan,
  loanProgress,
  parseDateOnly,
  parseKopeks,
  signed,
  type ReadOperation,
} from '@mintyflow/core';
import { negativeError } from './negative-confirmation';
import type { OfflinePortfolio } from './offline-projection';
import { ru } from './ru';

// Рассчитываем все проводки до изменения снимка. Повторно полученный снимок
// уже может содержать этот платёж, тогда expectedPaid не совпадёт.
export function loanSettlement(portfolio: OfflinePortfolio, rows: ReadOperation[], input: unknown) {
  const body = transferConfirmInputSchema.parse(input);
  const out = rows.find((r) => r.kind === 'TRANSFER_OUT');
  const incoming = rows.find((r) => r.kind === 'TRANSFER_IN');
  if (
    !out?.accountId ||
    !incoming?.accountId ||
    !portfolio.loanPlans ||
    body.cancelRemainder ||
    body.bankPenalty !== undefined ||
    body.remainder === 'MOVE' ||
    rows.some((r) => r.cancelled || r.portfolioId !== portfolio.id)
  )
    throw new Error(ru.offlineQueueInvalid);
  const plan = portfolio.loanPlans[incoming.accountId];
  const revision = plan?.revision ?? 0;
  const legs = rows.map((row) => ({
    ...row,
    closed: !!row.closed,
    amount: BigInt(row.amount),
    payments: (row.payments ?? []).map((p) => ({ amount: BigInt(p.amount) })),
  }));
  const progress = loanProgress(legs);
  if (
    String(progress.paid) !== (body.expectedPaid ?? '0') ||
    (body.loanRevision !== undefined && body.loanRevision !== revision)
  )
    throw new Error(ru.opConflict);
  const remaining = legs.map((r) => (r.closed ? 0n : r.amount - r.payments.reduce((s, p) => s + p.amount, 0n)));
  const debt = (kind: string) => remaining[legs.findIndex((l) => l.kind === kind)] ?? 0n;
  const manual = body.allocation;
  const priority = plan && 'priority' in plan.terms ? plan.terms.priority : undefined;
  const parts = distributeLoan(
    { principal: debt('TRANSFER_OUT'), interest: debt('INTEREST'), fee: debt('FEE') },
    parseKopeks(body.amount),
    priority,
    manual
      ? { principal: BigInt(manual.principal), interest: BigInt(manual.interest), fee: BigInt(manual.fee) }
      : undefined,
  );
  const payments = rows.map((row, i) => {
    const amount = row.kind === 'INTEREST' ? parts.interest : row.kind === 'FEE' ? parts.fee : parts.principal;
    const accountId = row.accountId === out.accountId && body.from ? body.from : row.accountId;
    if (!accountId) throw new Error(ru.offlineQueueInvalid);
    return { row, amount, accountId, closed: amount === remaining[i] };
  });
  const date = parseDateOnly(body.date);
  const changes = new Map<string, bigint>();
  for (const { row, accountId, amount } of payments)
    changes.set(accountId, (changes.get(accountId) ?? 0n) + (row.kind === 'TRANSFER_IN' ? amount : -amount));
  for (const [id, delta] of changes) {
    const type = portfolio.types.find((t) => t.accounts.some((a) => a.id === id));
    const account = type?.accounts.find((a) => a.id === id);
    if (
      !type ||
      !account ||
      account.archivedOn ||
      account.opening > date ||
      type.base === 'BROKERAGE' ||
      (type.base === 'LOAN') !== (id === incoming.accountId)
    )
      throw new Error(ru.offlineQueueInvalid);
    let balance = BigInt(account.balance) + delta;
    for (const op of portfolio.operations)
      for (const p of op.payments ?? [])
        if (p.accountId === id && p.date <= date) balance += signed(op.kind, parseKopeks(String(p.amount)));
    if (type.base === 'LOAN') {
      if (balance > 0n) throw new Error(ru.loanTooMuch);
    } else if (delta < 0n && balance < -BigInt(account.limit)) {
      if (account.forbidNegative || type.base === 'CREDIT' || type.base === 'RECEIVABLE')
        throw negativeError('blocked');
      if (!body.allowNegative) throw negativeError('negative');
    }
  }
  return { revision, payments };
}
