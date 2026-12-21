import { loanInputRu as copy } from './loan-input-ru';
import { loanSchedule, parseDateOnly, parseKopeks, type LoanContract, type DateOnly } from '@mintyflow/core';
import {
  loanDraftSchema,
  loanTemplateSchema,
  type LoanRow,
  type LoanDraft,
  type LoanTemplate,
} from '@mintyflow/contracts';
import { kopecks, rubles } from './finance';

export type PaymentRow = LoanRow;
export type Review = { rows: PaymentRow[]; errors: string[]; warnings: string[]; terms: LoanDraft };
export function initialDraft(debt: string, date: string, terms?: unknown): LoanDraft {
  const saved = loanDraftSchema.safeParse(terms);
  const amount = rubles(debt, false);
  if (saved.success)
    return {
      ...saved.data,
      amount,
      start: saved.data.amount.replace('.', ',').replace(/,00$/, '') === amount ? saved.data.start : date,
    };
  return {
    mode: 'quick',
    method: 'ANNUITY',
    annual: '',
    basis: '365',
    weekend: 'KEEP',
    rounding: 'HALF_UP',
    start: date,
    amount,
    firstDue: '',
    months: '',
    payment: '',
    original: '',
    issued: '',
    history: '',
    rates: '',
  };
}

export function asTemplate({ method, annual, basis, weekend, rounding }: LoanDraft, name: string): LoanTemplate {
  return loanTemplateSchema.parse({ name, method, annual, basis, weekend, rounding });
}

function day(raw: string): DateOnly {
  try {
    return parseDateOnly(raw.replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1'));
  } catch {
    throw Error(copy.invalidDay);
  }
}
function rate(text: string) {
  const bp = Number(kopecks(text));
  if (!Number.isSafeInteger(bp)) throw Error(copy.invalidRate);
  return bp;
}
function message(e: unknown) {
  return e instanceof Error && !(e instanceof RangeError) ? e.message : copy.invalidTerms;
}
function payments(text: string, errors: string[], history = false) {
  const rows: PaymentRow[] = [];
  const lines = text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  if (lines.length > 1201 || text.length > 256000) throw Error(copy.tooMany);
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const cells = line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',').map((s) =>
      s
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .trim(),
    );
    if (!i && /^(дата( платежа)?|date)$/i.test(cells[0] ?? '')) continue;
    try {
      if (cells.length < 2 || cells.length > 4) throw Error(copy.invalidLine);
      const due = day(cells[0] ?? '');
      const principal = kopecks(cells[1] ?? ''),
        interest = kopecks(cells[2] || '0'),
        fee = kopecks(cells[3] || '0');
      const last = rows.at(-1);
      if (last && (due < last.due || (!history && due === last.due))) throw Error(copy.order);
      if (!history && principal === '0') throw Error(copy.positive);
      rows.push({ due, principal, interest, fee });
    } catch (e) {
      errors.push(copy.line + (i + 1) + ' · ' + message(e));
    }
  }
  if (!rows.length && !history) errors.push(copy.missing);
  if (rows.length > 1200) errors.push(copy.maximum);
  return rows;
}
export function totals(rows: PaymentRow[]) {
  let principal = 0n,
    interest = 0n,
    fee = 0n;
  for (const r of rows) {
    principal += BigInt(r.principal);
    interest += BigInt(r.interest);
    fee += BigInt(r.fee);
  }
  return { principal, interest, fee, total: principal + interest + fee };
}

export function draftContract(
  terms: LoanDraft,
  principal: ReturnType<typeof parseKopeks>,
  start = day(terms.start),
  firstDue = day(terms.firstDue),
) {
  const rates = terms.rates
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map((line, i) => {
      const [from, value, ...rest] = line.trim().split(/[;\t]/);
      if (!from || !value || rest.length) throw Error(copy.rateChange + (i + 1) + copy.rateHint);
      return { from: day(from.trim()), annual: rate(value) };
    });
  const months = Number(terms.months);
  if (terms.method !== 'BULLET' && (!Number.isInteger(months) || months < 1 || months > 1200))
    throw Error(copy.invalidMonths);
  const contract: LoanContract = {
    principal,
    start,
    annual: rate(terms.annual || '0'),
    rates,
    basis: terms.basis === 'ACTUAL' ? 'ACTUAL' : (Number(terms.basis) as 360 | 365),
    rounding: terms.rounding,
    weekend: terms.weekend,
    ...(terms.method === 'BULLET'
      ? { method: 'BULLET', maturity: firstDue }
      : { method: terms.method, firstDue, months }),
  };
  return { contract, rates };
}

export function reviewDraft(draft: LoanDraft, debt: string | undefined, opening: string, source = ''): Review {
  const terms = { ...draft };
  const report: Review = { rows: [], errors: [], warnings: [], terms };
  const { errors, warnings } = report;
  if (terms.mode !== 'detail') {
    terms.issued = '';
    terms.history = '';
    terms.original = '';
  }
  try {
    debt ??= kopecks(terms.amount);
    const principal = parseKopeks(debt);
    if (principal <= 0n || kopecks(terms.amount) !== debt) throw Error(copy.mismatch);
    if (terms.mode === 'import') {
      report.rows = payments(source, errors);
      if (report.rows.some((r) => r.due < opening)) errors.push(copy.opening);
      if (totals(report.rows).principal !== principal) errors.push(copy.wrongTotal + rubles(debt) + '.');
      return report;
    }
    if (!loanDraftSchema.safeParse(terms).success) throw Error(copy.invalidHistory);
    const start = day(terms.start),
      firstDue = day(terms.firstDue);
    if (firstDue <= start || firstDue < opening) throw Error(copy.invalidDue);
    if (terms.mode === 'detail') {
      const issued = day(terms.issued);
      const history = payments(terms.history, errors, true);
      if (issued > start || history.some((r) => r.due < issued || r.due > start)) errors.push(copy.invalidDates);
      if (BigInt(kopecks(terms.original)) - totals(history).principal !== principal)
        errors.push(copy.historyMismatch);
    }
    const { contract, rates } = draftContract(terms, principal, start, firstDue);
    const periods = loanSchedule(contract);
    if (rates.some((r) => r.from >= periods[periods.length - 1]!.scheduled)) errors.push(copy.lateRate);
    if (!terms.annual) warnings.push(copy.unknownRate);
    if (!terms.payment) warnings.push(copy.estimatePayment);
    else {
      const payment = BigInt(kopecks(terms.payment)),
        first = periods[0]!;
      if (payment <= first.interest) errors.push(copy.insufficient);
      else if (payment !== first.payment) warnings.push(copy.differs + rubles(String(first.payment)) + copy.exact);
    }
    report.rows = periods.map(({ due, scheduled, principal, interest }) => ({
      ...(scheduled !== due ? { scheduled } : {}),
      due,
      principal: String(principal),
      interest: String(interest),
      fee: '0',
    }));
    if (
      report.rows.some(
        (r, i) =>
          r.due < opening ||
          !BigInt(r.principal) ||
          r.interest.length > 18 ||
          (i > 0 && r.due <= report.rows[i - 1]!.due),
      )
    )
      errors.push(copy.invalidRows);
  } catch (e) {
    errors.push(message(e));
  }
  return report;
}
