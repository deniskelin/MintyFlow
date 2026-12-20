import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  loanDraftSchema,
  loanRowSchema,
  type LoanAmendment,
  type LoanRow,
  type LoanProposal,
} from '@mintyflow/contracts';
import { loanSchedule, kopeks, parseDateOnly, parseKopeks } from '@mintyflow/core';

function shift(date: string, months: number) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return parseDateOnly(d.toISOString().slice(0, 10));
}
function decimal(value: bigint) {
  return String(value / 100n) + '.' + String(value % 100n).padStart(2, '0');
}
function basisPoints(raw: string) {
  const [whole, fraction = ''] = raw.trim().split(/[,.]/);
  if (!whole || !/^\d{1,6}$/.test(whole) || !/^\d{0,2}$/.test(fraction)) throw new BadRequestException();
  return Number(whole + fraction.padEnd(2, '0'));
}

type Terms = NonNullable<LoanProposal['terms']>;
export function amendLoan(rows: LoanRow[], terms: Terms, change: LoanAmendment) {
  try {
    const result = calculate(rows, terms, change);
    return { ...result, rows: loanRowSchema.array().max(1200).parse(result.rows) };
  } catch (error) {
    if (error instanceof ConflictException) throw error;
    throw new BadRequestException();
  }
}

function calculate(rows: LoanRow[], terms: Terms, change: LoanAmendment) {
  const index = rows.findIndex((r) => r.due >= change.effective);
  const row = rows[index];
  if (!row) throw new BadRequestException();
  const next = rows.slice();
  if ('amount' in change) {
    if (change.kind === 'PENALTY' && row.penalty) throw new BadRequestException();
    next[index] = {
      ...row,
      fee: String(BigInt(row.fee) + BigInt(change.amount)),
      ...(change.kind === 'PENALTY' ? { penalty: change.amount } : {}),
    };
    return { rows: next, terms };
  }
  if (change.kind === 'MOVE') {
    if (change.due < change.effective || (rows[index + 1] && change.due >= rows[index + 1]!.due))
      throw new BadRequestException();
    next[index] = { ...row, due: change.due, scheduled: row.scheduled ?? row.due };
    return { rows: next, terms };
  }
  const future = rows.slice(index);
  const prefix = rows.slice(0, index);
  if (change.kind === 'HOLIDAY') {
    // Interest-free suspension. Keep each agreed instalment intact.
    return {
      rows: prefix.concat(
        future.map((r) => ({
          ...r,
          due: shift(r.due, change.months),
          scheduled: shift(r.scheduled ?? r.due, change.months),
        })),
      ),
      terms,
    };
  }
  const principal = kopeks(future.reduce((sum, r) => sum + BigInt(r.principal), 0n));
  const draft = loanDraftSchema.safeParse(terms).data;
  const basis = draft?.basis === 'ACTUAL' ? 'ACTUAL' : draft?.basis === '360' ? 360 : 365;
  const rounding = draft?.rounding ?? 'HALF_UP';
  const annual = decimal(BigInt(change.annual));
  if (change.kind === 'RATE') {
    if (!draft || draft.mode === 'import' || !draft.annual) throw new BadRequestException();
    const previous = prefix.at(-1);
    const previousDate = previous?.scheduled ?? previous?.due;
    const start = parseDateOnly(previousDate && previousDate > draft.start ? previousDate : draft.start);
    const effective = parseDateOnly(change.effective);
    if (effective < start) throw new BadRequestException();
    let initial = basisPoints(draft.annual);
    const rates = draft.rates
      .split(/\r?\n/)
      .filter((s) => s.trim())
      .map((line) => {
        const [date, rate] = line.trim().split(/[;\t]/);
        return {
          from: parseDateOnly(date!.trim().replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1')),
          annual: basisPoints(rate!),
        };
      })
      .filter((r) => r.from < effective);
    const changes = rates.filter((r) => r.from > start);
    for (const r of rates) if (r.from <= start) initial = r.annual;
    if (effective === start) initial = change.annual;
    else changes.push({ from: effective, annual: change.annual });
    if (effective >= parseDateOnly(future.at(-1)!.scheduled ?? future.at(-1)!.due)) throw new BadRequestException();
    const periods = loanSchedule({
      method: 'CUSTOM',
      principal,
      start,
      annual: initial,
      rates: changes,
      basis,
      rounding,
      rows: future.map((r) => ({
        scheduled: parseDateOnly(r.scheduled ?? r.due),
        principal: parseKopeks(r.principal),
      })),
    });
    const updated =
      effective === draft.start
        ? { ...draft, annual, rates: '' }
        : {
            ...draft,
            rates: [...rates.map((r) => r.from + ';' + decimal(BigInt(r.annual))), effective + ';' + annual].join(
              '\n',
            ),
          };
    return {
      terms: loanDraftSchema.parse(updated),
      rows: prefix.concat(future.map((r, i) => ({ ...r, interest: String(periods[i]!.interest) }))),
    };
  }
  if (future.some((r) => r.pinned)) throw new ConflictException();
  const weekend = draft?.weekend ?? 'KEEP';
  const periods = loanSchedule({
    method: change.method,
    months: change.months,
    principal,
    start: parseDateOnly(change.effective),
    firstDue: parseDateOnly(change.firstDue),
    annual: change.annual,
    basis,
    rounding,
    weekend,
  });
  // Unpaid charges survive a replacement and are collected with its first payment.
  const fees = future.reduce((sum, r) => sum + BigInt(r.fee), 0n);
  const penalty = future.reduce((sum, r) => sum + BigInt(r.penalty ?? 0), 0n);
  if (periods[0]!.due < change.effective) throw new BadRequestException();
  const replacement = periods.map((r, i) => ({
    due: r.due,
    scheduled: r.scheduled,
    principal: String(r.principal),
    interest: String(r.interest),
    fee: String(i ? 0n : fees),
    ...(!i && penalty ? { penalty: String(penalty) } : {}),
  }));
  const updated = loanDraftSchema.parse({
    ...draft,
    mode: 'quick',
    start: change.effective,
    amount: decimal(principal),
    annual,
    method: change.method,
    firstDue: change.firstDue,
    months: String(change.months),
    basis: String(basis),
    weekend,
    rounding,
    payment: '',
    history: '',
    original: '',
    issued: '',
    rates: '',
  });
  return { rows: prefix.concat(replacement), terms: updated };
}
