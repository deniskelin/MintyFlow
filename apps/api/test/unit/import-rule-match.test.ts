import { describe, expect, test } from 'vitest';
import {
  applyImportRules,
  normalizeImportText,
  normalizeRuleTags,
  ruleMatches,
  sortedImportRules,
  type ImportRuleDefinition,
  type ImportRuleRow,
} from '../../src/import-rule-match.js';

function rule(overrides: Partial<ImportRuleDefinition> = {}): ImportRuleDefinition {
  return {
    id: 'rule-1',
    kind: 'EXPENSE',
    accountId: null,
    description: 'Метро',
    normalized: 'метро',
    categoryId: 'transport',
    tags: ['Поездки'],
    enabled: true,
    position: 0,
    ...overrides,
  };
}

function row(overrides: Partial<ImportRuleRow> = {}): ImportRuleRow {
  return {
    kind: 'EXPENSE',
    name: 'МЕТРО Москва',
    accountId: 'acc-1',
    categoryId: null,
    tags: [],
    ...overrides,
  };
}

const active = new Set(['transport', 'food']);

describe('import rule text matching', () => {
  test('normalizes case, extra spaces and ё/е', () => {
    expect(normalizeImportText('  МЕТРО   Москва  ')).toBe('метро москва');
    expect(normalizeImportText('Метро\tМосква')).toBe('метро москва');
    expect(normalizeImportText('Ёлка  и   пёс')).toBe('елка и пес');
    expect(normalizeImportText('МЕТРО Москва')).toBe(normalizeImportText('метро  Москва'));
  });

  test('fragment rule matches only similar descriptions and can be refined', () => {
    const broad = rule();
    const rows = [row({ name: 'МЕТРО Москва' }), row({ name: 'метро  Москва' }), row({ name: 'Метро Маркет' })];
    expect(rows.map((item) => ruleMatches(item, broad))).toEqual([true, true, true]);

    const refined = rule({ description: 'метро москва', normalized: normalizeImportText('метро москва') });
    expect(rows.map((item) => ruleMatches(item, refined))).toEqual([true, true, false]);
  });

  test('respects kind, optional account and enabled state', () => {
    expect(ruleMatches(row({ kind: 'INCOME' }), rule())).toBe(false);
    expect(ruleMatches(row({ accountId: 'acc-2' }), rule({ accountId: 'acc-1' }))).toBe(false);
    expect(ruleMatches(row({ accountId: null }), rule({ accountId: 'acc-1' }))).toBe(false);
    expect(ruleMatches(row({ accountId: 'acc-1' }), rule({ accountId: 'acc-1' }))).toBe(true);
    expect(ruleMatches(row({ accountId: 'acc-2' }), rule())).toBe(true);
    expect(ruleMatches(row(), rule({ enabled: false }))).toBe(false);
  });

  test('applies the first matching rule and reports overlaps', () => {
    const first = rule({ id: 'rule-a', position: 0 });
    const second = rule({
      id: 'rule-b',
      position: 1,
      description: 'москва',
      normalized: 'москва',
      categoryId: 'food',
      tags: ['Город'],
    });
    expect(sortedImportRules([second, first]).map((item) => item.id)).toEqual(['rule-a', 'rule-b']);
    const result = applyImportRules(row(), [second, first], active);
    expect(result.categoryId).toBe('transport');
    expect(result.tags).toEqual(['Поездки']);
    expect(result.rule).toMatchObject({
      id: 'rule-a',
      appliedCategory: true,
      appliedTags: ['Поездки'],
      categorySkipped: null,
      overlapping: [{ id: 'rule-b', description: 'москва' }],
    });

    const reordered = applyImportRules(row(), [first, second], active);
    expect(reordered.categoryId).toBe('transport');
    const swapped = applyImportRules(
      row(),
      [
        { ...second, position: 0 },
        { ...first, position: 1 },
      ],
      active,
    );
    expect(swapped.categoryId).toBe('food');
    expect(swapped.tags).toEqual(['Город']);
    expect(swapped.rule?.overlapping).toEqual([{ id: 'rule-a', description: 'Метро' }]);
  });

  test('skips disabled rules and reports no match', () => {
    const disabled = applyImportRules(row(), [rule({ enabled: false })], active);
    expect(disabled).toEqual({ categoryId: null, tags: [], rule: null });
    const unrelated = applyImportRules(row({ name: 'Продукты' }), [rule()], active);
    expect(unrelated.rule).toBeNull();
    expect(unrelated.tags).toEqual([]);
  });

  test('protects existing and manual categories, tags merge without duplicates', () => {
    const existing = applyImportRules(row({ categoryId: 'food', tags: ['Дом'] }), [rule()], active);
    expect(existing.categoryId).toBe('food');
    expect(existing.tags).toEqual(['Дом', 'Поездки']);
    expect(existing.rule).toMatchObject({
      appliedCategory: false,
      appliedTags: ['Поездки'],
      categorySkipped: 'protected',
    });

    const manualCategory = applyImportRules(row({ manual: { category: true } }), [rule()], active);
    expect(manualCategory.categoryId).toBeNull();
    expect(manualCategory.rule).toMatchObject({ appliedCategory: false, categorySkipped: 'protected' });

    const manualTags = applyImportRules(row({ tags: ['Своё'], manual: { tags: true } }), [rule()], active);
    expect(manualTags.tags).toEqual(['Своё']);
    expect(manualTags.categoryId).toBe('transport');
    expect(manualTags.rule?.appliedTags).toEqual([]);

    const duplicateTags = applyImportRules(row({ tags: ['поездки'] }), [rule()], active);
    expect(duplicateTags.tags).toEqual(['поездки']);
    expect(duplicateTags.rule?.appliedTags).toEqual([]);
  });

  test('deleted or archived category does not break the rule and tags still apply', () => {
    const deleted = applyImportRules(row(), [rule({ categoryId: null })], active);
    expect(deleted.categoryId).toBeNull();
    expect(deleted.tags).toEqual(['Поездки']);
    expect(deleted.rule).toMatchObject({ appliedCategory: false, categorySkipped: null });

    const unavailable = applyImportRules(row(), [rule({ categoryId: 'missing' })], active);
    expect(unavailable.categoryId).toBeNull();
    expect(unavailable.tags).toEqual(['Поездки']);
    expect(unavailable.rule).toMatchObject({ appliedCategory: false, categorySkipped: 'unavailable' });
  });

  test('normalizes tags keeping the first spelling', () => {
    expect(normalizeRuleTags([' Поездки ', 'поездки', 'Дом'])).toEqual(['Поездки', 'Дом']);
  });
});
