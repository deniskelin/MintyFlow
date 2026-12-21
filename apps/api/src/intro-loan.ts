import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AccountInput, LoanDraft } from '@mintyflow/contracts';
import { kopeks, loanSchedule, parseDateOnly, type DateOnly } from '@mintyflow/core';
import { paymentLegs } from './loan-projection.js';
import type { WritePortfolioRequest } from './portfolio-request.js';
import { horizon } from './schedule.js';

function decimal(value: bigint) {
  return value / 100n + ',' + String(value % 100n).padStart(2, '0');
}

// Only for a newly created account. Revisions of existing plans go through preview/apply.
export async function createIntroLoan(
  { tx, portfolioId, userId }: WritePortfolioRequest,
  accountId: string,
  start: DateOnly,
  balance: bigint,
  { sourceId, firstDue, months, annualBp, payment }: NonNullable<AccountInput['introLoan']>,
) {
  const source = await tx.account.findFirst({
    where: {
      id: sourceId,
      archivedOn: null,
      opening: { lte: start },
      type: { portfolioId, base: { notIn: ['CREDIT', 'LOAN', 'RECEIVABLE', 'BROKERAGE'] } },
    },
  });
  if (!source || firstDue <= start) throw new BadRequestException();
  const terms: LoanDraft = {
    mode: 'quick',
    method: 'ANNUITY',
    basis: '365',
    weekend: 'KEEP',
    rounding: 'HALF_UP',
    start,
    firstDue,
    months: String(months),
    amount: decimal(-balance),
    annual: annualBp === undefined ? '' : decimal(BigInt(annualBp)),
    payment: payment ? decimal(BigInt(payment)) : '',
    original: '',
    issued: '',
    history: '',
    rates: '',
  };
  let schedule;
  try {
    schedule = loanSchedule({
      method: 'ANNUITY',
      principal: kopeks(-balance),
      start,
      firstDue: parseDateOnly(firstDue),
      months,
      annual: annualBp ?? 0,
    });
  } catch {
    throw new BadRequestException();
  }
  if (
    (payment && BigInt(payment) <= schedule[0]!.interest) ||
    schedule.some((r) => r.principal <= 0n || String(r.interest).length > 18)
  )
    throw new BadRequestException();
  const rows = schedule.map((r) => ({
    group: randomUUID(),
    due: r.due,
    principal: String(r.principal),
    interest: String(r.interest),
    fee: '0',
  }));
  const through = horizon();
  const data = { sourceId, revision: 1, rows, terms };
  await tx.loanPlan.create({
    data: { accountId, through, ...data, history: { create: { ...data, reason: 'Действующий кредит' } } },
  });
  const legs = rows
    .filter((row) => row.due <= through)
    .flatMap((row) => paymentLegs(portfolioId, accountId, sourceId, row, userId));
  if (legs.length) await tx.operation.createMany({ data: legs });
}
