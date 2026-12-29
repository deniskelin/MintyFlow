export const ICON_COLOR_REFERENCES_FLAG = 'ICON_COLOR_REFERENCES_ENABLED';
export const LEGACY_ICON_COLOR = '#059669';
export const THEME_ICON_COLOR = 'theme';

export function parseIconColorReferencesEnabled(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export function iconColorReferencesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseIconColorReferencesEnabled(env[ICON_COLOR_REFERENCES_FLAG]);
}

export function defaultIconColor(env: NodeJS.ProcessEnv = process.env): string {
  return iconColorReferencesEnabled(env) ? THEME_ICON_COLOR : LEGACY_ICON_COLOR;
}
