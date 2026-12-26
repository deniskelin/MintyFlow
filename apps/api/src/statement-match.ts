export const MATCH_WINDOW_DAYS = 7;
const MAX_CANDIDATES = 8;

export type ImportKind = 'INCOME' | 'EXPENSE';
export type ImportMatchReason =
  | 'direction'
  | 'account'
  | 'open-account'
  | 'same-date'
  | 'near-date'
  | 'amount-equal'
  | 'amount-less'
  | 'amount-more'
  | 'name'
  | 'category'
  | 'comment'
  | 'tags';

export type ImportMatchRow = {
  kind: ImportKind;
  date: string;
  amount: bigint;
  accountId?: string | null | undefined;
  categoryId?: string | null | undefined;
  name?: string | undefined;
  comment?: string | undefined;
  tags?: readonly string[] | undefined;
  done?: boolean | undefined;
};

export type ImportPlan = {
  id: string;
  kind: string;
  due: string;
  planned: string;
  amount: bigint;
  paid: bigint;
  outstanding: bigint;
  accountId: string | null;
  categoryId: string | null;
  name: string;
  comment: string;
  tags: readonly string[];
  revision: number;
  closed: boolean;
  cancelled: boolean;
  group?: string | null;
  transfer?: string | null;
  sourceId?: string | null;
  creditKey?: string | null;
  creditTransfer?: boolean;
  loanPenalty?: string | null;
  hasRefunds?: boolean;
};

export type PlanMatch = {
  id: string;
  kind: ImportKind;
  name: string;
  due: string;
  planned: string;
  amount: bigint;
  paid: bigint;
  outstanding: bigint;
  accountId: string | null;
  categoryId: string | null;
  comment: string;
  tags: string[];
  revision: number;
  dateDeltaDays: number;
  amountDelta: bigint;
  reasons: ImportMatchReason[];
};

type ScoredPlan = PlanMatch & { score: number };

function stripScore(scored: ScoredPlan): PlanMatch {
  const { score, ...match } = scored;
  void score;
  return match;
}

export type ImportClassification = 'already-recorded' | 'plan-match' | 'new';

export type RowMatchInfo = {
  classification: ImportClassification;
  duplicate: boolean;
  ambiguous: boolean;
  suggestedPlanId: string | null;
  plans: PlanMatch[];
};

export type ExistingFact = {
  kind: string;
  date: string;
  amount: bigint;
  accountId: string | null;
};

export type ExistingOpenPlan = {
  kind: string;
  due: string;
  amount: bigint;
  accountId: string | null;
};

export function importKey(kind: string, date: string, amount: bigint, accountId: string | null) {
  return [kind, date, String(amount), accountId ?? ''].join('|');
}

export function isMatchablePlan(plan: ImportPlan) {
  return (
    (plan.kind === 'INCOME' || plan.kind === 'EXPENSE') &&
    !plan.closed &&
    !plan.cancelled &&
    plan.outstanding > 0n &&
    !plan.group &&
    !plan.transfer &&
    !plan.sourceId &&
    !plan.creditKey &&
    !plan.creditTransfer &&
    !plan.loanPenalty &&
    !plan.hasRefunds
  );
}

