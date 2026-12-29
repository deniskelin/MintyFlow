import { portfolioIconSchema } from '@mintyflow/contracts';

export const RECENT_ICONS_KEY = 'mintyflow.recentIcons';
export const RECENT_ICONS_LIMIT = 5;

export type RecentIconsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type RecentIconsReadResult =
  | { readonly status: 'empty'; readonly icons: readonly string[] }
  | { readonly status: 'valid'; readonly icons: readonly string[] }
  | { readonly status: 'corrupted' }
  | { readonly status: 'error' };

export type RecentIconsWriteResult =
  | { readonly ok: true; readonly icons: readonly string[] }
  | { readonly ok: false; readonly reason: 'invalid' | 'error' };

export type RecentIconsClearResult = { readonly ok: true } | { readonly ok: false };

function resolveStorage(storage?: RecentIconsStorage | null): RecentIconsStorage | undefined {
  if (storage !== undefined) return storage ?? undefined;
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function readRecentIcons(storage?: RecentIconsStorage | null): RecentIconsReadResult {
  const target = resolveStorage(storage);
  if (!target) return { status: 'error' };
  let raw: string | null;
  try {
    raw = target.getItem(RECENT_ICONS_KEY);
  } catch {
    return { status: 'error' };
  }
  if (raw === null) return { status: 'empty', icons: [] };

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { status: 'corrupted' };
  }
  if (!Array.isArray(data) || data.length > RECENT_ICONS_LIMIT) return { status: 'corrupted' };

  const icons: string[] = [];
  const seen = new Set<string>();
  for (const value of data) {
    if (typeof value !== 'string' || !portfolioIconSchema.safeParse(value).success) {
      return { status: 'corrupted' };
    }
    if (seen.has(value)) return { status: 'corrupted' };
    seen.add(value);
    icons.push(value);
  }
  return icons.length === 0 ? { status: 'empty', icons: [] } : { status: 'valid', icons };
}

export function remember(icon: string, storage?: RecentIconsStorage | null): RecentIconsWriteResult {
  if (!portfolioIconSchema.safeParse(icon).success) return { ok: false, reason: 'invalid' };
  const target = resolveStorage(storage);
  if (!target) return { ok: false, reason: 'error' };

  const current = readRecentIcons(target);
  if (current.status === 'error') return { ok: false, reason: 'error' };
  const icons =
    current.status === 'valid'
      ? [icon, ...current.icons.filter((item) => item !== icon)].slice(0, RECENT_ICONS_LIMIT)
      : [icon];
  try {
    target.setItem(RECENT_ICONS_KEY, JSON.stringify(icons));
  } catch {
    return { ok: false, reason: 'error' };
  }
  return { ok: true, icons };
}

export function clearRecentIcons(storage?: RecentIconsStorage | null): RecentIconsClearResult {
  const target = resolveStorage(storage);
  if (!target) return { ok: false };
  try {
    target.removeItem(RECENT_ICONS_KEY);
  } catch {
    return { ok: false };
  }
  return { ok: true };
}
