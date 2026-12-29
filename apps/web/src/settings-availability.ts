import type { AppSettingsSection } from './routing/screen-route';

export function settingsSectionAvailable(section: AppSettingsSection, offline: boolean): boolean {
  return !offline || section === 'data';
}
