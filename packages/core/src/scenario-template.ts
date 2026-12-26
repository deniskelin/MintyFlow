import {
  ZERO,
  assertNever,
  kopeks,
  max,
  neg,
  percent as percentOf,
  plusDays,
  type AccountId,
  type DateOnly,
  type Kopeks,
  type OperationId,
} from './domain.js';
import { progress } from './index.js';
import type { Operation } from './index.js';

export type ScenarioTemplateOperation = Operation & { name?: string | null };

export type ScenarioTemplateInput =
  | { type: 'DELAY_INCOME'; operationId: OperationId; days: number }
  | { type: 'REDUCE_INCOME'; operationIds: readonly OperationId[]; percent: number }
  | {
      type: 'EXTRA_EXPENSE';
      id: OperationId;
      name: string;
      amount: Kopeks;
      date: DateOnly;
      accountId: AccountId | null;
    };

export type ScenarioTemplateProblem =
  | 'INCOME_NOT_FOUND'
  | 'NO_INCOMES'
  | 'INVALID_DAYS'
  | 'INVALID_PERCENT'
  | 'INVALID_AMOUNT'
  | 'DATE_IN_PAST'
  | 'INVALID_NAME';

export type ScenarioTemplateChange =
  | {
      type: 'ADD';
      id: OperationId;
      kind: 'INCOME' | 'EXPENSE';
      name: string;
      amount: Kopeks;
      date: DateOnly;
      accountId: AccountId | null;
    }
  | { type: 'EDIT'; operationId: OperationId; amount?: Kopeks; date?: DateOnly }
  | { type: 'CANCEL'; operationId: OperationId };

export type ScenarioTemplateAffected = {
  change: 'SHIFT' | 'REDUCE' | 'ADD';
  operationId: OperationId;
  kind: 'INCOME' | 'EXPENSE';
  name: string;
  dateBefore: DateOnly | null;
  dateAfter: DateOnly;
  amountBefore: Kopeks;
  amountAfter: Kopeks;
  accountId: AccountId | null;
};

export type ScenarioTemplateResult =
  | { ok: true; changes: ScenarioTemplateChange[]; affected: ScenarioTemplateAffected[] }
  | { ok: false; problem: ScenarioTemplateProblem };

function operationName(operation: ScenarioTemplateOperation) {
  return operation.name ?? String(operation.id);
}

function eligibleIncome(operation: ScenarioTemplateOperation, today: DateOnly): Kopeks | null {
  if (operation.kind !== 'INCOME' || operation.closed || operation.cancelled || operation.group) return null;
  if (operation.due < today) return null;
  const { outstanding } = progress(operation);
  return outstanding > ZERO ? outstanding : null;
}

export function buildScenarioTemplate(
  operations: readonly ScenarioTemplateOperation[],
  template: ScenarioTemplateInput,
  today: DateOnly,
): ScenarioTemplateResult {
  switch (template.type) {
    case 'DELAY_INCOME': {
      if (!Number.isInteger(template.days) || template.days < 1 || template.days > 3650)
        return { ok: false, problem: 'INVALID_DAYS' };
      const operation = operations.find((item) => item.id === template.operationId);
      const outstanding = operation ? eligibleIncome(operation, today) : null;
      if (!operation || outstanding === null) return { ok: false, problem: 'INCOME_NOT_FOUND' };
      const dateAfter = plusDays(operation.due, template.days);
      return {
        ok: true,
        changes: [{ type: 'EDIT', operationId: operation.id, date: dateAfter }],
        affected: [
          {
            change: 'SHIFT',
            operationId: operation.id,
            kind: 'INCOME',
            name: operationName(operation),
            dateBefore: operation.due,
            dateAfter,
            amountBefore: outstanding,
            amountAfter: outstanding,
            accountId: operation.accountId,
          },
        ],
      };
    }
    case 'REDUCE_INCOME': {
      if (!Number.isInteger(template.percent) || template.percent < 1 || template.percent > 100)
        return { ok: false, problem: 'INVALID_PERCENT' };
      const ids = [...new Set(template.operationIds)];
      if (!ids.length) return { ok: false, problem: 'NO_INCOMES' };
      const changes: ScenarioTemplateChange[] = [];
      const affected: ScenarioTemplateAffected[] = [];
      for (const id of ids) {
        const operation = operations.find((item) => item.id === id);
        const outstanding = operation ? eligibleIncome(operation, today) : null;
        if (!operation || outstanding === null) return { ok: false, problem: 'INCOME_NOT_FOUND' };
        const name = operationName(operation);
        if (template.percent === 100) {
          changes.push({ type: 'CANCEL', operationId: operation.id });
          affected.push({
            change: 'REDUCE',
            operationId: operation.id,
            kind: 'INCOME',
            name,
            dateBefore: operation.due,
            dateAfter: operation.due,
            amountBefore: outstanding,
            amountAfter: ZERO,
            accountId: operation.accountId,
          });
          continue;
        }
        const reduced = max(kopeks(percentOf(outstanding, (100 - template.percent) * 100)), kopeks(1n));
        if (reduced >= outstanding) continue;
        changes.push({ type: 'EDIT', operationId: operation.id, amount: reduced });
        affected.push({
          change: 'REDUCE',
          operationId: operation.id,
          kind: 'INCOME',
          name,
          dateBefore: operation.due,
          dateAfter: operation.due,
          amountBefore: outstanding,
          amountAfter: reduced,
          accountId: operation.accountId,
        });
      }
      return { ok: true, changes, affected };
    }
    case 'EXTRA_EXPENSE': {
      const name = template.name.trim();
      if (!name) return { ok: false, problem: 'INVALID_NAME' };
      if (template.amount <= ZERO) return { ok: false, problem: 'INVALID_AMOUNT' };
      if (template.date < today) return { ok: false, problem: 'DATE_IN_PAST' };
      return {
        ok: true,
        changes: [
          {
            type: 'ADD',
            id: template.id,
            kind: 'EXPENSE',
            name,
            amount: template.amount,
            date: template.date,
            accountId: template.accountId,
          },
        ],
        affected: [
          {
            change: 'ADD',
            operationId: template.id,
            kind: 'EXPENSE',
            name,
            dateBefore: null,
            dateAfter: template.date,
            amountBefore: ZERO,
            amountAfter: template.amount,
            accountId: template.accountId,
          },
        ],
      };
    }
    default:
      return assertNever(template);
  }
}

