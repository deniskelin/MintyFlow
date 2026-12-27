import { expect, test } from 'vitest';
import { parseAppearance } from './theme';

test('parses stored appearance and falls back to the standard palette', () => {
  expect(parseAppearance('dark/iris')).toEqual({ mode: 'dark', palette: 'iris' });
  expect(parseAppearance('system/standard')).toEqual({ mode: 'system', palette: 'standard' });
  expect(parseAppearance('light/removed')).toEqual({ mode: 'light', palette: 'standard' });
  expect(parseAppearance('light')).toEqual({ mode: 'light', palette: 'standard' });
  expect(parseAppearance('sepia/iris')).toBeUndefined();
  expect(parseAppearance('')).toBeUndefined();
  expect(parseAppearance(null)).toBeUndefined();
});
