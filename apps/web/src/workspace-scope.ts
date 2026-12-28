import { portfolioScope } from '@mintyflow/core';
import { ru } from './ru';

type PortfolioRef = { id: string; archived: boolean; name: string };

export function workspaceScope<T extends PortfolioRef>(data: {
  portfolios: readonly T[];
  selection: readonly string[];
  allSelected: boolean;
}) {
  return portfolioScope(data.portfolios, {
    source: 'resolved',
    ids: data.selection,
    allSelected: data.allSelected,
  });
}

type WorkspaceScope = ReturnType<typeof workspaceScope>;

export function selectionSummary(scope: WorkspaceScope) {
  return scope.allSelected
    ? ru.allPortfolios
    : ru.selectedPortfolios + ' · ' + scope.selected.length + ' / ' + scope.activeCount;
}

export function selectionLabel(scope: WorkspaceScope) {
  return scope.selected.length === 1 ? scope.selected[0]!.name : selectionSummary(scope);
}

export function explicitSelectionIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(Boolean).map((id) => id.toLowerCase()))].sort();
}
