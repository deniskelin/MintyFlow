import { expect, test } from 'vitest';
import { paletteIdSchema } from '@mintyflow/contracts';
import { dashboardRu } from './dashboard-ru';
import { parseAppearance, themes } from './theme';

test('parses stored appearance and falls back to the mint palette', () => {
  expect(parseAppearance('dark/iris')).toEqual({ mode: 'dark', palette: 'iris' });
  expect(parseAppearance('system/mint')).toEqual({ mode: 'system', palette: 'mint' });
  expect(parseAppearance('system/standard')).toEqual({ mode: 'system', palette: 'mint' });
  expect(parseAppearance('light/removed')).toEqual({ mode: 'light', palette: 'mint' });
  expect(parseAppearance('light')).toEqual({ mode: 'light', palette: 'mint' });
  expect(parseAppearance('sepia/iris')).toBeUndefined();
  expect(parseAppearance('')).toBeUndefined();
  expect(parseAppearance(null)).toBeUndefined();
});

test('lists palettes in color order and names the default palette Мята', () => {
  const order = [
    'ruby',
    'terracotta',
    'amber',
    'olive',
    'pine',
    'mint',
    'lagoon',
    'ocean',
    'indigo',
    'iris',
    'plum',
    'berry',
    'rose',
    'sand',
    'graphite',
  ];
  expect(paletteIdSchema.options).toEqual(order);
  expect(Object.keys(themes)).toEqual(order);
  expect(Object.keys(dashboardRu.palettes)).toEqual(order);
  expect(dashboardRu.palettes.mint).toBe('Мята');
});
