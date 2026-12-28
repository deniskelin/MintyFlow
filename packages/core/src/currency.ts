export interface ExchangeRate {
  currency: string;
  date: string;
  micros: string;
}

export function rateAt(rates: readonly ExchangeRate[], currency: string, date: string) {
  if (currency === 'RUB') return { currency, date, micros: '1000000' };
  return rates.filter(r => r.currency === currency && r.date <= date)
    .sort((a,b) => b.date.localeCompare(a.date))[0];
}

export function rubleValue(minor: bigint, rate: ExchangeRate) {
  const scale = BigInt(rate.micros);
  if (scale <= 0n) throw new RangeError('Invalid rate');
  return (minor * scale + (minor < 0n ? -500000n : 500000n)) / 1000000n;
}
