export type ImportRuleDefinition = {
  id: string;
  kind: string;
  accountId: string | null;
  description: string;
  normalized?: string;
  categoryId: string | null;
  tags: readonly string[];
  enabled: boolean;
  position: number;
};

export type ImportRuleRow = {
  kind: string;
  name?: string | undefined;
  accountId?: string | null | undefined;
  categoryId?: string | null | undefined;
  tags?: readonly string[] | undefined;
  manual?:
    | {
        category?: boolean | undefined;
        tags?: boolean | undefined;
      }
    | undefined;
};

// Сравнение описаний без регистра, лишних пробелов и различия «ё»/«е».
export function normalizeImportText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ').trim();
}

type HistoryRow = {
  portfolioId: string;
  kind: string;
  actual: boolean;
  group: string | null;
  cancelled: boolean;
  name: string;
  date: string;
  position: string;
  accountId: string | null;
  categoryId: string | null;
  tags: readonly string[];
};
export function ruleMatches(row: ImportRuleRow, rule: ImportRuleDefinition): boolean {
  if (!rule.enabled) return false;
  if (rule.kind !== row.kind) return false;
  if (rule.accountId !== null && rule.accountId !== (row.accountId || null)) return false;
  const fragment = rule.normalized || normalizeImportText(rule.description);
  if (!fragment) return false;
  return normalizeImportText(row.name ?? '').includes(fragment);
}

export function sortedImportRules(rules: readonly ImportRuleDefinition[]) {
  return [...rules].sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
}

type HintInput = {
  portfolioId: string;
  kind: string;
  name: string;
  accountId: string;
  accounts: ReadonlySet<string>;
  categories: ReadonlySet<string>;
  rules: readonly ImportRuleDefinition[];
  rows: readonly HistoryRow[];
};
export function manualHint(input: HintInput) {
  const text = normalizeImportText(input.name);
  if (text.length < 2) return null;
  let latest: HistoryRow | undefined;
  for (const row of input.rows) {
    if (
      row.portfolioId !== input.portfolioId ||
      row.kind !== input.kind ||
      !row.actual ||
      row.cancelled ||
      row.group ||
      !normalizeImportText(row.name).includes(text)
    )
      continue;
    if (
      !latest ||
      row.date > latest.date ||
      (row.date === latest.date && BigInt(row.position) > BigInt(latest.position))
    )
      latest = row;
  }
  const accountId = latest?.accountId && input.accounts.has(latest.accountId) ? latest.accountId : null;
  const rule = sortedImportRules(input.rules).find((r) =>
    ruleMatches({ ...input, accountId: input.accountId || accountId }, r),
  );
  const categoryId =
    rule?.categoryId && input.categories.has(rule.categoryId)
      ? rule.categoryId
      : latest?.categoryId && input.categories.has(latest.categoryId)
        ? latest.categoryId
        : null;
  const tags = rule?.tags.length ? rule.tags : (latest?.tags ?? []);
  return accountId || categoryId || tags.length ? { accountId, categoryId, tags } : null;
}
