import { describe, expect, test } from 'vitest';
import {
  accountTypeColorInputSchema,
  accountTypeColorSchema,
  colorReferenceSchema,
  dataArchiveAccountTypeSchema,
  dataArchiveCategorySchema,
  iconColorVariableName,
  iconPalettes,
  portfolioSettingsInputSchema,
  sameColorReference,
  typeInputSchema,
} from '../src/index.js';

const id = '00000000-0000-0000-0000-000000000001';

describe('icon colors', () => {
  test('registry keeps the popular and vivid palettes with exact ids', () => {
    expect(iconPalettes).toHaveLength(2);
    const palette = iconPalettes[0]!;
    expect(palette.id).toBe('popular');
    expect(palette.colors.map((color) => color.id)).toEqual([
      'red',
      'coral',
      'orange',
      'amber',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'sky',
      'blue',
      'indigo',
      'violet',
      'pink',
      'slate',
    ]);
    expect(palette.colors[4]).toEqual({ id: 'yellow', light: '#A16207', dark: '#FACC15' });
    expect(iconColorVariableName('popular', 'red')).toBe('--icon-color-popular-red');
    const vivid = iconPalettes[1]!;
    expect(vivid.id).toBe('vivid');
    expect(vivid.colors.map((color) => color.id)).toEqual([
      'red',
      'orange',
      'amber',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'cyan',
      'blue',
      'indigo',
      'violet',
      'fuchsia',
      'pink',
      'slate',
    ]);
    expect(vivid.colors[0]).toEqual({ id: 'red', light: '#D62222', dark: '#FF5C5C' });
    expect(iconColorVariableName('vivid', 'red')).toBe('--icon-color-vivid-red');
  });

  test('color references accept theme, known palette colors and hex in both cases', () => {
    expect(colorReferenceSchema.parse('theme')).toBe('theme');
    expect(colorReferenceSchema.parse('palette:popular:emerald')).toBe('palette:popular:emerald');
    expect(colorReferenceSchema.parse('palette:vivid:red')).toBe('palette:vivid:red');
    expect(colorReferenceSchema.parse('#A94DC1')).toBe('#a94dc1');
    expect(colorReferenceSchema.parse('#a94dc1')).toBe('#a94dc1');
  });

  test.each([
    'THEME',
    'palette:unknown:red',
    'palette:popular:unknown',
    'palette:popular:red:extra',
    'palette:POPULAR:red',
    'palette:popular:-red',
    'palette:popular:red-',
    'palette:popular:red--dark',
    '#abc',
    '#gggggg',
    '',
    'red',
  ])('color references reject %s', (value) => {
    expect(colorReferenceSchema.safeParse(value).success).toBe(false);
  });

  test('sameColorReference compares hex case-insensitively and other references exactly', () => {
    expect(sameColorReference('#A94DC1', '#a94dc1')).toBe(true);
    expect(sameColorReference('#a94dc1', '#a94dc2')).toBe(false);
    expect(sameColorReference('theme', 'theme')).toBe(true);
    expect(sameColorReference('palette:popular:red', 'palette:popular:red')).toBe(true);
    expect(sameColorReference('palette:popular:red', '#B91C1C')).toBe(false);
    expect(sameColorReference(null, null)).toBe(true);
    expect(sameColorReference(undefined, null)).toBe(true);
    expect(sameColorReference(null, 'theme')).toBe(false);
    expect(sameColorReference('theme', undefined)).toBe(false);
  });

  test('account type input requires a hex and archive/read allows null', () => {
    expect(accountTypeColorInputSchema.parse('#A94DC1')).toBe('#a94dc1');
    expect(accountTypeColorInputSchema.safeParse('theme').success).toBe(false);
    expect(accountTypeColorInputSchema.safeParse('palette:popular:red').success).toBe(false);
    expect(accountTypeColorInputSchema.safeParse(null).success).toBe(false);
    expect(accountTypeColorSchema.parse(null)).toBeNull();
    expect(accountTypeColorSchema.parse('#A94DC1')).toBe('#A94DC1');
    expect(accountTypeColorSchema.safeParse('theme').success).toBe(false);
  });

  test('input schemas use strict color references and typeInputSchema keeps color optional', () => {
    expect(portfolioSettingsInputSchema.safeParse({ name: 'Семья' }).success).toBe(true);
    expect(portfolioSettingsInputSchema.safeParse({ name: 'Семья', color: 'palette:popular:red' }).success).toBe(
      true,
    );
    expect(portfolioSettingsInputSchema.safeParse({ name: 'Семья', color: null }).success).toBe(false);
    expect(portfolioSettingsInputSchema.safeParse({ name: 'Семья', color: '#ABC' }).success).toBe(false);
    expect(typeInputSchema.safeParse({ since: '2026-01-01', free: true, savings: true, net: true }).success).toBe(
      true,
    );
    expect(
      typeInputSchema.safeParse({
        since: '2026-01-01',
        free: true,
        savings: true,
        net: true,
        color: '#A94DC1',
      }).success,
    ).toBe(true);
    expect(
      typeInputSchema.safeParse({
        since: '2026-01-01',
        free: true,
        savings: true,
        net: true,
        color: null,
      }).success,
    ).toBe(false);
  });

  test('archive schemas accept strict references, old null and preserve hex case', () => {
    const type = (color: string | null) =>
      dataArchiveAccountTypeSchema.safeParse({
        id,
        base: 'CASH',
        name: null,
        icon: null,
        color,
        rules: [],
      });
    expect(type(null).success).toBe(true);
    expect(type('#A94DC1').success).toBe(true);
    expect(type('theme').success).toBe(false);
    expect(type('palette:popular:red').success).toBe(false);
    const category = (color: string | null) =>
      dataArchiveCategorySchema.safeParse({
        id,
        name: 'Дом',
        normalized: 'дом',
        archived: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        icon: null,
        color,
      });
    expect(category(null).success).toBe(true);
    expect(category('palette:popular:red').success).toBe(true);
    expect(category('theme').success).toBe(true);
    expect(category('#ABC').success).toBe(false);
    expect(category('palette:future:red').success).toBe(false);
    expect(category('#A94DC1').data?.color).toBe('#A94DC1');
  });
});
