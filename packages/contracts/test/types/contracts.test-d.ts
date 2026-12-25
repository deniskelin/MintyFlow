import { expectTypeOf } from 'expect-type';
import {
  routeAddress,
  type Account,
  type AnalyticsLine,
  type CreditReport,
  type Entry,
  type HistoryRow,
  type Portfolio,
  type WorkspaceData,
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

expectTypeOf(routeAddress('health.get')).toEqualTypeOf<string>();
expectTypeOf(
  routeAddress('portfolios.projection', {
    params: { id: 'id' },
    query: { date: '2026-12-01' },
  }),
).toEqualTypeOf<string>();
// @ts-expect-error для маршрута с параметром нужен id
routeAddress('portfolios.projection');
// @ts-expect-error неизвестный параметр маршрута
routeAddress('portfolios.projection', { params: { portfolioId: 'id' } });
