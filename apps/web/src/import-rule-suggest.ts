import type { ImportRule } from './contracts';

export type ImportRuleSuggestionRow = {
  index: number;
  kind: 'INCOME' | 'EXPENSE';
  name: string;
  accountId: string | null;
  categoryId: string | null;
  tags: string[];
  beforeCategoryId: string | null;
  beforeTags: string[];
  manualCategory: boolean;
};

export type ImportRuleSuggestionExample = {
  index: number;
  name: string;
  beforeCategoryId: string | null;
  beforeTags: string[];
  afterCategoryId: string | null;
  afterTags: string[];
};

export type ImportRuleSuggestion = {
  kind: 'INCOME' | 'EXPENSE';
  description: string;
  accountId: string | null;
  categoryId: string;
  tags: string[];
  count: number;
  examples: ImportRuleSuggestionExample[];
};

const MAX_EXAMPLES = 3;

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ').trim();
}

function tokensOf(value: string) {
  return normalize(value)
    .split(' ')
    .filter((token) => token.length >= 2);
}

function commonPhrase(left: string, right: string) {
  const a = tokensOf(left);
  const text = normalize(right);
  let best = '';
  for (let i = 0; i < a.length; i++) {
    for (let j = i; j < a.length; j++) {
      const phrase = a.slice(i, j + 1).join(' ');
      if (text.includes(phrase) && phrase.length > best.length) best = phrase;
    }
  }
  return best;
}

function candidateFor(
  rows: readonly ImportRuleSuggestionRow[],
  kind: 'INCOME' | 'EXPENSE',
  categoryId: string,
  manual: readonly ImportRuleSuggestionRow[],
) {
  const fragments = new Set<string>();
  for (let i = 0; i < manual.length; i++) {
    for (let j = i + 1; j < manual.length; j++) {
      const phrase = commonPhrase(manual[i]!.name, manual[j]!.name);
      if (phrase) fragments.add(phrase);
    }
  }
  let best: { phrase: string; matching: ImportRuleSuggestionRow[] } | undefined;
  for (const phrase of fragments) {
    const matching = rows.filter((row) => row.kind === kind && normalize(row.name).includes(phrase));
    if (matching.length < 2) continue;
    if (
      !best ||
      matching.length > best.matching.length ||
      (matching.length === best.matching.length &&
        (phrase.length > best.phrase.length || (phrase.length === best.phrase.length && phrase < best.phrase)))
    ) {
      best = { phrase, matching };
    }
  }
  if (!best) return undefined;
  const accounts = new Set(best.matching.map((row) => row.accountId));
  const accountId = accounts.size === 1 ? ([...accounts][0] ?? null) : null;
  return {
    kind,
    description: best.phrase,
    accountId,
    categoryId,
    tags: [],
    count: best.matching.length,
    examples: best.matching.slice(0, MAX_EXAMPLES).map((row) => ({
      index: row.index,
      name: row.name,
      beforeCategoryId: row.beforeCategoryId,
      beforeTags: row.beforeTags,
      afterCategoryId: row.categoryId,
      afterTags: row.tags,
    })),
  } satisfies ImportRuleSuggestion;
}

export function suggestImportRule(
  rows: readonly ImportRuleSuggestionRow[],
  existing: readonly ImportRule[] = [],
): ImportRuleSuggestion | null {
  const groups = new Map<string, ImportRuleSuggestionRow[]>();
  for (const row of rows) {
    if (!row.manualCategory || !row.categoryId || !normalize(row.name)) continue;
    const key = row.kind + '|' + row.categoryId;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const candidates: ImportRuleSuggestion[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const first = group[0]!;
    const candidate = candidateFor(rows, first.kind, first.categoryId!, group);
    if (!candidate) continue;
    const normalizedDescription = normalize(candidate.description);
    const exists = existing.some(
      (rule) =>
        rule.kind === candidate.kind &&
        rule.accountId === candidate.accountId &&
        rule.categoryId === candidate.categoryId &&
        normalize(rule.description) === normalizedDescription,
    );
    if (!exists) candidates.push(candidate);
  }
  candidates.sort(
    (left, right) =>
      right.count - left.count ||
      right.description.length - left.description.length ||
      left.description.localeCompare(right.description),
  );
  return candidates[0] ?? null;
}
