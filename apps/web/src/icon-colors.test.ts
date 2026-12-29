import { describe, expect, test } from 'vitest';
import { iconColorVariableName, iconPalettes, sameColorReference, type PaletteId } from '@mintyflow/contracts';
import {
  contrastRatio,
  displayHsl,
  hexToRgb,
  hslToHex,
  hslToRgb,
  isLowContrast,
  isLowContrastRatio,
  normalizeHexInput,
  parseCssColor,
  rgbToHex,
  rgbToHsl,
  roundedHue,
} from './color-utils';
import {
  actualIconHex,
  actualIconRgb,
  classifyColorReference,
  DEFAULT_THEME_ACCENT,
  elementBackgroundRgb,
  ensureIconColorStyles,
  iconColorCss,
  iconContrastRatio,
  isLowIconContrast,
  resolveIconColor,
} from './icon-colors';
import { themes } from './theme';

function srgbFromLinear(value: number) {
  return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
}

function srgbColor(luminance: number) {
  const channel = srgbFromLinear(luminance);
  return `color(srgb ${channel} ${channel} ${channel})`;
}

describe('color conversions', () => {
  test('control vectors HEX -> RGB -> HSL', () => {
    expect(hexToRgb('#a94dc1')).toEqual({ r: 169, g: 77, b: 193 });
    expect(displayHsl(rgbToHsl(hexToRgb('#a94dc1')))).toEqual({ h: 288, s: 48, l: 53 });
    expect(hexToRgb('#ff0000')).toEqual({ r: 255, g: 0, b: 0 });
    expect(displayHsl(rgbToHsl(hexToRgb('#ff0000')))).toEqual({ h: 0, s: 100, l: 50 });
    expect(hexToRgb('#808080')).toEqual({ r: 128, g: 128, b: 128 });
    expect(displayHsl(rgbToHsl(hexToRgb('#808080')))).toEqual({ h: 0, s: 0, l: 50 });
  });

  test('HSL -> HEX follows rounding rules and boundary colors', () => {
    expect(hslToHex({ h: 0, s: 100, l: 50 })).toBe('#ff0000');
    expect(hslToHex({ h: 288, s: 48, l: 53 })).toBe('#aa4ec1');
    expect(hslToHex({ h: 120, s: 100, l: 0 })).toBe('#000000');
    expect(hslToHex({ h: 120, s: 100, l: 100 })).toBe('#ffffff');
    expect(hslToHex({ h: 0, s: 100, l: 50 })).toBe(rgbToHex(hslToRgb({ h: 0, s: 100, l: 50 })));
  });

  test('hue display rounds modulo 360', () => {
    const exact = rgbToHsl(hexToRgb('#ff0001'));
    expect(exact.h).toBeGreaterThan(359);
    expect(exact.h).toBeLessThan(360);
    expect(roundedHue(exact.h)).toBe(0);
    expect(displayHsl(exact).h).toBe(0);
  });

  test('normalizes pasted HEX input', () => {
    expect(normalizeHexInput('A94DC1')).toBe('#a94dc1');
    expect(normalizeHexInput(' #a94dc1 ')).toBe('#a94dc1');
    expect(normalizeHexInput('#abc')).toBeNull();
    expect(normalizeHexInput('#gggggg')).toBeNull();
    expect(normalizeHexInput('')).toBeNull();
    expect(normalizeHexInput('#a94dc11')).toBeNull();
  });

  test('parses computed CSS color forms', () => {
    expect(parseCssColor('rgb(5, 124, 89)')).toEqual({ r: 5, g: 124, b: 89 });
    expect(parseCssColor('rgba(5 124 89 / 0.5)')).toEqual({ r: 5, g: 124, b: 89 });
    expect(parseCssColor('color(srgb 0.5 0.25 1)')).toEqual({ r: 127.5, g: 63.75, b: 255 });
    expect(parseCssColor('#057c59')).toEqual({ r: 5, g: 124, b: 89 });
    expect(parseCssColor('transparent')).toBeNull();
  });

  test('WCAG contrast ratio and strict threshold', () => {
    expect(contrastRatio({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 })).toBeCloseTo(21, 5);
    expect(contrastRatio({ r: 255, g: 255, b: 255 }, { r: 255, g: 255, b: 255 })).toBe(1);
    expect(isLowContrastRatio(2.999)).toBe(true);
    expect(isLowContrastRatio(3)).toBe(false);
    expect(isLowContrastRatio(3.001)).toBe(false);
    expect(isLowContrast({ r: 204, g: 204, b: 204 }, { r: 255, g: 255, b: 255 })).toBe(true);
    expect(isLowContrast({ r: 128, g: 128, b: 128 }, { r: 255, g: 255, b: 255 })).toBe(false);
  });
});

