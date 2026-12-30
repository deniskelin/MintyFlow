import { afterEach, expect, test, vi } from 'vitest';
import { paletteIdSchema } from '@mintyflow/contracts';
import { dashboardRu } from './dashboard-ru';
import { defaultAppearance, parseAppearance, readStoredAppearance, themes } from './theme';

afterEach(() => {
  vi.unstubAllGlobals();
});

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

test('reads stored appearance from local storage and falls back to session storage', () => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'minty-appearance' ? 'dark/iris' : null),
  });
  vi.stubGlobal('sessionStorage', {
    getItem: () => 'light/ocean',
  });
  expect(readStoredAppearance()).toEqual({ mode: 'dark', palette: 'iris' });

  vi.stubGlobal('localStorage', { getItem: () => null });
  expect(readStoredAppearance()).toEqual({ mode: 'light', palette: 'ocean' });

  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('blocked');
    },
  });
  vi.stubGlobal('sessionStorage', {
    getItem: () => {
      throw new Error('blocked');
    },
  });
  expect(readStoredAppearance()).toBeUndefined();
  expect(defaultAppearance).toEqual({ mode: 'system', palette: 'mint' });
});
