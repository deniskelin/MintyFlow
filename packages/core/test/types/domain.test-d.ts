import { expectTypeOf } from 'expect-type';
import {
  formatKopeks,
  kopeks,
  parseDateOnly,
  parseKopeks,
  type Account,
  type DateOnly,
  type Kopeks,
  assertNever,
  type OperationKind,
} from '../../src/index.js';

expectTypeOf(parseKopeks('100')).toEqualTypeOf<Kopeks>();
expectTypeOf(formatKopeks(kopeks(100n))).toEqualTypeOf<string>();
expectTypeOf(parseDateOnly('2026-12-18')).toEqualTypeOf<DateOnly>();
expectTypeOf<Account['balance']>().toEqualTypeOf<Kopeks>();
expectTypeOf<Account['opening']>().toEqualTypeOf<DateOnly>();
expectTypeOf<Kopeks>().not.toEqualTypeOf<bigint>();
expectTypeOf<DateOnly>().not.toEqualTypeOf<string>();

// @ts-expect-error обычный bigint нельзя передать туда, где ожидаются копейки
formatKopeks(1n);
// @ts-expect-error строку-дату нельзя выдать за деньги
const wrong: Kopeks = '100' as DateOnly;
void wrong;

function handle(kind: OperationKind): string {
  switch (kind) {
    case 'INCOME':
      return 'income';
    case 'EXPENSE':
      return 'expense';
    case 'TRANSFER_IN':
    case 'TRANSFER_OUT':
      return 'transfer';
    case 'FEE':
    case 'INTEREST':
      return 'charge';
    case 'REFUND':
      return 'refund';
    case 'ADJUST_UP':
    case 'ADJUST_DOWN':
      return 'adjustment';
    default:
      return assertNever(kind);
  }
}
void handle;