describe('icon color references', () => {
  test('resolves theme, adaptive palette color, custom hex and unknown references', () => {
    expect(resolveIconColor('theme')).toBe('var(--accent)');
    expect(resolveIconColor('palette:popular:emerald')).toBe('var(--icon-color-popular-emerald, var(--accent))');
    expect(resolveIconColor('#A94DC1')).toBe('#a94dc1');
    expect(resolveIconColor('palette:future:red')).toBe('var(--accent)');
    expect(resolveIconColor('not-a-color')).toBe('var(--accent)');
    expect(resolveIconColor(null)).toBe('#059669');
    expect(resolveIconColor(undefined, 'var(--accent)')).toBe('var(--accent)');
  });

  test('classifies references without comparing rendered colors', () => {
    expect(classifyColorReference('theme')).toEqual({ type: 'theme', reference: 'theme' });
    expect(classifyColorReference('palette:popular:red')).toEqual({
      type: 'palette',
      paletteId: 'popular',
      colorId: 'red',
      known: true,
      reference: 'palette:popular:red',
    });
    expect(classifyColorReference('palette:future:red')).toEqual({
      type: 'palette',
      paletteId: 'future',
      colorId: 'red',
      known: false,
      reference: 'palette:future:red',
    });
    expect(classifyColorReference('#A94DC1')).toEqual({
      type: 'custom',
      hex: '#a94dc1',
      reference: '#a94dc1',
    });
    expect(classifyColorReference('mystery')).toEqual({ type: 'unknown', reference: 'mystery' });
    expect(classifyColorReference(null)).toEqual({ type: 'unknown', reference: null });
  });

  test('sameColorReference compares hex case-insensitively and keeps other references exact', () => {
    expect(sameColorReference('#A94DC1', '#a94dc1')).toBe(true);
    expect(sameColorReference('#A94DC1', 'palette:popular:red')).toBe(false);
    expect(sameColorReference('theme', 'theme')).toBe(true);
    expect(sameColorReference('palette:popular:red', 'palette:popular:red')).toBe(true);
    expect(sameColorReference(undefined, null)).toBe(true);
    expect(sameColorReference(null, 'theme')).toBe(false);
  });

  test('generates light and dark CSS variables from the contract registry', () => {
    const css = iconColorCss();
    expect(css.startsWith(':root{')).toBe(true);
    expect(css).toContain(":root[data-theme='dark']{");
    const [lightPart, darkPart] = css.split(":root[data-theme='dark']{");
    for (const palette of iconPalettes) {
      for (const color of palette.colors) {
        const variable = iconColorVariableName(palette.id, color.id);
        expect(lightPart).toContain(`${variable}:${color.light};`);
        expect(darkPart).toContain(`${variable}:${color.dark};`);
      }
    }
    expect(iconColorCss()).toBe(css);
  });

  test('ensureIconColorStyles creates one style element and updates its text', () => {
    const style = {
      id: '',
      textContent: '',
      attributes: new Map<string, string>(),
      setAttribute(name: string, value: string) {
        this.attributes.set(name, value);
      },
    };
    let appended: unknown;
    const doc = {
      getElementById: () => null,
      createElement: () => style,
      head: {
        append: (element: unknown) => {
          appended = element;
        },
      },
    } as unknown as Document;
    const created = ensureIconColorStyles(doc);
    expect(appended).toBe(style);
    expect(created?.id).toBe('mintyflow-icon-colors');
    expect(style.textContent).toBe(iconColorCss());
    expect(style.attributes.has('data-icon-colors')).toBe(true);
    const existingDoc = {
      getElementById: () => style,
      createElement: () => {
        throw new Error('should reuse existing style');
      },
    } as unknown as Document;
    ensureIconColorStyles(existingDoc);
    expect(style.textContent).toBe(iconColorCss());
  });

  test('reads actual RGB for contrast via injected computed style', () => {
    const calls: string[] = [];
    const reader = (expression: string) => {
      calls.push(expression);
      if (expression === 'var(--accent)') return 'rgb(5, 124, 89)';
      return 'rgb(4, 120, 87)';
    };
    expect(actualIconRgb('theme', reader)).toEqual({ r: 5, g: 124, b: 89 });
    expect(actualIconRgb('palette:popular:emerald', reader)).toEqual({ r: 4, g: 120, b: 87 });
    expect(actualIconRgb('palette:future:red', reader)).toEqual({ r: 5, g: 124, b: 89 });
    expect(calls).toEqual(['var(--accent)', 'var(--icon-color-popular-emerald, var(--accent))', 'var(--accent)']);
  });

  test('custom hex is parsed without touching computed styles; null uses the legacy fallback', () => {
    const reader = () => {
      throw new Error('computed style must not be read for custom colors');
    };
    expect(actualIconRgb('#A94DC1', reader)).toEqual({ r: 169, g: 77, b: 193 });
    expect(actualIconHex('#A94DC1', reader)).toBe('#a94dc1');
    expect(actualIconRgb(null, () => null)).toEqual(hexToRgb('#059669'));
  });

  test('falls back to the standard light accent from theme.css when computed style is unavailable', () => {
    expect(actualIconRgb('theme', () => null)).toEqual(hexToRgb(DEFAULT_THEME_ACCENT));
    expect(DEFAULT_THEME_ACCENT).toBe('#057c59');
  });

  test('contrast threshold < 3 and exactly 3 through injected computed color', () => {
    const white = { r: 255, g: 255, b: 255 };
    const exactThree = () => srgbColor(0.3);
    const slightlyBelow = () => srgbColor(0.31);
    expect(iconContrastRatio('theme', white, exactThree)).toBeGreaterThanOrEqual(3);
    expect(isLowIconContrast('theme', white, exactThree)).toBe(false);
    expect(isLowIconContrast('theme', white, slightlyBelow)).toBe(true);
  });

  test('finds the nearest opaque ancestor background without requiring a dialog', () => {
    const root = { parentElement: null } as unknown as Element;
    const parent = { parentElement: root } as unknown as Element;
    const child = { parentElement: parent } as unknown as Element;
    const backgrounds = new Map<Element, string>([
      [child, 'rgba(0, 0, 0, 0)'],
      [parent, 'rgba(0, 0, 0, 0)'],
      [root, 'rgb(241, 245, 244)'],
    ]);
    const rgb = elementBackgroundRgb(child, (element) => ({
      backgroundColor: backgrounds.get(element) ?? 'transparent',
    }));
    expect(rgb).toEqual({ r: 241, g: 245, b: 244 });
  });
});

