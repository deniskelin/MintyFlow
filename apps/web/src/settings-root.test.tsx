import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import {
  SettingsRoot,
  isPlainSettingsSpaClick,
  resolveSettingsRootFocusTarget,
  settingsSectionHref,
  type SettingsRootClickEvent,
  type SettingsRootSection,
} from './settings-root';

const sections: SettingsRootSection[] = [
  { key: 'account', label: 'Мой аккаунт', href: '/settings/account' },
  { key: 'security', label: 'Безопасность', href: '/settings/security' },
  { key: 'devices', label: 'Устройства и действия', href: '/settings/devices' },
  { key: 'telegram', label: 'Telegram-уведомления', href: '/settings/telegram' },
  { key: 'app', label: 'Приложение и состояние системы', href: '/settings/app' },
  { key: 'danger', label: 'Опасная зона', href: '/settings/danger' },
];

function plainClick(overrides: Partial<SettingsRootClickEvent> = {}): SettingsRootClickEvent {
  return {
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  };
}

describe('SettingsRoot', () => {
  test('показывает заголовок и переданные разделы по порядку настоящими ссылками', () => {
    const html = renderToStaticMarkup(<SettingsRoot sections={sections} />);
    expect(html).toContain('<section class="settings-root"');
    expect(html).toContain('>Настройки</h1>');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-label="Разделы настроек"');
    for (const section of sections) {
      expect(html).toContain(`href="/settings/${section.key}"`);
      expect(html).toContain(section.label);
    }
    expect(html).not.toContain('/settings/admin');
    expect(html.indexOf('href="/settings/account"')).toBeLessThan(html.indexOf('href="/settings/security"'));
    expect(html.indexOf('href="/settings/security"')).toBeLessThan(html.indexOf('href="/settings/devices"'));
    expect(html).toContain('Вернуться в рабочее пространство');
    expect(html).toContain('href="/"');
  });

  test('административный раздел появляется только в переданном списке', () => {
    const withAdmin = [...sections, { key: 'admin', label: 'Администрирование', href: '/settings/admin' }];
    const html = renderToStaticMarkup(<SettingsRoot sections={withAdmin} />);
    expect(html).toContain('href="/settings/admin"');
    expect(html).toContain('Администрирование');

    const withoutAdmin = renderToStaticMarkup(<SettingsRoot sections={sections} />);
    expect(withoutAdmin).not.toContain('Администрирование');
  });

  test('строит канонический href при отсутствии явного значения и сохраняет явный href', () => {
    const html = renderToStaticMarkup(
      <SettingsRoot
        sections={[
          { key: 'security', label: 'Безопасность' },
          { key: 'account', label: 'Аккаунт', href: '/custom' },
        ]}
      />,
    );
    expect(html).toContain('href="/settings/security"');
    expect(html).toContain('href="/custom"');
    expect(settingsSectionHref({ key: 'admin', label: 'Администрирование' })).toBe('/settings/admin');
    expect(settingsSectionHref({ key: 'account', label: 'Аккаунт', href: '/settings/account' })).toBe(
      '/settings/account',
    );
  });

  test('ссылка возврата в рабочее пространство включается по умолчанию и отключается пропсом', () => {
    const hidden = renderToStaticMarkup(<SettingsRoot sections={sections} backHref={null} />);
    expect(hidden).not.toContain('Вернуться в рабочее пространство');
    const custom = renderToStaticMarkup(<SettingsRoot sections={sections} backHref="/workspace" />);
    expect(custom).toContain('href="/workspace"');
  });

  test('фокус-инициатор выбирает пункт раздела или заголовок при его отсутствии', () => {
    expect(resolveSettingsRootFocusTarget(sections, { target: 'section', key: 'security' })).toEqual({
      target: 'section',
      key: 'security',
    });
    expect(resolveSettingsRootFocusTarget(sections, { target: 'section', key: 'missing' })).toEqual({
      target: 'heading',
    });
    expect(resolveSettingsRootFocusTarget(sections, { target: 'heading' })).toEqual({ target: 'heading' });
    expect(resolveSettingsRootFocusTarget(sections)).toEqual({ target: 'heading' });
  });

  test('SPA-клик перехватывается только для обычного нажатия без модификаторов', () => {
    expect(isPlainSettingsSpaClick(plainClick())).toBe(true);
    expect(isPlainSettingsSpaClick(plainClick(), { target: '_self' })).toBe(true);
    expect(isPlainSettingsSpaClick(plainClick(), { target: '_blank' })).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick(), { download: true })).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick({ button: 1 }))).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick({ defaultPrevented: true }))).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick({ ctrlKey: true }))).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick({ metaKey: true }))).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick({ shiftKey: true }))).toBe(false);
    expect(isPlainSettingsSpaClick(plainClick({ altKey: true }))).toBe(false);
  });
});
