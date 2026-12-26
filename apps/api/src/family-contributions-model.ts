import type {
  FamilyContributionMonth,
  FamilyContributionRow,
  FamilyContributionTotals,
  FamilyLink,
} from '@mintyflow/contracts';
import { ANONYMOUS_AUTHOR } from './authors.js';

export type FamilyMonthRole = 'OWNER' | 'MANAGER' | 'VIEWER' | null;

export type FamilyMonthPerson = {
  id: string;
  label: string;
  role: FamilyMonthRole;
  active: boolean;
};

export type FamilyMonthPledge = {
  id: string;
  participantId: string | null;
  promised: bigint;
  dueDate: string | null;
};

export type FamilyMonthPayment = {
  date: string;
  amount: bigint;
};

export type FamilyMonthOperation = {
  id: string;
  kind: 'TRANSFER_IN' | 'INCOME';
  name: string;
  planned: string;
  due: string;
  amount: bigint;
  closed: boolean;
  cancelled: boolean;
  payments: readonly FamilyMonthPayment[];
};

export type FamilyMonthLink = {
  id: string;
  pledgeId: string;
  beneficiaryId: string | null;
  createdAt: string;
  operation: FamilyMonthOperation;
};

const DELETED_KEY = '__deleted__';

function keyOf(participantId: string | null) {
  return participantId ?? DELETED_KEY;
}

function maxDate(current: string | null, next: string | null) {
  if (!next) return current;
  if (!current || next > current) return next;
  return current;
}

export function operationProgress(
  operation: Pick<FamilyMonthOperation, 'amount' | 'closed' | 'cancelled' | 'payments'>,
) {
  const contributed = operation.payments.reduce((sum, payment) => sum + payment.amount, 0n);
  const planned =
    operation.closed || operation.cancelled || contributed >= operation.amount
      ? 0n
      : operation.amount - contributed;
  return { contributed, planned };
}

export function familyCandidates(
  operations: readonly FamilyMonthOperation[],
  linkedOperationIds: ReadonlySet<string>,
): FamilyContributionMonth['candidates'] {
  return operations
    .filter((operation) => !operation.cancelled)
    .map((operation) => {
      const { contributed, planned } = operationProgress(operation);
      return {
        operationId: operation.id,
        kind: operation.kind,
        name: operation.name,
        planned: operation.planned,
        due: operation.due,
        contributed: contributed.toString(),
        plannedOutstanding: planned.toString(),
        linked: linkedOperationIds.has(operation.id),
      };
    })
    .sort((a, b) => a.due.localeCompare(b.due) || a.operationId.localeCompare(b.operationId));
}

export function calculateFamilyMonth(input: {
  portfolioId: string;
  month: string;
  people: readonly FamilyMonthPerson[];
  pledges: readonly FamilyMonthPledge[];
  links: readonly FamilyMonthLink[];
  candidates?: FamilyContributionMonth['candidates'] | undefined;
}): FamilyContributionMonth {
  const peopleById = new Map(input.people.map((person) => [person.id, person]));
  const rows = new Map<
    string,
    {
      participantId: string | null;
      promised: bigint;
      contributed: bigint;
      planned: bigint;
      dueDate: string | null;
      pledgeId: string | null;
      links: FamilyLink[];
    }
  >();
  const ensure = (participantId: string | null) => {
    const key = keyOf(participantId);
    let row = rows.get(key);
    if (!row) {
      row = {
        participantId,
        promised: 0n,
        contributed: 0n,
        planned: 0n,
        dueDate: null,
        pledgeId: null,
        links: [],
      };
      rows.set(key, row);
    }
    return row;
  };
  const order = new Map<string, number>();
  let sequence = 0;
  for (const person of input.people) {
    if (!person.active) continue;
    order.set(keyOf(person.id), sequence++);
    ensure(person.id);
  }
  for (const pledge of input.pledges) {
    const row = ensure(pledge.participantId);
    row.promised += pledge.promised;
    row.dueDate = maxDate(row.dueDate, pledge.dueDate);
    if (!row.pledgeId) row.pledgeId = pledge.id;
  }
  for (const link of input.links) {
    const row = ensure(link.beneficiaryId);
    const { contributed, planned } = operationProgress(link.operation);
    row.contributed += contributed;
    row.planned += planned;
    const actualDates = [...link.operation.payments]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((payment) => ({ date: payment.date, amount: payment.amount.toString() }));
    row.links.push({
      id: link.id,
      pledgeId: link.pledgeId,
      operationId: link.operation.id,
      beneficiaryId: link.beneficiaryId,
      kind: link.operation.kind,
      name: link.operation.name,
      date: link.operation.due,
      actualDates,
      contributed: contributed.toString(),
      planned: planned.toString(),
      createdAt: link.createdAt,
    });
  }

  const resultRows: FamilyContributionRow[] = [...rows.entries()]
    .sort(([leftKey, left], [rightKey, right]) => {
      const leftOrder = order.get(leftKey);
      const rightOrder = order.get(rightKey);
      if (leftOrder !== undefined || rightOrder !== undefined) {
        if (leftOrder === undefined) return 1;
        if (rightOrder === undefined) return -1;
        return leftOrder - rightOrder;
      }
      if (leftKey === DELETED_KEY) return 1;
      if (rightKey === DELETED_KEY) return -1;
      const leftPerson = left.participantId ? peopleById.get(left.participantId) : undefined;
      const rightPerson = right.participantId ? peopleById.get(right.participantId) : undefined;
      return (
        (leftPerson?.label ?? left.participantId ?? '').localeCompare(
          rightPerson?.label ?? right.participantId ?? '',
        ) || leftKey.localeCompare(rightKey)
      );
    })
    .map(([, row]) => {
      const person = row.participantId ? peopleById.get(row.participantId) : undefined;
      const remaining = row.promised > row.contributed ? row.promised - row.contributed : 0n;
      const excess = row.contributed > row.promised ? row.contributed - row.promised : 0n;
      const unplanned =
        row.promised > row.contributed + row.planned ? row.promised - row.contributed - row.planned : 0n;
      return {
        participantId: row.participantId,
        label: row.participantId ? (person?.label ?? ANONYMOUS_AUTHOR) : ANONYMOUS_AUTHOR,
        role: person?.active ? person.role : null,
        active: !!person?.active,
        pledgeId: row.pledgeId,
        promised: row.promised.toString(),
        contributed: row.contributed.toString(),
        remaining: remaining.toString(),
        excess: excess.toString(),
        planned: row.planned.toString(),
        unplanned: unplanned.toString(),
        dueDate: row.dueDate,
        links: row.links.sort((a, b) => a.date.localeCompare(b.date) || a.operationId.localeCompare(b.operationId)),
      };
    });

  const sum = (pick: (row: FamilyContributionRow) => string) =>
    resultRows.reduce((total, row) => total + BigInt(pick(row)), 0n);
  const promised = sum((row) => row.promised);
  const contributed = sum((row) => row.contributed);
  const totals: FamilyContributionTotals = {
    promised: promised.toString(),
    contributed: contributed.toString(),
    remaining: sum((row) => row.remaining).toString(),
    excess: sum((row) => row.excess).toString(),
    difference: (promised - contributed).toString(),
    planned: sum((row) => row.planned).toString(),
    unplanned: sum((row) => row.unplanned).toString(),
  };
  const deadline = resultRows.reduce<string | null>((latest, row) => maxDate(latest, row.dueDate), null);
  return {
    portfolioId: input.portfolioId,
    month: input.month,
    deadline,
    rows: resultRows,
    totals,
    candidates: input.candidates ?? [],
  };
}
