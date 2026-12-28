import { describe, expect, test } from 'vitest';
import { moveDialogPortfolios } from './calendar';

const first = { id: 'first' } as Parameters<typeof moveDialogPortfolios>[1][number];
const second = { id: 'second' } as Parameters<typeof moveDialogPortfolios>[1][number];

describe('MoveDialog portfolios', () => {
  test('combined move passes all selected portfolio ids', () => {
    expect(moveDialogPortfolios(true, [first, second])).toEqual(['first', 'second']);
  });

  test('single move keeps the portfolio path and omits portfolios', () => {
    expect(moveDialogPortfolios(false, [first])).toBeUndefined();
  });
});
