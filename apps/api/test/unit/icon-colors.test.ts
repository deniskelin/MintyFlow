import { describe, expect, test } from 'vitest';
import {
  defaultIconColor,
  iconColorReferencesEnabled,
  parseIconColorReferencesEnabled,
} from '../../src/icon-colors.js';

describe('icon color rollout flag', () => {
  test('parses only explicit positive values and defaults to compatibility mode', () => {
    for (const value of [undefined, '', '0', 'false', 'off', 'yes', 'enabled']) {
      expect(parseIconColorReferencesEnabled(value)).toBe(false);
    }
    for (const value of ['1', 'true', 'TRUE', ' True ']) {
      expect(parseIconColorReferencesEnabled(value)).toBe(true);
    }
    expect(iconColorReferencesEnabled({})).toBe(false);
    expect(iconColorReferencesEnabled({ ICON_COLOR_REFERENCES_ENABLED: '1' })).toBe(true);
  });

  test('creation default is legacy hex in compatibility mode and theme in new mode', () => {
    expect(defaultIconColor({})).toBe('#059669');
    expect(defaultIconColor({ ICON_COLOR_REFERENCES_ENABLED: 'false' })).toBe('#059669');
    expect(defaultIconColor({ ICON_COLOR_REFERENCES_ENABLED: '1' })).toBe('theme');
    expect(defaultIconColor({ ICON_COLOR_REFERENCES_ENABLED: 'true' })).toBe('theme');
  });
});
