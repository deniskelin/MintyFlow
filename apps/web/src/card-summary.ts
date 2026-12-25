import { hasInterestAllowance } from '@mintyflow/core';
import { cardTemplateSchema, type CreditPolicy, type CreditReport, type CardTemplate } from '@mintyflow/contracts';

const productTerms = cardTemplateSchema.omit({ name: true });

export function applyCardTemplate(template: CardTemplate, start: string, revision: number) {
  const { interestLimit, ...terms } = productTerms.parse(template);
  return {
    ...terms,
    start,
    revision,
    planning: 'ONLY',
    interestLimit: interestLimit && interestLimit !== 'LINKED' ? { ...interestLimit, start } : interestLimit,
  };
}

export type CardBill = CreditReport['bills'][number];

type Card = {
  limit: string;
  balance: string;
  credit:
    | (Pick<CreditPolicy, 'mode' | 'eligible' | 'applies' | 'start' | 'interestLimit'> &
        Partial<Pick<CreditPolicy, 'cap' | 'paidCap' | 'planning'>>)
    | null;
  report?: (Pick<CreditReport, 'available' | 'withdrawalUsage'> & Partial<Pick<CreditReport, 'bills'>>) | undefined;
};

type WithdrawalUsage = NonNullable<CreditReport['withdrawalUsage']>['fee'];

export function cardDebt(card: Pick<Card, 'balance'>) {
  const balance = BigInt(card.balance);
  return balance < 0n ? -balance : 0n;
}

export function availableCredit(card: Card) {
  const { report } = card;
  const limit = BigInt(card.limit);
  const raw = report ? BigInt(report.available) : limit + BigInt(card.balance);
  return raw < 0n ? 0n : raw > limit ? limit : raw;
}

export function usagePercent(limit: bigint, debt: bigint) {
  return limit > 0n ? Number((debt * 100n) / limit) : null;
}

export function usageMeter(percent: number | null) {
  return percent === null ? 0 : Math.min(100, Math.max(0, percent));
}

export type OpenBill = CardBill & {
  outstanding: bigint;
  minimumLeft: bigint;
  minimumDone: boolean;
  minimumPending: boolean;
  auto: bigint;
  gap: bigint;
};

export function openCardBills(
  bills: readonly CardBill[] | undefined,
  planning?: CreditPolicy['planning'],
): OpenBill[] {
  return (bills ?? [])
    .filter((bill) => BigInt(bill.amount) > BigInt(bill.paid))
    .map((bill) => {
      const paid = BigInt(bill.paid);
      const minimum = BigInt(bill.minimum);
      const outstanding = BigInt(bill.amount) - paid;
      const minimumDone = paid >= minimum && paid > 0n;
      const auto = planning === 'AUTO' ? BigInt(bill.remaining) : 0n;
      const gap = outstanding - BigInt(bill.covered) - auto;
      return {
        ...bill,
        outstanding,
        minimumLeft: minimum > paid ? minimum - paid : 0n,
        minimumDone,
        minimumPending: !minimumDone && paid > 0n,
        auto,
        gap: gap > 0n ? gap : 0n,
      };
    });
}

export function portfolioOpenBills(reports: readonly { bills: readonly CardBill[] }[]) {
  return reports
    .flatMap((report) => openCardBills(report.bills))
    .sort((left, right) => left.due.localeCompare(right.due));
}

export function nextPayment(reports: readonly { bills: readonly CardBill[] }[], date: string) {
  const start = Date.parse(date);
  return openCardBills(reports.flatMap((report) => report.bills))
    .filter((bill) => bill.due >= date && Date.parse(bill.due) - start <= 30 * 86400000)
    .reduce((sum, bill) => sum + bill.outstanding, 0n);
}

export type PaidUsage = {
  cap: bigint;
  used: bigint;
  left: bigint;
  exceeded: boolean;
};

export function paidUsage(
  policy: { cap?: string | undefined; paidCap?: string | undefined } | null | undefined,
  usage: Pick<WithdrawalUsage, 'used' | 'planned'>,
): PaidUsage | null {
  const paidCap = BigInt(policy?.paidCap ?? '0');
  if (paidCap <= 0n) return null;
  const cap = BigInt(policy?.cap ?? '0');
  const used = BigInt(usage.used) + BigInt(usage.planned);
  const over = used > cap ? used - cap : 0n;
  return {
    cap: paidCap,
    used: over,
    left: over < paidCap ? paidCap - over : 0n,
    exceeded: over > paidCap,
  };
}

export type AllowanceUsage = {
  cap: bigint;
  used: bigint;
  planned: bigint;
  excess: bigint;
  progress: number;
  limited: boolean;
};

export function allowanceUsage(
  cap: string,
  usage: Pick<WithdrawalUsage, 'used' | 'planned' | 'free'>,
  available: bigint | null,
): AllowanceUsage {
  const capValue = BigInt(cap);
  const used = BigInt(usage.used);
  const planned = BigInt(usage.planned);
  const excess = used + planned - capValue;
  const clamped = used > capValue ? capValue : used;
  const progress = capValue > 0n ? Number((clamped * 100n) / capValue) : 0;
  const limited = available === null || available !== BigInt(usage.free);
  return { cap: capValue, used, planned, excess, progress, limited };
}

export type CardView<T extends Card> = {
  card: T;
  available: bigint;
  interest: bigint | null;
  fee: bigint | null;
  debt: bigint;
  limit: bigint;
  usagePercent: number | null;
  usageMeter: number;
  openBills: OpenBill[] | null;
  paid: PaidUsage | null;
};

export function cardView<T extends Card>(card: T, date: string): CardView<T> {
  const { credit, report } = card;
  const available = availableCredit(card);
  const cap = (value: string) => (BigInt(value) > available ? available : BigInt(value));
  const usage = report?.withdrawalUsage;
  const interestRule = credit?.interestLimit === 'LINKED' ? credit : credit?.interestLimit;
  const active = credit && date >= credit.start;
  const interest =
    active && interestRule && date >= interestRule.start && hasInterestAllowance(credit) && usage?.interest
      ? cap(usage.interest.free)
      : null;
  const fee = active && credit.applies.includes('WITHDRAW') && usage ? cap(usage.fee.free) : null;
  const limit = BigInt(card.limit);
  const debt = cardDebt(card);
  const percent = usagePercent(limit, debt);
  return {
    card,
    available,
    interest,
    fee,
    debt,
    limit,
    usagePercent: percent,
    usageMeter: usageMeter(percent),
    openBills: report ? openCardBills(report.bills, credit?.planning) : null,
    paid: usage ? paidUsage(credit, usage.fee) : null,
  };
}

export function cardAvailability<T extends Card>(card: T, date: string) {
  const view = cardView(card, date);
  return { card: view.card, available: view.available, interest: view.interest, fee: view.fee };
}

export function summarizeCards<T extends Card>(cards: readonly T[], date: string) {
  const rows = cards.map((card) => cardView(card, date));
  function total(key: 'interest' | 'fee') {
    let amount = 0n,
      count = 0;
    for (const row of rows) {
      const value = row[key];
      if (value !== null) {
        amount += value;
        count++;
      }
    }
    return { amount, count };
  }
  const limit = rows.reduce((sum, row) => sum + row.limit, 0n);
  const debt = rows.reduce((sum, row) => sum + row.debt, 0n);
  return {
    rows,
    available: rows.reduce((sum, row) => sum + row.available, 0n),
    limit,
    debt,
    usagePercent: usagePercent(limit, debt),
    interest: total('interest'),
    fee: total('fee'),
  };
}
