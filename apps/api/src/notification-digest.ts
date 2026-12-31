import type { NotificationCard } from '@mintyflow/contracts';
import { shiftDate, type DigestInterval } from './notification-digest-time.js';

export type DigestSection =
  'today' | 'tomorrow' | 'week' | 'income' | 'expenses' | 'debts' | 'risks' | 'budgets' | 'goals';
export type DigestOptions = {
  channels: readonly ('center' | 'email' | 'push')[];
  portfolioIds: readonly string[];
  sections: readonly DigestSection[];
  splitByPortfolio: boolean;
  skipEmpty?: boolean;
};

type Importance = NotificationCard['importance'];
export type DigestItem = {
  portfolioId: string;
  id: string;
  section: DigestSection;
  type: string;
  date: string | null;
  importance: Importance;
  money?: { currency: string; minor: bigint };
};

function summarize(items: DigestItem[]) {
  const sums = new Map<string, { section: DigestSection; type: string | null; currency: string; minor: bigint }>();
  for (const { section, money, type: kind } of items) {
    if (!money) continue;
    const { currency, minor } = money;
    const type = section === 'income' || section === 'expenses' ? null : kind;
    const key = JSON.stringify([section, currency, type]);
    const total = sums.get(key);
    if (total) total.minor += minor;
    else sums.set(key, { section, type, currency, minor });
  }
  return {
    items: items.map(({ money, ...item }) =>
      money ? { ...item, money: { ...money, minor: String(money.minor) } } : item,
    ),
    totals: [...sums.values()].map((total) => ({ ...total, minor: String(total.minor) })),
  };
}

export type DigestSource = { accessiblePortfolioIds: readonly string[]; items: readonly DigestItem[] };

export function buildDigests(
  input: DigestSource & {
    userId: string;
    scheduleId: string;
    interval: DigestInterval;
    options: DigestOptions;
    existingKeys?: ReadonlySet<string>;
  },
) {
  const { userId, scheduleId, interval, options, existingKeys } = input;
  const selected = new Set(options.portfolioIds);
  const allowed = new Set(input.accessiblePortfolioIds.filter((id) => !selected.size || selected.has(id)));
  if (!allowed.size) return [];
  const buckets = new Map<string | null, DigestItem[]>();
  if (options.splitByPortfolio) for (const id of allowed) buckets.set(id, []);
  else buckets.set(null, []);
  const seen = new Set<string>();
  for (const item of input.items) {
    const { portfolioId, section, id } = item;
    if (!allowed.has(portfolioId) || !options.sections.includes(section)) continue;
    const key = JSON.stringify([portfolioId, section, id]);
    if (seen.has(key)) continue;
    seen.add(key);
    buckets.get(options.splitByPortfolio ? portfolioId : null)!.push(item);
  }
  return [...buckets].flatMap(([portfolioId, items]) => {
    if (!items.length && options.skipEmpty !== false) return [];
    const content = summarize(items);
    return [...new Set(options.channels)].flatMap((channel) => {
      const key = JSON.stringify(['digest', userId, scheduleId, interval.date, channel, portfolioId]);
      return existingKeys?.has(key) ? [] : [{ key, channel, portfolioId, interval, ...content }];
    });
  });
}

export function planSections(due: string, date: string): DigestSection[] {
  if (due < date || due >= shiftDate(date, 7)) return [];
  const sections: DigestSection[] = ['week'];
  if (due === date) sections.push('today');
  if (due === shiftDate(date, 1)) sections.push('tomorrow');
  return sections;
}

export type DigestChange = {
  id: string;
  portfolioId: string;
  actorId: string;
  type: string;
  at: Date;
  importance: Importance;
  importId?: string;
};

/** Вход одного получателя. Окно отсчитываем от первого действия, импорт объединяем целиком. */
export function groupDigestChanges(changes: readonly DigestChange[], accessiblePortfolioIds: readonly string[]) {
  const allowed = new Set(accessiblePortfolioIds);
  const seen = new Set<string>();
  const groups: { first: DigestChange; events: DigestChange[]; highlights: DigestChange[] }[] = [];
  const latest = new Map<string, (typeof groups)[number]>();
  const ordered = [...changes].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  for (const event of ordered) {
    if (!allowed.has(event.portfolioId) || seen.has(event.id)) continue;
    seen.add(event.id);
    const key = JSON.stringify([
      event.portfolioId,
      event.actorId,
      event.importId ?? null,
      event.importId ? null : event.type,
    ]);
    let group = latest.get(key);
    if (!group || (!event.importId && event.at.getTime() - group.first.at.getTime() >= 15 * 60_000)) {
      group = { first: event, events: [], highlights: [] };
      latest.set(key, group);
      groups.push(group);
    }
    group.events.push(event);
    if (event.importance === 'important' || event.importance === 'critical') group.highlights.push(event);
  }
  return groups;
}
