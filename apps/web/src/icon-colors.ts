import {
  iconColorVariableName,
  iconPaletteColor,
  iconPalettes,
  type IconPaletteDefinition,
} from '@mintyflow/contracts';
import {
  contrastRatio,
  hexToRgb,
  isHexColor,
  isLowContrast,
  parseCssColor,
  parseCssColorWithAlpha,
  rgbToHex,
  type Rgb,
} from './color-utils';

export const DEFAULT_ICON_COLOR = '#059669';
export const DEFAULT_THEME_ACCENT = '#057c59';
export const ICON_COLOR_STYLE_ID = 'mintyflow-icon-colors';

const paletteReferencePattern = /^palette:([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export type PaletteColorReference = { paletteId: string; colorId: string };

export type ColorReferenceInfo =
  | { type: 'theme'; reference: 'theme' }
  | {
      type: 'palette';
      paletteId: string;
      colorId: string;
      known: boolean;
      reference: string;
    }
  | { type: 'custom'; hex: string; reference: string }
  | { type: 'unknown'; reference: string | null };

export function parsePaletteColorReference(reference: string): PaletteColorReference | null {
  const match = paletteReferencePattern.exec(reference);
  return match ? { paletteId: match[1]!, colorId: match[2]! } : null;
}

export function classifyColorReference(reference: string | null | undefined): ColorReferenceInfo {
  if (reference === 'theme') return { type: 'theme', reference: 'theme' };
  if (isHexColor(reference)) {
    const hex = reference.toLowerCase();
    return { type: 'custom', hex, reference: hex };
  }
  if (typeof reference === 'string') {
    const palette = parsePaletteColorReference(reference);
    if (palette) {
      return {
        type: 'palette',
        ...palette,
        known: Boolean(iconPaletteColor(palette.paletteId, palette.colorId)),
        reference,
      };
    }
  }
  return { type: 'unknown', reference: reference ?? null };
}

export function resolveIconColor(reference: string | null | undefined, nullFallback = DEFAULT_ICON_COLOR): string {
  if (reference === null || reference === undefined || reference === '') return nullFallback;
  if (reference === 'theme') return 'var(--accent)';
  if (isHexColor(reference)) return reference.toLowerCase();
  const palette = parsePaletteColorReference(reference);
  if (palette && iconPaletteColor(palette.paletteId, palette.colorId)) {
    return `var(${iconColorVariableName(palette.paletteId, palette.colorId)}, var(--accent))`;
  }
  return 'var(--accent)';
}

export function iconColorCss(palettes: readonly IconPaletteDefinition[] = iconPalettes): string {
  const light: string[] = [];
  const dark: string[] = [];
  for (const palette of palettes) {
    for (const color of palette.colors) {
      const variable = iconColorVariableName(palette.id, color.id);
      light.push(`${variable}:${color.light};`);
      dark.push(`${variable}:${color.dark};`);
    }
  }
  return `:root{${light.join('')}}:root[data-theme='dark']{${dark.join('')}}`;
}

export function ensureIconColorStyles(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
) {
  if (!doc) return null;
  let style = doc.getElementById(ICON_COLOR_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = ICON_COLOR_STYLE_ID;
    style.setAttribute('data-icon-colors', '');
    doc.head.append(style);
  }
  const css = iconColorCss();
  if (style.textContent !== css) style.textContent = css;
  return style;
}

export type ColorReader = (expression: string) => string | null | undefined;

export function readCssColor(expression: string): string | null {
  if (typeof document === 'undefined') return null;
  const container = document.body ?? document.documentElement;
  if (!container) return null;
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden;color:';
  probe.style.color = expression;
  container.append(probe);
  try {
    return getComputedStyle(probe).color;
  } finally {
    probe.remove();
  }
}

function readColorExpression(expression: string, readColor: ColorReader): Rgb | null {
  const value = readColor(expression);
  return typeof value === 'string' && value ? parseCssColor(value) : null;
}

export function actualIconRgb(
  reference: string | null | undefined,
  readColor: ColorReader = readCssColor,
  nullFallback = DEFAULT_ICON_COLOR,
): Rgb {
  if (reference === null || reference === undefined || reference === '') return hexToRgb(nullFallback);
  if (isHexColor(reference)) return hexToRgb(reference);
  const expression =
    reference === 'theme'
      ? 'var(--accent)'
      : (() => {
          const palette = parsePaletteColorReference(reference);
          return palette && iconPaletteColor(palette.paletteId, palette.colorId)
            ? `var(${iconColorVariableName(palette.paletteId, palette.colorId)}, var(--accent))`
            : 'var(--accent)';
        })();
  return readColorExpression(expression, readColor) ?? hexToRgb(DEFAULT_THEME_ACCENT);
}

export function actualIconHex(
  reference: string | null | undefined,
  readColor: ColorReader = readCssColor,
  nullFallback = DEFAULT_ICON_COLOR,
): string {
  return rgbToHex(actualIconRgb(reference, readColor, nullFallback));
}

export function iconContrastRatio(
  reference: string | null | undefined,
  background: Rgb,
  readColor: ColorReader = readCssColor,
): number {
  return contrastRatio(actualIconRgb(reference, readColor), background);
}

export function isLowIconContrast(
  reference: string | null | undefined,
  background: Rgb,
  readColor: ColorReader = readCssColor,
): boolean {
  return isLowContrast(actualIconRgb(reference, readColor), background);
}

export type StyleReader = (element: Element) => Pick<CSSStyleDeclaration, 'backgroundColor'>;

export function elementBackgroundRgb(
  element: Element | null,
  readStyle: StyleReader = (target) => getComputedStyle(target),
): Rgb | null {
  let current = element;
  while (current) {
    const parsed = parseCssColorWithAlpha(readStyle(current).backgroundColor);
    if (parsed && parsed.a > 0) return { r: parsed.r, g: parsed.g, b: parsed.b };
    current = current.parentElement;
  }
  const fallback = readCssColor('var(--background)');
  return fallback ? parseCssColor(fallback) : null;
}

if (typeof document !== 'undefined') ensureIconColorStyles();
