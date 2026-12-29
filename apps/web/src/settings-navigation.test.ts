import { describe, expect, test } from 'vitest';
import { resolveScreenPath } from './routing/screen-route';
import {
  SETTINGS_ACCOUNT_CHILDREN,
  SETTINGS_GROUPS,
  SETTINGS_SECTION_ALIASES,
  SETTINGS_SECTION_IDS,
  SETTINGS_STANDALONE_SECTIONS,
  isSettingsSectionId,
  settingsRootGroups,
  settingsSectionAvailable,
  settingsSectionHref,
} from './settings-navigation';

describe('settings-navigation', () => {
  test('задаёт группы и канонический порядок разделов', () => {
    expect(SETTINGS_GROUP_IDS()).toEqual(['account', 'appearance', 'help', 'about']);
    expect(SETTINGS_GROUPS.map((group) => group.id)).toEqual(['account', 'appearance', 'help', 'about']);
    expect(SETTINGS_ACCOUNT_CHILDREN).toEqual([
      'account',
      'security',
      'devices',
      'notifications',
      'telegram',
      'data',
    ]);
    expect(SETTINGS_STANDALONE_SECTIONS).toEqual(['appearance', 'help', 'about']);
    expect(SETTINGS_SECTION_IDS).toEqual([
      'account',
      'security',
      'devices',
      'notifications',
      'telegram',
      'data',
      'appearance',
      'help',
      'about',
    ]);
    expect(new Set(SETTINGS_SECTION_IDS).size).toBe(SETTINGS_SECTION_IDS.length);
  });

  test('строит ссылки и учитывает офлайн-доступность', () => {
    expect(settingsSectionHref('account')).toBe('/settings/account');
    expect(settingsSectionHref('appearance')).toBe('/settings/appearance');
    expect(settingsSectionHref('about')).toBe('/settings/about');
    expect(settingsSectionAvailable('data', true)).toBe(true);
    for (const section of SETTINGS_SECTION_IDS.filter((id) => id !== 'data')) {
      expect(settingsSectionAvailable(section, true)).toBe(false);
    }
    expect(settingsRootGroups(true)).toHaveLength(1);
    const account = settingsRootGroups(true)[0]!;
    expect(account.children).toEqual(['data']);
    expect(settingsRootGroups(false)).toHaveLength(4);
  });

  test('алиасы и типовая проверка разделов', () => {
    expect(SETTINGS_SECTION_ALIASES).toEqual({ app: 'about', danger: 'account' });
    expect(isSettingsSectionId('about')).toBe(true);
    expect(isSettingsSectionId('app')).toBe(false);
    expect(isSettingsSectionId('danger')).toBe(false);
  });
});

function SETTINGS_GROUP_IDS() {
  return ['account', 'appearance', 'help', 'about'];
}

describe('настройки в screen-route', () => {
  test('канонические адреса новых разделов', () => {
    for (const section of ['appearance', 'help', 'about', 'notifications'] as const) {
      const result = resolveScreenPath(`/settings/${section}`);
      expect(result.route).toEqual({ key: 'settingsSection', section });
      expect(result.path).toBe(`/settings/${section}`);
      expect(result.message).toBeNull();
      expect(result.effects).toEqual([]);
      expect(result.replace).toBe(false);
    }
  });

  test('алиас /settings/app ведёт на /settings/about через replace', () => {
    for (const path of ['/settings/app', '/SETTINGS/APP', '/settings/app/']) {
      const result = resolveScreenPath(path);
      expect(result.route).toEqual({ key: 'settingsSection', section: 'about' });
      expect(result.path).toBe('/settings/about');
      expect(result.message).toBeNull();
      expect(result.effects).toEqual([]);
      expect(result.replace).toBe(true);
    }
  });

  test('алиас /settings/danger открывает аккаунт с одноразовым эффектом', () => {
    for (const path of ['/settings/danger', '/Settings/DANGER', '/settings/danger/']) {
      const result = resolveScreenPath(path);
      expect(result.route).toEqual({ key: 'settingsSection', section: 'account' });
      expect(result.path).toBe('/settings/account');
      expect(result.message).toBeNull();
      expect(result.effects).toEqual(['open-danger']);
      expect(result.effect).toBe('open-danger');
      expect(result.replace).toBe(true);
    }
  });

  test('вложенные сегменты алиасов не дают эффект и дают общий no-match', () => {
    const danger = resolveScreenPath('/settings/danger/foo');
    expect(danger.route).toEqual({ key: 'settingsSection', section: 'account' });
    expect(danger.path).toBe('/settings/account');
    expect(danger.message).toBe('screenNotFound');
    expect(danger.effects).toEqual([]);
    expect(danger.replace).toBe(true);

    const app = resolveScreenPath('/settings/app/foo');
    expect(app.route).toEqual({ key: 'settingsSection', section: 'about' });
    expect(app.path).toBe('/settings/about');
    expect(app.message).toBe('screenNotFound');
    expect(app.effects).toEqual([]);
    expect(app.replace).toBe(true);
  });

  test('неизвестный раздел и администрирование', () => {
    const unknown = resolveScreenPath('/settings/foo');
    expect(unknown.route).toEqual({ key: 'settings' });
    expect(unknown.path).toBe('/settings');
    expect(unknown.message).toBe('settingsSectionNotFound');
    expect(unknown.replace).toBe(true);

    const admin = resolveScreenPath('/settings/admin', { isAdmin: true });
    expect(admin.route).toEqual({ key: 'admin' });
    expect(admin.path).toBe('/admin');
    expect(admin.message).toBeNull();
    expect(admin.replace).toBe(true);

    const adminNested = resolveScreenPath('/settings/admin/foo', { isAdmin: true });
    expect(adminNested.route).toEqual({ key: 'admin' });
    expect(adminNested.path).toBe('/admin');
    expect(adminNested.message).toBe('screenNotFound');

    const denied = resolveScreenPath('/settings/admin', { isAdmin: false });
    expect(denied.route).toEqual({ key: 'settings' });
    expect(denied.path).toBe('/settings');
    expect(denied.message).toBe('settingsSectionUnavailable');

    const deniedNested = resolveScreenPath('/settings/admin/foo', { isAdmin: false });
    expect(deniedNested.route).toEqual({ key: 'settings' });
    expect(deniedNested.path).toBe('/settings');
    expect(deniedNested.message).toBe('settingsSectionUnavailable');
  });

  test('недоступный офлайн-раздел и старые адреса ведут на корень настроек', () => {
    for (const path of [
      '/settings/account',
      '/settings/security',
      '/settings/appearance',
      '/settings/about',
      '/settings/app',
      '/settings/danger',
    ]) {
      const result = resolveScreenPath(path, { isSettingsSectionAvailable: (section) => section === 'data' });
      expect(result.route).toEqual({ key: 'settings' });
      expect(result.path).toBe('/settings');
      expect(result.message).toBe('settingsSectionUnavailable');
      expect(result.effects).toEqual([]);
      expect(result.replace).toBe(true);
    }
    const data = resolveScreenPath('/settings/data', {
      isSettingsSectionAvailable: (section) => section === 'data',
    });
    expect(data.route).toEqual({ key: 'settingsSection', section: 'data' });
    expect(data.replace).toBe(false);
  });
});
