import type { AppSettingsSection } from './routing/screen-route';

export function settingsSectionAvailable(section: AppSettingsSection, offline: boolean, isAdmin: boolean): boolean {
  if (offline) return section === 'data';
  return section !== 'admin' || isAdmin;
}
