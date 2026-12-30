import { useLayoutEffect } from 'react';
import { paletteIdSchema, type PaletteId, type Preferences } from '@mintyflow/contracts';
import { applyAppIconLinks, appIconPalette } from './app-icons';
import { ensureIconColorStyles } from './icon-colors';

type Colors = { background: string; surface: string; text: string; action: string };
type Theme = Record<'light' | 'dark', Colors>;
export const themes: Record<PaletteId, Theme> = {
  ruby: {
    light: { background: '#fcf3f3', surface: '#ffffff', text: '#3b181c', action: '#a31d2b' },
    dark: { background: '#201214', surface: '#301c1f', text: '#ffe9ea', action: '#f9a2a6' },
  },
  terracotta: {
    light: { background: '#fbf6f1', surface: '#ffffff', text: '#39251e', action: '#974523' },
    dark: { background: '#211815', surface: '#33241f', text: '#ffefe3', action: '#ffad82' },
  },
  amber: {
    light: { background: '#fbf7ed', surface: '#ffffff', text: '#3a2b12', action: '#9a5f05' },
    dark: { background: '#1c1710', surface: '#2c2317', text: '#fcefda', action: '#f3c574' },
  },
  olive: {
    light: { background: '#f6f7ee', surface: '#ffffff', text: '#262b14', action: '#556b2f' },
    dark: { background: '#161a10', surface: '#23291a', text: '#eef3dd', action: '#c3d686' },
  },
  pine: {
    light: { background: '#f1f7f3', surface: '#ffffff', text: '#132a1d', action: '#2f6a3f' },
    dark: { background: '#0f1a14', surface: '#18291f', text: '#e3f2e8', action: '#8fd6a6' },
  },
  mint: {
    light: { background: '#f6f8f8', surface: '#ffffff', text: '#172b2a', action: '#058560' },
    dark: { background: '#0e1b1b', surface: '#162726', text: '#e4f2ee', action: '#56dfb4' },
  },
  lagoon: {
    light: { background: '#f0f9fa', surface: '#ffffff', text: '#10343d', action: '#006879' },
    dark: { background: '#091e24', surface: '#103039', text: '#def8fa', action: '#60dae7' },
  },
  ocean: {
    light: { background: '#f2f7fc', surface: '#ffffff', text: '#152c43', action: '#165cab' },
    dark: { background: '#0b1726', surface: '#14273a', text: '#e5f1ff', action: '#82bdff' },
  },
  indigo: {
    light: { background: '#f4f5fd', surface: '#ffffff', text: '#181c3a', action: '#3b44a6' },
    dark: { background: '#101226', surface: '#1c2040', text: '#e9ecff', action: '#a9b4f5' },
  },
  iris: {
    light: { background: '#f7f5fc', surface: '#ffffff', text: '#282140', action: '#6542b0' },
    dark: { background: '#191529', surface: '#26213b', text: '#f1ebff', action: '#bfa6ff' },
  },
  plum: {
    light: { background: '#faf4fb', surface: '#ffffff', text: '#2e1830', action: '#7c2d74' },
    dark: { background: '#1d1320', surface: '#2d1d31', text: '#f6e8fb', action: '#dfa8e8' },
  },
  berry: {
    light: { background: '#fbf4f8', surface: '#ffffff', text: '#381e30', action: '#942664' },
    dark: { background: '#231420', surface: '#362035', text: '#ffeaf6', action: '#f999cf' },
  },
  rose: {
    light: { background: '#fbf4f4', surface: '#ffffff', text: '#342026', action: '#96556a' },
    dark: { background: '#1e1417', surface: '#2e2024', text: '#f8e9ec', action: '#e6b8c2' },
  },
  sand: {
    light: { background: '#f8f6f1', surface: '#ffffff', text: '#2b261e', action: '#756446' },
    dark: { background: '#1b1814', surface: '#2a251f', text: '#f0e9de', action: '#d6c3a5' },
  },
  graphite: {
    light: { background: '#f5f6f7', surface: '#ffffff', text: '#20242a', action: '#414b58' },
    dark: { background: '#131619', surface: '#21252b', text: '#f1f3f6', action: '#c3cfdd' },
  },
};

function apply() {
  const root = document.documentElement;
  const { mode, palette } = root.dataset;
  const scheme =
    mode === 'light' || mode === 'dark'
      ? mode
      : matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  root.dataset.theme = scheme;
  const id = palette as PaletteId | undefined;
  const colors = id && id !== 'mint' ? themes[id][scheme] : undefined;
  for (const role of ['background', 'surface', 'text', 'action'] as const) {
    if (colors) root.style.setProperty('--' + role, colors[role]);
    else root.style.removeProperty('--' + role);
  }
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', colors?.background ?? (scheme === 'dark' ? '#0e1b1b' : '#075947'));
  applyAppIconLinks(document, appIconPalette(id), scheme);
}

const appearanceKey = 'minty-appearance';
export type StoredAppearance = {
  mode: NonNullable<Preferences['theme']>;
  palette: PaletteId;
};
export const defaultAppearance: StoredAppearance = { mode: 'system', palette: 'mint' };

export function parseAppearance(value: string | null): StoredAppearance | undefined {
  const [mode, palette] = (value ?? '').split('/');
  if (mode !== 'dark' && mode !== 'light' && mode !== 'system') return undefined;
  return { mode, palette: paletteIdSchema.catch('mint').parse(palette) };
}

function readAppearance(storage: Pick<Storage, 'getItem'>): StoredAppearance | undefined {
  try {
    return parseAppearance(storage.getItem(appearanceKey));
  } catch {
    return undefined;
  }
}

export function readStoredAppearance(): StoredAppearance | undefined {
  try {
    return readAppearance(localStorage) ?? readAppearance(sessionStorage);
  } catch {
    return undefined;
  }
}

export function startTheme() {
  ensureIconColorStyles();
  // До ответа сессии доступны только цвета последней темы, без данных аккаунта.
  const saved = readStoredAppearance();
  if (saved) {
    document.documentElement.dataset.mode = saved.mode;
    document.documentElement.dataset.palette = saved.palette;
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  apply();
}

export function useAppearance(
  mode: Preferences['theme'],
  palette: Preferences['paletteId'] = 'mint',
  density: Preferences['density'] = 'normal',
) {
  useLayoutEffect(() => {
    const root = document.documentElement.dataset;
    root.mode = mode ?? 'system';
    root.palette = palette;
    root.density = density;
    try {
      localStorage.setItem(appearanceKey, root.mode + '/' + palette);
      sessionStorage.removeItem(appearanceKey);
    } catch {
      /* Storage disabled. */
    }
    apply();
    return () => {
      delete root.density;
      const saved = readAppearance(localStorage);
      if (saved) {
        root.mode = saved.mode;
        root.palette = saved.palette;
      } else {
        delete root.mode;
        delete root.palette;
      }
      apply();
    };
  }, [mode, palette, density]);
}
