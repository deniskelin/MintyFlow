import { paletteIdSchema, type PaletteId } from '@mintyflow/contracts';

export type AppIconTheme = 'light' | 'dark';
export type AppIconKind = 'square' | 'rounded' | 'maskable';

export type AppIconColors = {
  background: string;
  foreground: string;
  accent: string;
};

export type AppIconReference = Record<AppIconTheme, AppIconColors>;

export const APP_ICON_SIZES = [16, 32, 48, 64, 96, 128, 144, 152, 180, 192, 256, 384, 512] as const;
export type AppIconSize = (typeof APP_ICON_SIZES)[number];

/** Эталонные цвета иконки приложения для каждой палитры и темы. */
export const APP_ICON_REFERENCE: Record<PaletteId, AppIconReference> = {
  standard: {
    light: { background: '#059669', foreground: '#ffffff', accent: '#90fadb' },
    dark: { background: '#56dfb4', foreground: '#0e1b1b', accent: '#167a60' },
  },
  ocean: {
    light: { background: '#165cab', foreground: '#ffffff', accent: '#97c2f2' },
    dark: { background: '#82bdff', foreground: '#0b1726', accent: '#1c4d82' },
  },
  iris: {
    light: { background: '#6542b0', foreground: '#ffffff', accent: '#bbaadf' },
    dark: { background: '#bfa6ff', foreground: '#191529', accent: '#5228bd' },
  },
  terracotta: {
    light: { background: '#974523', foreground: '#ffffff', accent: '#e9b5a0' },
    dark: { background: '#ffad82', foreground: '#211815', accent: '#bd5b28' },
  },
  lagoon: {
    light: { background: '#006879', foreground: '#ffffff', accent: '#8aefff' },
    dark: { background: '#60dae7', foreground: '#091e24', accent: '#296d75' },
  },
  berry: {
    light: { background: '#942664', foreground: '#ffffff', accent: '#e7a2c9' },
    dark: { background: '#f999cf', foreground: '#231420', accent: '#b5307b' },
  },
  graphite: {
    light: { background: '#414b58', foreground: '#ffffff', accent: '#bcc3cd' },
    dark: { background: '#c3cfdd', foreground: '#131619', accent: '#5e7187' },
  },
};

export type AppIconAppearance = {
  palette: PaletteId;
  theme: AppIconTheme;
};

const paletteSchema = paletteIdSchema.catch('standard');

export function appIconPalette(value: unknown): PaletteId {
  return paletteSchema.parse(value);
}

export function isAppIconSize(value: number): value is AppIconSize {
  return (APP_ICON_SIZES as readonly number[]).includes(value);
}

export function appIconPath(
  palette: PaletteId,
  theme: AppIconTheme,
  kind: AppIconKind = 'rounded',
  size: AppIconSize = 64,
): string {
  if (kind === 'maskable') return `/icons/${palette}/${theme}/icon-maskable.png`;
  const prefix = kind === 'rounded' ? 'icon-rounded-' : 'icon-';
  return `/icons/${palette}/${theme}/${prefix}${size}.png`;
}

export function readAppIconAppearance(): AppIconAppearance {
  if (typeof document === 'undefined') return { palette: 'standard', theme: 'light' };
  const { palette, theme } = document.documentElement.dataset;
  return {
    palette: appIconPalette(palette),
    theme: theme === 'dark' ? 'dark' : 'light',
  };
}

export function applyAppIconLinks(doc: Document | undefined, palette: PaletteId, theme: AppIconTheme): void {
  if (!doc) return;
  for (const link of Array.from(doc.querySelectorAll<HTMLLinkElement>('link[data-app-icon]'))) {
    const [kind, rawSize] = (link.dataset.appIcon ?? '').split('-');
    const size = Number(rawSize);
    if ((kind !== 'rounded' && kind !== 'square') || !isAppIconSize(size)) continue;
    const href = appIconPath(palette, theme, kind, size);
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }
}
