import { ruleMatches, sortedImportRules, type ImportRuleDefinition, type ImportRuleRow } from '@mintyflow/core';
export {
  normalizeImportText,
  ruleMatches,
  sortedImportRules,
  type ImportRuleDefinition,
  type ImportRuleRow,
} from '@mintyflow/core';
export type ImportRuleCategorySkip = 'protected' | 'unavailable' | null;

export type ImportRuleApplication = {
  categoryId: string | null;
  tags: string[];
  rule: {
    id: string;
    description: string;
    categoryId: string | null;
    tags: string[];
    appliedCategory: boolean;
    appliedTags: string[];
    categorySkipped: ImportRuleCategorySkip;
    overlapping: { id: string; description: string }[];
  } | null;
};

export function cleanRuleDescription(value: string): string {
  return value.normalize().trim().replace(/\s+/gu, ' ');
}

export function normalizeRuleTags(tags: readonly string[]): string[] {
  const unique = new Map<string, string>();
  for (const raw of tags) {
    const tag = raw.normalize().trim().replace(/\s+/gu, ' ');
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (!unique.has(key)) unique.set(key, tag);
  }
  return [...unique.values()];
}

export function applyImportRules(
  row: ImportRuleRow,
  rules: readonly ImportRuleDefinition[],
  activeCategories: ReadonlySet<string>,
): ImportRuleApplication {
  const originalCategoryId = row.categoryId || null;
  const originalTags = [...(row.tags ?? [])];
  const matching = sortedImportRules(rules).filter((rule) => ruleMatches(row, rule));
  const first = matching[0] ?? null;

  let categoryId = originalCategoryId;
  let categorySkipped: ImportRuleCategorySkip = null;
  let appliedCategory = false;
  if (first?.categoryId) {
    if (row.manual?.category || originalCategoryId) {
      categorySkipped = 'protected';
    } else if (!activeCategories.has(first.categoryId)) {
      categorySkipped = 'unavailable';
    } else {
      categoryId = first.categoryId;
      appliedCategory = true;
    }
  }

  const existing = normalizeRuleTags(originalTags);
  const added: string[] = [];
  if (first && !row.manual?.tags) {
    const seen = new Set(existing.map((tag) => tag.toLowerCase()));
    for (const tag of normalizeRuleTags(first.tags)) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      existing.push(tag);
      added.push(tag);
    }
  }

  return {
    categoryId,
    tags: existing,
    rule: first
      ? {
          id: first.id,
          description: first.description,
          categoryId: first.categoryId,
          tags: [...first.tags],
          appliedCategory,
          appliedTags: added,
          categorySkipped,
          overlapping: matching.slice(1).map((rule) => ({ id: rule.id, description: rule.description })),
        }
      : null,
  };
}