describe('palette contrast across built-in themes', () => {
  const paletteIds = Object.keys(themes) as PaletteId[];
  const themeSchemes = ['light', 'dark'] as const;

  function accentFor(paletteId: PaletteId, scheme: 'light' | 'dark') {
    if (paletteId === 'standard') return scheme === 'light' ? '#057c59' : '#56dfb4';
    return themes[paletteId][scheme].action;
  }

  test('all 15 adaptive colors provide at least 4.5:1 against background and surface', () => {
    const failures: string[] = [];
    for (const palette of iconPalettes) {
      for (const color of palette.colors) {
        for (const scheme of themeSchemes) {
          const foreground = hexToRgb(scheme === 'light' ? color.light : color.dark);
          for (const paletteId of paletteIds) {
            for (const role of ['background', 'surface'] as const) {
              const background = hexToRgb(themes[paletteId][scheme][role]);
              const ratio = contrastRatio(foreground, background);
              if (ratio < 4.5) {
                failures.push(`${palette.id}:${color.id} ${scheme} on ${paletteId}.${role}: ${ratio.toFixed(3)}`);
              }
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  test('theme accent provides at least 3:1 against background and surface in both themes', () => {
    const failures: string[] = [];
    for (const paletteId of paletteIds) {
      for (const scheme of themeSchemes) {
        const foreground = hexToRgb(accentFor(paletteId, scheme));
        for (const role of ['background', 'surface'] as const) {
          const background = hexToRgb(themes[paletteId][scheme][role]);
          const ratio = contrastRatio(foreground, background);
          if (ratio < 3) {
            failures.push(`${paletteId} ${scheme} accent on ${role}: ${ratio.toFixed(3)}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
