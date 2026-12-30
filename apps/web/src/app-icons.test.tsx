import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import { paletteIdSchema } from '@mintyflow/contracts';
import { AppIcon } from './app-icon';
import {
  APP_ICON_REFERENCE,
  APP_ICON_SIZES,
  appIconPalette,
  appIconPath,
  applyAppIconLinks,
  isAppIconSize,
  readAppIconAppearance,
} from './app-icons';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('reference palette table covers every palette and theme with approved colors', () => {
  expect(Object.keys(APP_ICON_REFERENCE).sort()).toEqual([...paletteIdSchema.options].sort());
  for (const palette of paletteIdSchema.options) {
    for (const theme of ['light', 'dark'] as const) {
      const colors = APP_ICON_REFERENCE[palette][theme];
      expect(colors.background).toMatch(/^#[0-9a-f]{6}$/);
      expect(colors.foreground).toMatch(/^#[0-9a-f]{6}$/);
      expect(colors.accent).toMatch(/^#[0-9a-f]{6}$/);
    }
  }
  expect(APP_ICON_REFERENCE.standard.light).toEqual({
    background: '#059669',
    foreground: '#ffffff',
    accent: '#90fadb',
  });
  expect(APP_ICON_REFERENCE.standard.dark.accent).toBe('#167a60');
  expect(APP_ICON_REFERENCE.ocean.dark.accent).toBe('#1c4d82');
  expect(APP_ICON_REFERENCE.lagoon.dark.accent).toBe('#296d75');
});

test('builds paths for square, rounded and maskable icons of every size', () => {
  expect(appIconPath('ocean', 'dark', 'rounded', 64)).toBe('/icons/ocean/dark/icon-rounded-64.png');
  expect(appIconPath('iris', 'light', 'square', 180)).toBe('/icons/iris/light/icon-180.png');
  expect(appIconPath('graphite', 'dark', 'maskable')).toBe('/icons/graphite/dark/icon-maskable.png');
  expect(APP_ICON_SIZES).toEqual([16, 32, 48, 64, 96, 128, 144, 152, 180, 192, 256, 384, 512]);
  expect(isAppIconSize(64)).toBe(true);
  expect(isAppIconSize(65)).toBe(false);
});

test('falls back to the standard palette for an unknown stored value', () => {
  expect(appIconPalette('removed')).toBe('standard');
  expect(appIconPalette(undefined)).toBe('standard');
  expect(appIconPalette('lagoon')).toBe('lagoon');
});

test('reads appearance from the root dataset and defaults outside the browser', () => {
  expect(readAppIconAppearance()).toEqual({ palette: 'standard', theme: 'light' });
  vi.stubGlobal('document', {
    documentElement: { dataset: { palette: 'ocean', theme: 'dark' } },
  });
  expect(readAppIconAppearance()).toEqual({ palette: 'ocean', theme: 'dark' });
  vi.stubGlobal('document', {
    documentElement: { dataset: { palette: 'removed', theme: 'light' } },
  });
  expect(readAppIconAppearance()).toEqual({ palette: 'standard', theme: 'light' });
});

test('updates favicon and touch icon links for the active palette and theme', () => {
  const links = [
    {
      dataset: { appIcon: 'rounded-16' },
      href: '/icons/standard/light/icon-rounded-16.png',
      getAttribute(name: string) {
        return name === 'href' ? this.href : null;
      },
      setAttribute(name: string, value: string) {
        if (name === 'href') this.href = value;
      },
    },
    {
      dataset: { appIcon: 'square-180' },
      href: '/icons/standard/light/icon-180.png',
      getAttribute(name: string) {
        return name === 'href' ? this.href : null;
      },
      setAttribute(name: string, value: string) {
        if (name === 'href') this.href = value;
      },
    },
    {
      dataset: { appIcon: 'unknown-64' },
      href: '/icons/standard/light/icon-64.png',
      getAttribute(name: string) {
        return name === 'href' ? this.href : null;
      },
      setAttribute(name: string, value: string) {
        if (name === 'href') this.href = value;
      },
    },
  ];
  applyAppIconLinks({ querySelectorAll: () => links } as unknown as Document, 'iris', 'dark');
  expect(links[0]!.href).toBe('/icons/iris/dark/icon-rounded-16.png');
  expect(links[1]!.href).toBe('/icons/iris/dark/icon-180.png');
  expect(links[2]!.href).toBe('/icons/standard/light/icon-64.png');
});

test('AppIcon renders the standard rounded mark by default', () => {
  const html = renderToStaticMarkup(<AppIcon className="brand-mark" width={30} height={30} />);
  expect(html).toContain('class="brand-mark"');
  expect(html).toContain('width="30"');
  expect(html).toContain('height="30"');
  expect(html).toContain('alt=""');
  expect(html).toContain('src="/icons/standard/light/icon-rounded-64.png"');
});
