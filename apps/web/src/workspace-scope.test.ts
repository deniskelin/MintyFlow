import { describe, expect, test } from 'vitest';
import { ru } from './ru';
import { explicitSelectionIds, selectionLabel, selectionSummary, workspaceScope } from './workspace-scope';

describe('workspace portfolio selection', () => {
  const portfolios = [
    { id: 'a', name: 'Дом', archived: false },
    { id: 'b', name: 'Архив', archived: true },
  ];

  test('a single active portfolio has a named header and keeps the all-portfolios mode in the sidebar', () => {
    const scope = workspaceScope({ portfolios, selection: ['a'], allSelected: true });
    expect(selectionLabel(scope)).toBe('Дом');
    expect(selectionSummary(scope)).toBe(ru.allPortfolios);
  });

  test('selecting all current ids explicitly does not opt in to future portfolios', () => {
    const scope = workspaceScope({ portfolios, selection: ['a'], allSelected: false });
    expect(selectionSummary(scope)).toBe(ru.selectedPortfolios + ' · 1 / 1');
  });

  test('saving all current active portfolios keeps every id in the explicit selection', () => {
    expect(explicitSelectionIds(['B', 'a', 'b'])).toEqual(['a', 'b']);
    expect(explicitSelectionIds([])).toEqual([]);
  });
});
