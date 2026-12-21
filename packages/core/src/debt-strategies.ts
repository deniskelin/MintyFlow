export type Debt = {
  id: string;
  annual: number;
  principal: bigint;
  interest: bigint;
  installment: bigint;
};
export const permutationLimit = 4;

function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items];
  return items.flatMap((first, i) => permutations(items.filter((_, j) => i !== j)).map((rest) => [first, ...rest]));
}

export function debtOrders<T extends Debt>(manual: T[]) {
  const compare = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
  const rate = [...manual].sort((a, b) => b.annual - a.annual);
  const small = [...manual].sort((a, b) => compare(a.principal, b.principal));
  // Сколько регулярного платежа освобождается на рубль полного погашения.
  const relief = [...manual].sort((a, b) =>
    compare(b.installment * (a.principal + a.interest), a.installment * (b.principal + b.interest)),
  );
  const orders = permutations(rate.slice(0, permutationLimit)).map((head) => [
    ...head,
    ...rate.slice(permutationLimit),
  ]);
  const unique = new Map(
    [...orders, small, relief, manual].map((order) => [order.map((d) => d.id).join(','), order]),
  );
  return { rate, small, relief, manual, search: [...unique.values()] };
}

export function allocateDebt<T extends Debt>(order: T[], budget: bigint) {
  return order.map((debt) => {
    const available = budget - debt.interest;
    const amount = available <= 0n ? 0n : available < debt.principal ? available : debt.principal;
    if (amount) budget -= amount + debt.interest;
    return { debt, amount };
  });
}
