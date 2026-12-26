import { describe, expect, test } from 'vitest';
import {
  introInputSchema,
  introProgress,
  introSchema,
  introStep,
  introSteps,
  workspaceDataSchema,
} from '../src/index.js';

const base = {
  revision: 0,
  status: 'active' as const,
  goals: [] as ('expenses' | 'planning' | 'loans' | 'savings' | 'family' | 'analytics')[],
  completed: [] as ('goals' | 'portfolio' | 'account' | 'income' | 'expense' | 'loan' | 'forecast')[],
  links: {},
  hidden: false,
  family: false,
};

describe('onboarding steps', () => {
  test('personal scenario skips the portfolio step and keeps five useful steps', () => {
    expect(introSteps(['planning', 'savings'])).toEqual(['goals', 'account', 'income', 'expense', 'forecast']);
    expect(introStep({ ...base, goals: ['planning'], completed: ['goals'] })).toBe('account');
  });

  test('family scenario keeps portfolio selection and empty goals ask optional steps', () => {
    expect(introSteps(['family'])).toEqual(['goals', 'portfolio', 'account', 'income', 'expense', 'forecast']);
    expect(introSteps([])).toEqual(['goals', 'account', 'income', 'expense', 'loan', 'forecast']);
    expect(introSteps(['loans'])).toEqual(['goals', 'account', 'loan', 'forecast']);
  });

  test('progress counts only steps of the selected scenario', () => {
    expect(introProgress({ ...base, goals: ['planning'], completed: ['goals'] })).toEqual({
      step: 2,
      total: 5,
    });
    expect(
      introProgress({
        ...base,
        goals: ['planning'],
        completed: ['goals', 'portfolio', 'account', 'income', 'expense'],
      }),
    ).toEqual({ step: 5, total: 5 });
  });
});

describe('onboarding contracts', () => {
  test('existing stored intro states and new tour/hint actions stay compatible', () => {
    const parsed = introSchema.parse(base);
    expect(parsed).toMatchObject({ status: 'active' });
    expect(parsed.tour).toBeUndefined();
    expect(introSchema.parse({ ...base, tour: 'completed' }).tour).toBe('completed');
    expect(introInputSchema.safeParse({ action: 'tour', status: 'skipped' }).success).toBe(true);
    expect(introInputSchema.safeParse({ action: 'hints', enabled: false }).success).toBe(true);
    expect(introInputSchema.safeParse({ action: 'hints-reset' }).success).toBe(true);
    expect(introInputSchema.safeParse({ action: 'hint', hint: 'budgets' }).success).toBe(true);
    expect(introInputSchema.safeParse({ action: 'hint', hint: 'unknown' }).success).toBe(false);
    expect(introInputSchema.safeParse({ action: 'tour', status: 'unknown' }).success).toBe(false);
  });

  test('workspace accepts extended hints and optional tour state', () => {
    const workspace = {
      onboarded: true,
      seenHints: ['disabled', 'credits', 'recurring', 'budgets', 'savings', 'family', 'import'],
      trash: [],
      summary: { free: '0', net: '0', savings: '0', borrowed: '0' },
      rows: [],
      allSelected: true,
      selection: [],
      portfolios: [],
      intro: { ...base, status: 'finished' as const, tour: 'skipped' as const },
    };
    expect(workspaceDataSchema.safeParse(workspace).success).toBe(true);
    expect(workspaceDataSchema.safeParse({ ...workspace, seenHints: ['unknown'] }).success).toBe(false);
  });
});
