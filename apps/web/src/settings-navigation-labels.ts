import { ru } from './ru';
import { settingsRu } from './settings-ru';
import type { SettingsGroupId, SettingsSectionId } from './settings-navigation';

export function settingsSectionLabel(section: SettingsSectionId): string {
  switch (section) {
    case 'account':
      return settingsRu.account;
    case 'security':
      return ru.security;
    case 'devices':
      return settingsRu.devices;
    case 'notifications':
      return settingsRu.notifications.title;
    case 'telegram':
      return settingsRu.telegram;
    case 'data':
      return settingsRu.dataArchive.title;
    case 'appearance':
      return settingsRu.settingsSectionAppearance;
    case 'help':
      return settingsRu.settingsSectionHelp;
    case 'about':
      return settingsRu.settingsSectionAbout;
  }
}

export function settingsGroupLabel(group: SettingsGroupId): string {
  switch (group) {
    case 'account':
      return settingsRu.settingsGroupAccount;
    case 'appearance':
      return settingsRu.settingsSectionAppearance;
    case 'help':
      return settingsRu.settingsSectionHelp;
    case 'about':
      return settingsRu.settingsSectionAbout;
  }
}

export function settingsGroupDescription(group: SettingsGroupId): string {
  switch (group) {
    case 'account':
      return settingsRu.settingsGroupAccountDescription;
    case 'appearance':
      return settingsRu.settingsAppearanceDescription;
    case 'help':
      return settingsRu.settingsHelpDescription;
    case 'about':
      return settingsRu.settingsAboutDescription;
  }
}
