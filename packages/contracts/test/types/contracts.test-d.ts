import { expectTypeOf } from 'expect-type';
import type {
  Account,
  AnalyticsLine,
  CreditReport,
  Entry,
  HistoryRow,
  Portfolio,
  WorkspaceData,
} from '../../src/index.js';

expectTypeOf<WorkspaceData['rows']>().toEqualTypeOf<Entry[]>();
expectTypeOf<Portfolio['accounts']>().toEqualTypeOf<Account[]>();
expectTypeOf<Entry['amount']>().toEqualTypeOf<string>();
expectTypeOf<Entry['kind']>().toEqualTypeOf<
  | 'INCOME'
  | 'EXPENSE'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'FEE'
  | 'INTEREST'
  | 'REFUND'
  | 'ADJUST_UP'
  | 'ADJUST_DOWN'
>();
expectTypeOf<Entry['transfer']>().toEqualTypeOf<
  'TRANSFER' | 'REPAY' | 'WITHDRAW' | 'LOAN_RECEIPT' | 'LOAN_PAYMENT' | null
>();
expectTypeOf<AnalyticsLine['fact']>().toEqualTypeOf<string>();
expectTypeOf<CreditReport['bills'][number]['remaining']>().toEqualTypeOf<string>();
expectTypeOf<HistoryRow['changes'][number]['previous'][string]>().toEqualTypeOf<
  string | number | string[] | boolean | null
>();
expectTypeOf<Entry>().not.toBeAny();

// @ts-expect-error суммы передаются строками, а не числами
const amount: Entry['amount'] = 100;
void amount;
