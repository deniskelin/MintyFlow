import { describe, expect, test } from 'vitest';
import { suggestImportRule, type ImportRuleSuggestionRow } from './import-rule-suggest';

function row(overrides: Partial<ImportRuleSuggestionRow>): ImportRuleSuggestionRow {
  return {
    index: 0,
    kind: 'EXPENSE',
    name: 'Метро Москва',
    accountId: 'acc-1',
    categoryId: 'transport',
    tags: [],
    beforeCategoryId: null,
    beforeTags: [],
    manualCategory: true,
    ...overrides,
  };
}

describe('import rule suggestion', () => {
  test('suggests a rule after the same category is chosen for similar rows', () => {
    const suggestion = suggestImportRule([
      row({ index: 0, name: 'МЕТРО Москва' }),
      row({ index: 1, name: 'метро  Москва' }),
      row({ index: 2, name: 'Метро Маркет', manualCategory: false, categoryId: null }),
    ]);
    expect(suggestion).toMatchObject({
      kind: 'EXPENSE',
      description: 'метро москва',
      accountId: 'acc-1',
      categoryId: 'transport',
      tags: [],
      count: 2,
    });
    expect(suggestion?.examples).toHaveLength(2);
    expect(suggestion?.examples[0]).toMatchObject({
      index: 0,
      name: 'МЕТРО Москва',
      beforeCategoryId: null,
      afterCategoryId: 'transport',
    });
  });

  test('counts all matching rows and drops the account when rows differ', () => {
    const suggestion = suggestImportRule([
      row({ index: 0, name: 'Метро Москва', accountId: 'acc-1' }),
      row({ index: 1, name: 'метро Тверь', accountId: 'acc-2' }),
      row({ index: 2, name: 'Метро Казань', accountId: 'acc-1', manualCategory: false }),
    ]);
    expect(suggestion).toMatchObject({ description: 'метро', accountId: null, count: 3 });
    expect(suggestion?.examples).toHaveLength(3);
  });

  test('requires repeated manual choice, shared phrase and skips existing rules', () => {
    expect(suggestImportRule([row({ index: 0, manualCategory: false })])).toBeNull();
    expect(suggestImportRule([row({ index: 0, name: 'Кофе' }), row({ index: 1, name: 'Кафе' })])).toBeNull();
    expect(
      suggestImportRule(
        [row({ index: 0 }), row({ index: 1 })],
        [
          {
            id: 'rule-1',
            kind: 'EXPENSE',
            accountId: 'acc-1',
            description: 'Метро Москва',
            categoryId: 'transport',
            tags: [],
            enabled: true,
            position: 0,
          },
        ],
      ),
    ).toBeNull();
  });
});
