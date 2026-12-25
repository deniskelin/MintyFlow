import type { CreditPolicy, CreditSaveInput } from '@mintyflow/contracts';
import type { PaymentMode } from '@mintyflow/core';
import { ru } from './ru';

export type CreditManualDraft = {
  due: string;
  amount: string;
  minimum?: string | undefined;
  asOf?: string | undefined;
};

export type CreditDraftState = {
  mode: PaymentMode;
  planning: NonNullable<CreditPolicy['planning']>;
  strategy: NonNullable<CreditPolicy['strategy']>;
  interestMode: 'NONE' | 'LINKED' | 'CUSTOM';
  feePeriod: NonNullable<CreditPolicy['period']>;
  interestPeriod: NonNullable<CreditPolicy['period']>;
  recurring: boolean;
  manual: CreditManualDraft[];
};

export type CreditPolicyDraftInput = {
  existing?: CreditPolicy | null | undefined;
  state: CreditDraftState;
  values: Record<string, string>;
  multiple?: Record<string, readonly string[]> | undefined;
  cardLimit: string;
  revision: number;
  accounts?: readonly { id: string; name: string }[] | undefined;
};

export type CreditPolicyDraft = {
  policy: CreditSaveInput;
  sourceName: string;
};

function parseKopeks(text: string): string {
  const parsed = /^(\d{1,16})(?:[,.](\d{1,2}))?$/.exec(text.trim().replace(/[ \u00a0\u202f]/g, ''));
  if (!parsed) throw new Error(ru.invalidMoney);
  return BigInt(parsed[1]! + (parsed[2] ?? '').padEnd(2, '0')).toString();
}

function commaNumbers(value: string | undefined) {
  return (value ?? '').split(',').filter(Boolean).map(Number);
}

export function createCreditPolicyDraft({
  existing: t,
  state,
  values: v,
  multiple,
  cardLimit,
  revision,
  accounts = [],
}: CreditPolicyDraftInput): CreditPolicyDraft {
  const getAll = (key: string) => (multiple?.[key] ?? []).slice();
  const has = (key: string) => Object.prototype.hasOwnProperty.call(v, key);
  const independent = t?.interestLimit === 'LINKED' ? undefined : t?.interestLimit;
  const source = has('source') ? (v.source ?? '') : (t?.source ?? undefined);
  const interestLimit =
    state.interestMode === 'NONE'
      ? undefined
      : state.interestMode === 'LINKED'
        ? 'LINKED'
        : {
            start: v.interestStart ?? '',
            period: state.interestPeriod,
            days: Number(v.interestDays || 30),
            cycle: Number(v.interestCycle || 30),
            monthDay: Number(v.interestMonthDay || 1),
            cap: parseKopeks(v.interestCap ?? ''),
            applies: getAll('interestApplies') as ('WITHDRAW' | 'TRANSFER')[],
            ...(v.interestReset
              ? {
                  reset: v.interestReset,
                  used: v.interestReset === independent?.reset ? independent.used : '0',
                }
              : {}),
          };
  const policy: CreditSaveInput = {
    ...t,
    start: has('start') ? (v.start ?? '') : (t?.start ?? ''),
    ...(has('source') ? { source } : {}),
    ...(has('basis') ? { basis: v.basis === 'ALL' ? ('ALL' as const) : ('EXCESS' as const) } : {}),
    ...(has('paymentDue') ? { paymentDue: v.paymentDue ?? '' } : {}),
    mode: state.mode,
    planning: state.planning,
    strategy: state.strategy,
    interestLimit,
    period: state.feePeriod,
    days: Number(v.days || 30),
    monthDay: Number(v.monthDay || 1),
    cap: parseKopeks(v.cap ?? ''),
    paidCap: parseKopeks(v.paidCap ?? ''),
    feeRate: Number(parseKopeks(v.feeRate ?? '')),
    low: parseKopeks(v.low ?? ''),
    high: parseKopeks(v.high ?? ''),
    applies: getAll('applies') as ('WITHDRAW' | 'TRANSFER')[],
    reset: v.reset ?? t?.reset,
    used: v.reset !== t?.reset && v.reset ? '0' : t?.used,
    annual: Number(parseKopeks(v.annual ?? '')),
    interest: v.interest ? parseKopeks(v.interest) : '',
    alerts: getAll('alerts') as NonNullable<CreditSaveInput['alerts']>,
    reminders: commaNumbers(v.reminders),
    graceDays: commaNumbers(v.graceDays),
    accountLimit: has('accountLimit') ? parseKopeks(v.accountLimit ?? '') : cardLimit,
    revision,
    manual: state.manual
      .filter((b) => b.due)
      .map((b) => ({
        due: b.due,
        amount: parseKopeks(b.amount),
        ...(b.minimum ? { minimum: parseKopeks(b.minimum) } : {}),
        ...(b.asOf ? { asOf: b.asOf } : {}),
      })),
    targets: Object.fromEntries(
      Object.entries(v)
        .filter(([k, val]) => k.startsWith('target-') && val)
        .map(([k, val]) => [k.slice(7), val]),
    ),
    eligible: (state.mode === 'MANUAL'
      ? t?.eligible
      : (getAll('eligible') as NonNullable<CreditSaveInput['eligible']>)) as
      CreditSaveInput['eligible'] | undefined,
    cycle: Number(v.cycle || t?.cycle || 30),
    grace: Number(v.grace || t?.grace || 50),
    closingDay: Number(v.closingDay || t?.closingDay || 1),
    paymentDay: Number(v.paymentDay || t?.paymentDay || 11),
    minimum: parseKopeks(v.minimum ?? ''),
    rate: Number(parseKopeks(v.rate ?? '')),
    minimumCap: Number(parseKopeks(v.minimumCap ?? '')),
    minimumStep: parseKopeks(v.minimumStep ?? ''),
    percent: Number(parseKopeks(v.percent || '100')),
    fixed: parseKopeks(v.fixed || '0'),
    leadDays: Number(v.leadDays || 0),
    recurringDraw:
      state.recurring && v.recurringDestination
        ? { day: Number(v.recurringDay || 1), destination: v.recurringDestination }
        : null,
  };
  return {
    policy,
    sourceName: accounts.find((account) => account.id === source)?.name ?? '',
  };
}