function normalizeText(value: string | undefined) {
  return (value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function tokens(value: string) {
  return new Set(value.split(' ').filter((token) => token.length >= 3));
}

function textMatch(left: string, right: string): 'exact' | 'similar' | null {
  if (!left || !right) return null;
  if (left === right) return 'exact';
  if (left.includes(right) || right.includes(left)) return 'similar';
  const rightTokens = tokens(right);
  for (const token of tokens(left)) if (rightTokens.has(token)) return 'similar';
  return null;
}

function dayNumber(date: string) {
  return Math.round(Date.parse(date + 'T00:00:00Z') / 86_400_000);
}

function scoredPlan(row: ImportMatchRow, plan: ImportPlan): ScoredPlan | null {
  if (!isMatchablePlan(plan)) return null;
  const kind = plan.kind === 'INCOME' || plan.kind === 'EXPENSE' ? plan.kind : null;
  if (!kind || row.kind !== kind) return null;
  const rowAccount = row.accountId || null;
  if (!rowAccount) return null;
  if (plan.accountId !== null && plan.accountId !== rowAccount) return null;
  const dateDeltaDays = dayNumber(row.date) - dayNumber(plan.due);
  if (Math.abs(dateDeltaDays) > MATCH_WINDOW_DAYS) return null;
  const rowName = normalizeText(row.name);
  const planName = normalizeText(plan.name);
  const rowComment = normalizeText(row.comment);
  const planComment = normalizeText(plan.comment);
  const nameMatch = textMatch(rowName, planName);
  const commentMatch = textMatch(rowComment, planComment);
  const categoryMatch = !!row.categoryId && !!plan.categoryId && row.categoryId === plan.categoryId;
  const categoryConflict = !!row.categoryId && !!plan.categoryId && !categoryMatch;
  const nameConflict = !!rowName && !!planName && !nameMatch;
  const rowTags = new Set((row.tags ?? []).map(normalizeText).filter(Boolean));
  const tagsMatch = plan.tags.some((tag) => rowTags.has(normalizeText(tag)));
  const description = !!nameMatch || !!commentMatch || categoryMatch || tagsMatch;
  const amountRelation =
    row.amount === plan.outstanding ? 'equal' : row.amount < plan.outstanding ? 'less' : 'more';
  if (amountRelation !== 'equal') {
    if (!description) return null;
    if (nameConflict && categoryConflict) return null;
    if (nameConflict && !categoryMatch && !commentMatch && !tagsMatch) return null;
    if (categoryConflict && !nameMatch && !commentMatch && !tagsMatch) return null;
  } else if (nameConflict && categoryConflict && !commentMatch && !tagsMatch) {
    return null;
  }

  const reasons: ImportMatchReason[] = ['direction'];
  reasons.push(plan.accountId === rowAccount ? 'account' : 'open-account');
  reasons.push(dateDeltaDays === 0 ? 'same-date' : 'near-date');
  reasons.push(
    amountRelation === 'equal' ? 'amount-equal' : amountRelation === 'less' ? 'amount-less' : 'amount-more',
  );
  if (nameMatch) reasons.push('name');
  if (categoryMatch) reasons.push('category');
  if (commentMatch) reasons.push('comment');
  if (tagsMatch) reasons.push('tags');

  let score = 0;
  if (nameMatch === 'exact') score += 5;
  else if (nameMatch === 'similar') score += 3;
  if (commentMatch) score += 1;
  if (categoryMatch) score += 2;
  if (tagsMatch) score += 1;
  score += amountRelation === 'equal' ? 3 : 1;
  if (dateDeltaDays === 0) score += 2;
  else if (Math.abs(dateDeltaDays) <= 2) score += 1;
  if (plan.accountId === rowAccount) score += 1;

  return {
    id: plan.id,
    kind,
    name: plan.name,
    due: plan.due,
    planned: plan.planned,
    amount: plan.amount,
    paid: plan.paid,
    outstanding: plan.outstanding,
    accountId: plan.accountId,
    categoryId: plan.categoryId,
    comment: plan.comment,
    tags: [...plan.tags],
    revision: plan.revision,
    dateDeltaDays,
    amountDelta: row.amount - plan.outstanding,
    reasons,
    score,
  };
}

export function matchPlan(row: ImportMatchRow, plan: ImportPlan): PlanMatch | null {
  const result = scoredPlan(row, plan);
  return result ? stripScore(result) : null;
}

export function matchPlans(row: ImportMatchRow, plans: readonly ImportPlan[]) {
  const ranked: ScoredPlan[] = [];
  for (const plan of plans) {
    const scored = scoredPlan(row, plan);
    if (scored) ranked.push(scored);
  }
  ranked.sort(
    (left, right) =>
      right.score - left.score ||
      Math.abs(left.dateDeltaDays) - Math.abs(right.dateDeltaDays) ||
      left.due.localeCompare(right.due) ||
      left.id.localeCompare(right.id),
  );
  const top = ranked[0];
  const second = ranked[1];
  const ambiguous = !!top && !!second && top.score - second.score <= 2;
  const suggestedPlanId = top && !ambiguous ? top.id : null;
  const result = ranked.slice(0, MAX_CANDIDATES).map(stripScore);
  return { plans: result, ambiguous, suggestedPlanId };
}

export function classifyImportRows(
  rows: readonly ImportMatchRow[],
  context: {
    facts: readonly ExistingFact[];
    openPlans: readonly ExistingOpenPlan[];
    plans: readonly ImportPlan[];
  },
) {
  const factKeys = new Set(
    context.facts
      .filter((fact) => fact.kind === 'INCOME' || fact.kind === 'EXPENSE')
      .map((fact) => importKey(fact.kind, fact.date, fact.amount, fact.accountId)),
  );
  const planKeys = new Set(
    context.openPlans
      .filter((plan) => plan.kind === 'INCOME' || plan.kind === 'EXPENSE')
      .map((plan) => importKey(plan.kind, plan.due, plan.amount, plan.accountId)),
  );
  const plans = context.plans.filter(isMatchablePlan);
  const seenFile = new Set<string>();
  const infos: RowMatchInfo[] = rows.map((row) => {
    const key = importKey(row.kind, row.date, row.amount, row.accountId || null);
    const actual = row.done === true;
    let classification: ImportClassification;
    let duplicate: boolean;
    let matched: ReturnType<typeof matchPlans> | undefined;
    if (actual && !factKeys.has(key)) {
      matched = matchPlans(row, plans);
      classification = matched.plans.length ? 'plan-match' : 'new';
      duplicate = matched.plans.length ? seenFile.has(key) : planKeys.has(key) || seenFile.has(key);
    } else if (actual) {
      classification = 'already-recorded';
      duplicate = true;
    } else {
      const recorded = factKeys.has(key) || planKeys.has(key);
      classification = recorded ? 'already-recorded' : 'new';
      duplicate = recorded || seenFile.has(key);
    }
    seenFile.add(key);
    const result = matched ?? { plans: [], ambiguous: false, suggestedPlanId: null };
    return {
      classification,
      duplicate,
      ambiguous: result.ambiguous,
      suggestedPlanId: result.suggestedPlanId,
      plans: result.plans,
    };
  });
  return { infos, duplicates: infos.flatMap((info, index) => (info.duplicate ? [index] : [])) };
}
