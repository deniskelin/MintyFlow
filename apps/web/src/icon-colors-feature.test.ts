import { afterEach, describe, expect, test } from 'vitest';
import { setIconColorReferencesEnabled } from './icon-colors-feature';
import { appearanceInitialState, appearanceState, appearanceChoose } from './icon-picker';

afterEach(() => setIconColorReferencesEnabled(true));

describe('icon color references rollout flag', () => {
  test('compatibility mode keeps hex defaults and does not create theme references', () => {
    setIconColorReferencesEnabled(false);
    const portfolio = appearanceInitialState({ required: true, kind: 'portfolio' });
    expect(portfolio.initialStoredColor).toBe('#059669');
    expect(appearanceState(portfolio, portfolio.snapshot).fields).toEqual({ icon: 'wallet', color: '#059669' });

    const category = appearanceInitialState({ kind: 'category' });
    expect(category.initialStoredColor).toBe('#059669');
    expect(appearanceState(category, category.snapshot).fields).toEqual({});
    const withIcon = appearanceChoose(category, category.snapshot, 'wallet');
    expect(appearanceState(category, withIcon).fields).toEqual({ icon: 'wallet', color: '#059669' });
  });

  test('enabled mode keeps theme defaults', () => {
    setIconColorReferencesEnabled(true);
    const account = appearanceInitialState({ kind: 'account' });
    expect(account.initialStoredColor).toBe('theme');
    expect(appearanceState(account, account.snapshot).fields).toEqual({ color: 'theme' });
  });
});
