export const SETTINGS_ACCOUNT_CHILDREN = [
  'account',
  'security',
  'devices',
  'notifications',
  'telegram',
  'data',
] as const;

export const SETTINGS_STANDALONE_SECTIONS = ['appearance', 'help', 'about'] as const;

export const SETTINGS_SECTION_IDS = [
  ...SETTINGS_ACCOUNT_CHILDREN,
  ...SETTINGS_STANDALONE_SECTIONS,
] as const;

export type SettingsAccountSectionId = (typeof SETTINGS_ACCOUNT_CHILDREN)[number];
export type SettingsStandaloneSectionId = (typeof SETTINGS_STANDALONE_SECTIONS)[number];
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export const SETTINGS_GROUP_IDS = ['account', 'appearance', 'help', 'about'] as const;
export type SettingsGroupId = (typeof SETTINGS_GROUP_IDS)[number];

export type SettingsSectionMeta = {
  readonly id: SettingsSectionId;
  readonly segment: SettingsSectionId;
  readonly group: SettingsGroupId;
  readonly labelKey: string;
  readonly offlineAvailable: boolean;
};

export const SETTINGS_SECTION_META: Readonly<Record<SettingsSectionId, SettingsSectionMeta>> = {
  account: {
    id: 'account',
    segment: 'account',
    group: 'account',
    labelKey: 'account',
    offlineAvailable: false,
  },
  security: {
    id: 'security',
    segment: 'security',
    group: 'account',
    labelKey: 'security',
    offlineAvailable: false,
  },
  devices: {
    id: 'devices',
    segment: 'devices',
    group: 'account',
    labelKey: 'devices',
    offlineAvailable: false,
  },
  notifications: {
    id: 'notifications',
    segment: 'notifications',
    group: 'account',
    labelKey: 'notifications',
    offlineAvailable: false,
  },
  telegram: {
    id: 'telegram',
    segment: 'telegram',
    group: 'account',
    labelKey: 'telegram',
    offlineAvailable: false,
  },
  data: {
    id: 'data',
    segment: 'data',
    group: 'account',
    labelKey: 'dataArchive',
    offlineAvailable: true,
  },
  appearance: {
    id: 'appearance',
    segment: 'appearance',
    group: 'appearance',
    labelKey: 'settingsSectionAppearance',
    offlineAvailable: false,
  },
  help: {
    id: 'help',
    segment: 'help',
    group: 'help',
    labelKey: 'settingsSectionHelp',
    offlineAvailable: false,
  },
  about: {
    id: 'about',
    segment: 'about',
    group: 'about',
    labelKey: 'settingsSectionAbout',
    offlineAvailable: false,
  },
};

export const SETTINGS_SECTION_ALIASES = {
  app: 'about',
  danger: 'account',
} as const;

export type SettingsSectionAlias = keyof typeof SETTINGS_SECTION_ALIASES;

export type SettingsGroupMeta = {
  readonly id: SettingsGroupId;
  readonly kind: 'group' | 'page';
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly children?: readonly SettingsSectionId[];
  readonly section?: SettingsStandaloneSectionId;
};

export const SETTINGS_GROUPS: readonly SettingsGroupMeta[] = [
  {
    id: 'account',
    kind: 'group',
    labelKey: 'settingsGroupAccount',
    descriptionKey: 'settingsGroupAccountDescription',
    children: SETTINGS_ACCOUNT_CHILDREN,
  },
  {
    id: 'appearance',
    kind: 'page',
    labelKey: 'settingsSectionAppearance',
    descriptionKey: 'settingsAppearanceDescription',
    section: 'appearance',
  },
  {
    id: 'help',
    kind: 'page',
    labelKey: 'settingsSectionHelp',
    descriptionKey: 'settingsHelpDescription',
    section: 'help',
  },
  {
    id: 'about',
    kind: 'page',
    labelKey: 'settingsSectionAbout',
    descriptionKey: 'settingsAboutDescription',
    section: 'about',
  },
];

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(value);
}

export function isSettingsSectionAlias(value: string): value is SettingsSectionAlias {
  return Object.hasOwn(SETTINGS_SECTION_ALIASES, value);
}

export function resolveSettingsSectionAlias(section: SettingsSectionId | SettingsSectionAlias): SettingsSectionId {
  return isSettingsSectionAlias(section) ? SETTINGS_SECTION_ALIASES[section] : section;
}

export function settingsSectionHref(section: SettingsSectionId): string {
  return `/settings/${SETTINGS_SECTION_META[section].segment}`;
}

export function settingsSectionAvailable(section: SettingsSectionId, offline: boolean): boolean {
  return !offline || SETTINGS_SECTION_META[section].offlineAvailable;
}

export function settingsSectionGroup(section: SettingsSectionId): SettingsGroupId {
  return SETTINGS_SECTION_META[section].group;
}

export function settingsGroupForSection(section: SettingsSectionId): SettingsGroupMeta {
  const group = settingsSectionGroup(section);
  return SETTINGS_GROUPS.find((item) => item.id === group)!;
}

export function settingsRootGroups(offline: boolean): readonly SettingsGroupMeta[] {
  if (!offline) return SETTINGS_GROUPS;
  const account = SETTINGS_GROUPS.find((group) => group.id === 'account')!;
  return [
    {
      ...account,
      children: account.children!.filter((section) => settingsSectionAvailable(section, true)),
    },
  ];
}

export function settingsSectionKeys(offline: boolean): readonly SettingsSectionId[] {
  return settingsRootGroups(offline).flatMap((group) =>
    group.kind === 'group' ? (group.children ?? []) : group.section ? [group.section] : [],
  );
}

export function settingsRootFocusKeys(offline: boolean): readonly string[] {
  return settingsSectionKeys(offline);
}
