import {
  settingsSectionAvailable,
  type SettingsSectionId,
} from './settings-navigation';

export type AppSettingsSection = SettingsSectionId;

export function settingsSectionAvailableFor(section: AppSettingsSection, offline: boolean): boolean {
  return settingsSectionAvailable(section, offline);
}

export { settingsSectionAvailable };
