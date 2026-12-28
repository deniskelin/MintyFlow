import { ru } from '../ru';
import type { OfflinePortfolio, OfflineSnapshot } from './types';

const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

export function offlineToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function stringValue(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

export function formatAmount(kopecks: unknown) {
  try {
    const value = BigInt(String(kopecks));
    const sign = value < 0n ? '−' : '';
    const abs = value < 0n ? -value : value;
    const rub = abs / 100n;
    const fraction = (abs % 100n).toString().padStart(2, '0');
    return sign + rub.toLocaleString('ru-RU') + (fraction === '00' ? '' : ',' + fraction) + ' ₽';
  } catch {
    return typeof kopecks === 'string' || typeof kopecks === 'number' || typeof kopecks === 'bigint'
      ? String(kopecks)
      : '';
  }
}

export function findPortfolioByAccount(snapshot: OfflineSnapshot, accountId: string) {
  return snapshot.portfolios.find((portfolio) =>
    portfolio.types.some((type) => type.accounts.some((account) => account.id === accountId)),
  );
}

export function groupOperations(snapshot: OfflineSnapshot, group: string) {
  return snapshot.portfolios.flatMap((portfolio) =>
    portfolio.operations
      .filter((operation) => operation.group === group)
      .map((operation) => ({ portfolioId: portfolio.id, operation })),
  );
}

export function findOperation(snapshot: OfflineSnapshot, portfolioId: string, id: string) {
  const portfolio = snapshot.portfolios.find((item) => item.id === portfolioId);
  return portfolio?.operations.find((operation) => operation.id === id);
}

export function accountExists(portfolio: OfflinePortfolio, accountId: string) {
  return portfolio.types.some((type) =>
    type.accounts.some(
      (account) => account.id === accountId && (account.currency ?? 'RUB') === 'RUB' && !account.archivedOn,
    ),
  );
}

export function validateDate(value: unknown, optional = false) {
  if (value === undefined || value === null || value === '') {
    if (optional) return;
    throw new Error(ru.offlineQueueInvalid);
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(ru.offlineQueueInvalid);
}

export function validateAmount(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,17}$/.test(value)) throw new Error(ru.offlineQueueInvalid);
}

export function isUuid(value: string) {
  return new RegExp('^' + UUID_PATTERN + '$', 'i').test(value);
}

export function allowedPortfolio(snapshot: OfflineSnapshot, portfolioId: string) {
  const portfolio = snapshot.portfolios.find((item) => item.id === portfolioId);
  if (!portfolio || portfolio.archived || portfolio.role === 'VIEWER') throw new Error(ru.offlineReadOnly);
  return portfolio;
}
