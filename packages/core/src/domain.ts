declare const brand: unique symbol;
type Brand<T, Name extends string> = T & { readonly [brand]: Name };

export type Kopeks = Brand<bigint, 'Kopeks'>;
export type DateOnly = Brand<string, 'DateOnly'>;
export type PortfolioId = Brand<string, 'PortfolioId'>;
export type AccountId = Brand<string, 'AccountId'>;
export type OperationId = Brand<string, 'OperationId'>;

export const ZERO: Kopeks = 0n as Kopeks;

export const kopeks = (value: bigint): Kopeks => value as Kopeks;
export const formatKopeks = (value: Kopeks): string => String(value);

export function parseKopeks(text: string): Kopeks {
  if (!/^-?\d{1,18}$/.test(text)) throw new RangeError('kopeks');
  return kopeks(BigInt(text));
}

export const add = (a: Kopeks, b: Kopeks): Kopeks => kopeks(a + b);
export const sub = (a: Kopeks, b: Kopeks): Kopeks => kopeks(a - b);
export const neg = (a: Kopeks): Kopeks => kopeks(-(a as bigint));
export const abs = (a: Kopeks): Kopeks => (a < 0n ? kopeks(-(a as bigint)) : a);
export const min = (a: Kopeks, b: Kopeks): Kopeks => (a < b ? a : b);
export const max = (a: Kopeks, b: Kopeks): Kopeks => (a > b ? a : b);
export function sum(...values: Kopeks[]): Kopeks {
  let total = 0n;
  for (const value of values) total += value;
  return kopeks(total);
}
export const percent = (amount: Kopeks, rate: number): Kopeks => kopeks((amount * BigInt(rate) + 5000n) / 10000n);

export function parseDateOnly(text: string): DateOnly {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    text < '0001-01-01' ||
    !Number.isFinite(Date.parse(text)) ||
    new Date(text).toISOString().slice(0, 10) !== text
  )
    throw new RangeError('date');
  return text as DateOnly;
}

export const toDateOnly = (value: string): DateOnly => value as DateOnly;

export const plusDays = (date: DateOnly, days: number): DateOnly =>
  toDateOnly(new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10));

export const daysBetween = (a: DateOnly, b: DateOnly) => (Date.parse(b) - Date.parse(a)) / 86400000;

export const portfolioId = (value: string): PortfolioId => value as PortfolioId;
export const accountId = (value: string): AccountId => value as AccountId;
export const operationId = (value: string): OperationId => value as OperationId;

export function assertNever(value: never): never {
  throw new RangeError(`unexpected value: ${String(value)}`);
}
