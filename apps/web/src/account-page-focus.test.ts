import { describe, expect, test } from 'vitest';
import { accountTabFocusTarget } from './account-shared';

describe('фокус после смены вкладки счёта', () => {
  test('клик и переход по предку ведут к заголовку, а не к кнопке вкладки', () => {
    expect(accountTabFocusTarget('settings', false)).toBe('settings-heading');
    expect(accountTabFocusTarget('overview', false)).toBe('overview-heading');
  });

  test('стрелки по tablist сохраняют фокус на активной вкладке', () => {
    expect(accountTabFocusTarget('settings', true)).toBe('tab');
  });
});