export type ScenarioPlanDay = {
  date: DateOnly;
  close: Kopeks;
  freeLow: Kopeks;
  steps: readonly { id: OperationId; free: Kopeks }[];
};

export type ScenarioGap = {
  kind: 'NEW' | 'WORSENED';
  date: DateOnly;
  shortfall: Kopeks;
  baseShortfall: Kopeks;
  operationId: OperationId | null;
  operationName: string | null;
};

export type ScenarioRecovery =
  { status: 'RECOVERED'; date: DateOnly; balance: Kopeks } | { status: 'BEYOND_HORIZON' };

export type ScenarioGapAnalysis = {
  gap: ScenarioGap | null;
  minBalance: Kopeks;
  minDate: DateOnly;
  recovery: ScenarioRecovery | null;
};

export function analyzeScenarioGap(
  baseDays: readonly ScenarioPlanDay[],
  scenarioDays: readonly ScenarioPlanDay[],
  today: DateOnly,
  through: DateOnly,
  names: Readonly<Record<string, string>> = {},
): ScenarioGapAnalysis {
  const inRange = scenarioDays.filter((day) => day.date >= today && day.date <= through);
  const first = inRange[0];
  if (!first) throw new RangeError('horizon');
  let minBalance = first.freeLow;
  let minDate = first.date;
  for (const day of inRange) {
    if (day.freeLow < minBalance) {
      minBalance = day.freeLow;
      minDate = day.date;
    }
  }
  const baseByDate = new Map(baseDays.map((day) => [day.date, day]));
  let gap: ScenarioGap | null = null;
  let recovery: ScenarioRecovery | null = null;
  for (let index = 0; index < inRange.length; index++) {
    const day = inRange[index]!;
    if (day.freeLow >= ZERO) continue;
    const baseLow = baseByDate.get(day.date)!.freeLow;
    const scenarioShortfall = neg(day.freeLow);
    const baseShortfall = baseLow < ZERO ? neg(baseLow) : ZERO;
    if (scenarioShortfall <= baseShortfall) continue;
    let stepId: OperationId | null = null;
    let stepFree: Kopeks | null = null;
    for (const step of day.steps) {
      if (stepFree === null || step.free < stepFree) {
        stepFree = step.free;
        stepId = step.id;
      }
    }
    const causedBy = stepFree === day.freeLow ? stepId : null;
    gap = {
      kind: baseShortfall > ZERO ? 'WORSENED' : 'NEW',
      date: day.date,
      shortfall: scenarioShortfall,
      baseShortfall,
      operationId: causedBy,
      operationName: causedBy === null ? null : (names[causedBy] ?? null),
    };
    if (day.close >= ZERO) {
      recovery = { status: 'RECOVERED', date: day.date, balance: day.close };
    } else {
      for (const next of inRange.slice(index + 1)) {
        if (next.close >= ZERO) {
          recovery = { status: 'RECOVERED', date: next.date, balance: next.close };
          break;
        }
      }
      if (recovery === null) recovery = { status: 'BEYOND_HORIZON' };
    }
    break;
  }
  return { gap, minBalance, minDate, recovery };
}
