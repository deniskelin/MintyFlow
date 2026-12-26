import { useLayoutEffect } from 'react';
import { paletteIdSchema, type PaletteId, type Preferences } from '@mintyflow/contracts';

type Colors = { background: string; surface: string; text: string; action: string };
type Theme = Record<'light' | 'dark', Colors>;
export const themes: Record<PaletteId, Theme> = {
  standard: {
    light: { background: '#f6f8f8', surface: '#ffffff', text: '#172b2a', action: '#058560' },
    dark: { background: '#0e1b1b', surface: '#162726', text: '#e4f2ee', action: '#56dfb4' },
  },
  ocean: {
    light: { background: '#f2f7fc', surface: '#ffffff', text: '#152c43', action: '#165cab' },
    dark: { background: '#0b1726', surface: '#14273a', text: '#e5f1ff', action: '#82bdff' },
  },
  iris: {
    light: { background: '#f7f5fc', surface: '#ffffff', text: '#282140', action: '#6542b0' },
    dark: { background: '#191529', surface: '#26213b', text: '#f1ebff', action: '#bfa6ff' },
  },
  terracotta: {
    light: { background: '#fbf6f1', surface: '#ffffff', text: '#39251e', action: '#974523' },
    dark: { background: '#211815', surface: '#33241f', text: '#ffefe3', action: '#ffad82' },
  },
  lagoon: {
    light: { background: '#f0f9fa', surface: '#ffffff', text: '#10343d', action: '#006879' },
    dark: { background: '#091e24', surface: '#103039', text: '#def8fa', action: '#60dae7' },
  },
  berry: {
    light: { background: '#fbf4f8', surface: '#ffffff', text: '#381e30', action: '#942664' },
    dark: { background: '#231420', surface: '#362035', text: '#ffeaf6', action: '#f999cf' },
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
  const colors = id && id !== 'standard' ? themes[id][scheme] : undefined;
  for (const role of ['background', 'surface', 'text', 'action'] as const) {
    if (colors) root.style.setProperty('--' + role, colors[role]);
    else root.style.removeProperty('--' + role);
  }
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', colors?.background ?? (scheme === 'dark' ? '#0e1b1b' : '#075947'));
}

const previewKey = 'minty-appearance';
export function startTheme() {
  // При перезагрузке вкладки до ответа сессии доступны только цвета, без данных аккаунта.
  try {
    const [mode, palette] = (sessionStorage.getItem(previewKey) ?? '').split('/');
    if (mode === 'dark' || mode === 'light' || mode === 'system') {
      document.documentElement.dataset.mode = mode;
      document.documentElement.dataset.palette = paletteIdSchema.catch('standard').parse(palette);
    }
  } catch {
    /* Storage disabled. */
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  apply();
}

export function useAppearance(
  mode: Preferences['theme'],
  palette: Preferences['paletteId'] = 'standard',
  density: Preferences['density'] = 'normal',
) {
  useLayoutEffect(() => {
    const root = document.documentElement.dataset;
    root.mode = mode ?? 'system';
    root.palette = palette;
    root.density = density;
    try {
      sessionStorage.setItem(previewKey, root.mode + '/' + palette);
    } catch {
      /* Storage disabled. */
    }
    apply();
    return () => {
      try {
        sessionStorage.removeItem(previewKey);
      } catch {
        /* Storage disabled. */
      }
      delete root.mode;
      delete root.palette;
      delete root.density;
      apply();
    };
  }, [mode, palette, density]);
}
