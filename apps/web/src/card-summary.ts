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

type Card = {
  limit: string;
  balance: string;
  credit: Pick<CreditPolicy, 'mode' | 'eligible' | 'applies' | 'start' | 'interestLimit'> | null;
  report?: Pick<CreditReport, 'available' | 'withdrawalUsage'> | undefined;
};

export function availableCredit(card: Card) {
  const { report } = card;
  const limit = BigInt(card.limit);
  const raw = report ? BigInt(report.available) : limit + BigInt(card.balance);
  return raw < 0n ? 0n : raw > limit ? limit : raw;
}
export function cardAvailability<T extends Card>(card: T, date: string) {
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
  return { card, available, interest, fee };
}
export function summarizeCards<T extends Card>(cards: T[], date: string) {
  const rows = cards.map((card) => cardAvailability(card, date));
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
  return {
    rows,
    available: rows.reduce((sum, row) => sum + row.available, 0n),
    interest: total('interest'),
    fee: total('fee'),
  };
}
