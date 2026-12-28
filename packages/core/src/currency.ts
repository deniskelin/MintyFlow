export interface ExchangeRate {
  currency: string;
  date: string;
  micros: string;
}

export function rateAt(rates: readonly ExchangeRate[], currency: string, date: string) {
  if (currency === 'RUB') return { currency, date, micros: '1000000' };
  return rates
    .filter((r) => r.currency === currency && r.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}

export function rubleValue(minor: bigint, rate: ExchangeRate) {
  const scale = BigInt(rate.micros);
  if (scale <= 0n) throw new RangeError('Invalid rate');
  return (minor * scale + (minor < 0n ? -500000n : 500000n)) / 1000000n;
}

export function currencyPosition(entries: readonly { minor: string; rub: string }[], rate: ExchangeRate) {
  const minor = entries.reduce((n, e) => n + BigInt(e.minor), 0n);
  const booked = entries.reduce((n, e) => n + BigInt(e.rub), 0n);
  const balance = rubleValue(minor, rate);
  return { minor, balance, adjustment: balance - booked };
}

export function planValuation(
  minor: bigint,
  currency: string,
  due: string,
  asOf: string,
  rates: readonly ExchangeRate[],
) {
  const rate = rateAt(rates, currency, due < asOf ? due : asOf);
  return rate ? { rate, rub: rubleValue(minor, rate) } : undefined;
}
