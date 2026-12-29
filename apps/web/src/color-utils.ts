export type Rgb = { r: number; g: number; b: number };
export type Hsl = { h: number; s: number; l: number };
export type RgbWithAlpha = Rgb & { a: number };

const hexColorPattern = /^#[0-9a-fA-F]{6}$/;
const hexInputPattern = /^#?([0-9a-fA-F]{6})$/;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function clampByte(value: number) {
  return Math.round(clamp(value, 0, 255));
}

export function isHexColor(value: string | null | undefined): value is string {
  return typeof value === 'string' && hexColorPattern.test(value);
}

export function normalizeHex(value: string): string | null {
  return isHexColor(value) ? value.toLowerCase() : null;
}

export function normalizeHexInput(value: string): string | null {
  const match = hexInputPattern.exec(value.trim());
  return match ? '#' + match[1]!.toLowerCase() : null;
}

export function hexToRgb(hex: string): Rgb {
  const normalized = normalizeHex(hex) ?? '#000000';
  return {
    r: parseInt(normalized.slice(1, 3), 16),
    g: parseInt(normalized.slice(3, 5), 16),
    b: parseInt(normalized.slice(5, 7), 16),
  };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const part = (value: number) => clampByte(value).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const red = clamp(r, 0, 255) / 255;
  const green = clamp(g, 0, 255) / 255;
  const blue = clamp(b, 0, 255) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const lightness = (max + min) / 2;
  let hue = 0;
  let saturation = 0;
  if (delta !== 0) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === red) hue = ((green - blue) / delta) % 6;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: clamp(saturation, 0, 1) * 100, l: lightness * 100 };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hue = ((h % 360) + 360) % 360;
  const saturation = clamp(s, 0, 100) / 100;
  const lightness = clamp(l, 0, 100) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  let red: number;
  let green: number;
  let blue: number;
  if (hue < 60) [red, green, blue] = [chroma, second, 0];
  else if (hue < 120) [red, green, blue] = [second, chroma, 0];
  else if (hue < 180) [red, green, blue] = [0, chroma, second];
  else if (hue < 240) [red, green, blue] = [0, second, chroma];
  else if (hue < 300) [red, green, blue] = [second, 0, chroma];
  else [red, green, blue] = [chroma, 0, second];
  const match = lightness - chroma / 2;
  return {
    r: Math.round((red + match) * 255),
    g: Math.round((green + match) * 255),
    b: Math.round((blue + match) * 255),
  };
}

export function hslToHex(hsl: Hsl): string {
  return rgbToHex(hslToRgb(hsl));
}

export function roundedHue(hue: number): number {
  const rounded = Math.round(hue);
  return ((rounded % 360) + 360) % 360;
}

export function displayHsl({ h, s, l }: Hsl): Hsl {
  return { h: roundedHue(h), s: Math.round(s), l: Math.round(l) };
}

export function parseCssColorWithAlpha(value: string): RgbWithAlpha | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  if (hexColorPattern.test(trimmed)) {
    return { ...hexToRgb(trimmed), a: 1 };
  }
  const shortHex = /^#([0-9a-f]{3})$/.exec(trimmed);
  if (shortHex) {
    const [r, g, b] = shortHex[1]!.split('');
    return { ...hexToRgb(`#${r}${r}${g}${g}${b}${b}`), a: 1 };
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(trimmed);
  if (rgb) {
    const channels = rgb[1]!.split(/[,\s/]+/).filter(Boolean);
    if (channels.length >= 3) {
      const channel = (token: string) =>
        token.endsWith('%') ? (parseFloat(token) / 100) * 255 : parseFloat(token);
      const [r, g, b] = channels.map(channel);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        const alphaToken = channels[3];
        const alpha =
          alphaToken === undefined
            ? 1
            : alphaToken.endsWith('%')
              ? parseFloat(alphaToken) / 100
              : parseFloat(alphaToken);
        return { r: r!, g: g!, b: b!, a: Number.isFinite(alpha) ? alpha : 1 };
      }
    }
  }
  const srgb = /^color\(srgb\s+([^)]+)\)$/.exec(trimmed);
  if (srgb) {
    const channels = srgb[1]!.split(/[,\s/]+/).filter(Boolean);
    if (channels.length >= 3) {
      const values = channels.slice(0, 3).map((token) => parseFloat(token) * 255);
      if (values.every(Number.isFinite)) {
        return { r: values[0]!, g: values[1]!, b: values[2]!, a: 1 };
      }
    }
  }
  return null;
}

export function parseCssColor(value: string): Rgb | null {
  const parsed = parseCssColorWithAlpha(value);
  return parsed ? { r: parsed.r, g: parsed.g, b: parsed.b } : null;
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  const linear = (channel: number) => {
    const normalized = clamp(channel, 0, 255) / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(left: Rgb, right: Rgb): number {
  const first = relativeLuminance(left);
  const second = relativeLuminance(right);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export const LOW_CONTRAST_THRESHOLD = 3;

export function isLowContrastRatio(ratio: number): boolean {
  return ratio < LOW_CONTRAST_THRESHOLD;
}

export function isLowContrast(foreground: Rgb, background: Rgb): boolean {
  return isLowContrastRatio(contrastRatio(foreground, background));
}
