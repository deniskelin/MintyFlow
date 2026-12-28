export function portfolioScope<T extends { id: string; archived: boolean }>(
  rows: readonly T[],
  choice:
    | { source: 'saved'; ids: readonly string[] }
    | { source: 'resolved'; ids: readonly string[]; allSelected: boolean },
) {
  const active = rows.filter((row) => !row.archived);
  const ids = new Set(choice.ids);
  const useAll = choice.source === 'saved' && ids.size === 0;
  const selected = useAll ? active : active.filter((row) => ids.has(row.id));
  return {
    selected,
    ids: selected.map((row) => row.id),
    activeCount: active.length,
    allSelected: choice.source === 'resolved' ? choice.allSelected : useAll,
    single: (id: string) => rows.find((row) => row.id === id),
  };
}
