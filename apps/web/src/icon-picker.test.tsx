import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { panelEdit, panelFromHex } from './color-panel';
import {
  appearanceChoose,
  appearanceInitialState,
  appearancePaint,
  appearanceState,
  ColorPanel,
  IconPicker,
  ItemIcon,
  useAppearance,
  type AppearanceConfig,
  type AppearanceKind,
} from './icon-picker';

const colorNames = [
  'Красный',
  'Коралловый',
  'Оранжевый',
  'Янтарный',
  'Жёлтый',
  'Лаймовый',
  'Зелёный',
  'Изумрудный',
  'Бирюзовый',
  'Голубой',
  'Синий',
  'Индиго',
  'Фиолетовый',
  'Розовый',
  'Серо-синий',
];

function initialView(config: AppearanceConfig) {
  const initial = appearanceInitialState(config);
  return { initial, view: appearanceState(initial, initial.snapshot) };
}

describe('useAppearance state', () => {
  test('new portfolio defaults to theme and sends wallet + theme', () => {
    const { initial, view } = initialView({ required: true, kind: 'portfolio' });
    expect(view).toMatchObject({
      icon: 'wallet',
      color: 'theme',
      storedColor: 'theme',
      initialStoredColor: 'theme',
      changed: false,
      fields: { icon: 'wallet', color: 'theme' },
    });
    const chosen = appearanceChoose(initial, initial.snapshot, 'star');
    expect(appearanceState(initial, chosen)).toMatchObject({
      icon: 'star',
      changed: true,
      fields: { icon: 'star', color: 'theme' },
    });
    const painted = appearancePaint(chosen, 'palette:popular:red');
    expect(appearanceState(initial, painted)).toMatchObject({
      icon: 'star',
      color: 'palette:popular:red',
      changed: true,
      fields: { icon: 'star', color: 'palette:popular:red' },
    });
  });

  test('new account sends theme without an icon and adds wallet on explicit color', () => {
    const { initial, view } = initialView({ required: false, kind: 'account' });
    expect(view).toMatchObject({ icon: null, color: 'theme', changed: false, fields: { color: 'theme' } });
    expect(Object.hasOwn(view.fields, 'icon')).toBe(false);
    const chosen = appearanceChoose(initial, initial.snapshot, 'wallet');
    expect(appearanceState(initial, chosen)).toMatchObject({
      changed: true,
      fields: { icon: 'wallet', color: 'theme' },
    });
    const removed = appearanceChoose(initial, chosen, null);
    expect(appearanceState(initial, removed)).toMatchObject({
      icon: null,
      changed: false,
      fields: { color: 'theme' },
    });
    expect(Object.hasOwn(appearanceState(initial, removed).fields, 'icon')).toBe(false);
    const painted = appearancePaint(initial.snapshot, '#A94DC1');
    expect(appearanceState(initial, painted)).toMatchObject({
      icon: 'wallet',
      color: '#a94dc1',
      changed: true,
      fields: { icon: 'wallet', color: '#a94dc1' },
    });
  });

  test('new category has empty fields without icon and theme after choosing an icon', () => {
    const { initial, view } = initialView({ required: false, kind: 'category' });
    expect(view).toMatchObject({ icon: null, color: 'theme', changed: false, fields: {} });
    const chosen = appearanceChoose(initial, initial.snapshot, 'wallet');
    expect(appearanceState(initial, chosen)).toMatchObject({
      icon: 'wallet',
      color: 'theme',
      changed: true,
      fields: { icon: 'wallet', color: 'theme' },
    });
    const painted = appearancePaint(initial.snapshot, 'palette:popular:emerald');
    expect(appearanceState(initial, painted)).toMatchObject({
      icon: 'wallet',
      color: 'palette:popular:emerald',
      changed: true,
      fields: { icon: 'wallet', color: 'palette:popular:emerald' },
    });
    const removed = appearanceChoose(initial, painted, null);
    expect(appearanceState(initial, removed)).toMatchObject({
      icon: null,
      color: 'theme',
      changed: false,
      fields: {},
    });
  });

  test('existing portfolio omits unchanged color and includes required icon', () => {
    const item = { icon: 'wallet', color: 'palette:popular:red' };
    const { initial, view } = initialView({ item, required: true, kind: 'portfolio' });
    expect(view).toMatchObject({
      icon: 'wallet',
      color: 'palette:popular:red',
      storedColor: 'palette:popular:red',
      initialStoredColor: 'palette:popular:red',
      changed: false,
      fields: { icon: 'wallet' },
    });
    expect(Object.hasOwn(view.fields, 'color')).toBe(false);
    const renamed = appearanceState(initial, initial.snapshot);
    expect(renamed.changed).toBe(false);
    const iconChanged = appearanceChoose(initial, initial.snapshot, 'star');
    expect(appearanceState(initial, iconChanged)).toMatchObject({
      changed: true,
      fields: { icon: 'star' },
    });
    const colorChanged = appearancePaint(initial.snapshot, '#A94DC1');
    expect(appearanceState(initial, colorChanged)).toMatchObject({
      changed: true,
      color: '#a94dc1',
      fields: { icon: 'wallet', color: '#a94dc1' },
    });
  });

  test('existing account omits unchanged fields and teaches color changes', () => {
    const item = { icon: 'creditCard', color: 'palette:popular:red', base: 'DEBIT' };
    const { initial, view } = initialView({ item, required: false, kind: 'account' });
    expect(view).toMatchObject({ changed: false, fields: {} });
    const iconChanged = appearanceChoose(initial, initial.snapshot, 'wallet');
    expect(appearanceState(initial, iconChanged)).toMatchObject({
      changed: true,
      fields: { icon: 'wallet' },
    });
    expect(Object.hasOwn(appearanceState(initial, iconChanged).fields, 'color')).toBe(false);
    const sameColor = appearancePaint(initial.snapshot, 'palette:popular:red');
    expect(appearanceState(initial, sameColor)).toMatchObject({ changed: false, fields: {} });
    const changedColor = appearancePaint(initial.snapshot, 'theme');
    expect(appearanceState(initial, changedColor)).toMatchObject({
      changed: true,
      fields: { color: 'theme' },
    });
    expect(Object.hasOwn(appearanceState(initial, changedColor).fields, 'icon')).toBe(false);
  });

  test('existing record with color null shows synthetic custom fallback but keeps null', () => {
    const account = initialView({
      item: { icon: 'creditCard', color: null, base: 'DEBIT' },
      kind: 'account',
    });
    expect(account.view).toMatchObject({
      icon: 'creditCard',
      color: '#0284c7',
      storedColor: null,
      initialStoredColor: null,
      changed: false,
      fields: {},
    });
    const iconOnly = appearanceChoose(account.initial, account.initial.snapshot, 'wallet');
    expect(appearanceState(account.initial, iconOnly)).toMatchObject({
      changed: true,
      fields: { icon: 'wallet' },
    });
    expect(Object.hasOwn(appearanceState(account.initial, iconOnly).fields, 'color')).toBe(false);
    const painted = appearancePaint(account.initial.snapshot, '#0284c7');
    expect(appearanceState(account.initial, painted)).toMatchObject({
      changed: true,
      storedColor: '#0284c7',
      fields: { color: '#0284c7' },
    });

    const category = initialView({ item: { icon: null, color: null }, kind: 'category' });
    expect(category.view).toMatchObject({
      color: '#059669',
      storedColor: null,
      changed: false,
      fields: {},
    });
    const chooseIcon = appearanceChoose(category.initial, category.initial.snapshot, 'wallet');
    expect(appearanceState(category.initial, chooseIcon)).toMatchObject({
      icon: 'wallet',
      color: '#059669',
      changed: true,
      fields: { icon: 'wallet' },
    });
    expect(Object.hasOwn(appearanceState(category.initial, chooseIcon).fields, 'color')).toBe(false);
    const explicitColor = appearancePaint(chooseIcon, 'theme');
    expect(appearanceState(category.initial, explicitColor)).toMatchObject({
      icon: 'wallet',
      color: 'theme',
      changed: true,
      fields: { icon: 'wallet', color: 'theme' },
    });
  });

  test('unknown reference is preserved and omitted until explicitly changed', () => {
    const item = { icon: 'wallet', color: 'palette:future:red' };
    const { initial, view } = initialView({ item, kind: 'category' });
    expect(view).toMatchObject({
      color: 'palette:future:red',
      storedColor: 'palette:future:red',
      initialStoredColor: 'palette:future:red',
      changed: false,
      fields: {},
    });
    const iconChanged = appearanceChoose(initial, initial.snapshot, 'star');
    expect(appearanceState(initial, iconChanged)).toMatchObject({
      changed: true,
      fields: { icon: 'star' },
    });
    expect(Object.hasOwn(appearanceState(initial, iconChanged).fields, 'color')).toBe(false);
    const replaced = appearancePaint(iconChanged, 'theme');
    expect(appearanceState(initial, replaced)).toMatchObject({
      changed: true,
      fields: { icon: 'star', color: 'theme' },
    });
    const removed = appearanceChoose(initial, initial.snapshot, null);
    expect(appearanceState(initial, removed)).toMatchObject({
      icon: null,
      changed: true,
      fields: { icon: null, color: null },
    });
    const restored = appearancePaint(removed, 'palette:popular:blue');
    expect(appearanceState(initial, restored)).toMatchObject({
      icon: 'wallet',
      changed: true,
      fields: { color: 'palette:popular:blue' },
    });
  });

  test('same custom hex in different case does not mark the form changed', () => {
    const { initial, view } = initialView({
      item: { icon: 'wallet', color: '#A94DC1' },
      kind: 'category',
    });
    expect(view.color).toBe('#a94dc1');
    expect(view.changed).toBe(false);
    const painted = appearancePaint(initial.snapshot, '#a94dc1');
    expect(appearanceState(initial, painted)).toMatchObject({
      changed: false,
      storedColor: '#a94dc1',
      fields: {},
    });
  });
});

function PickerHarness({
  item,
  required,
  kind,
}: {
  item?: { icon?: string | null; color?: string | null; base?: string | null } | undefined;
  required?: boolean | undefined;
  kind?: AppearanceKind | undefined;
}) {
  const value = useAppearance(item, required, kind);
  return <IconPicker value={value} label="Значок" />;
}

function colorGroup(html: string) {
  const start = html.indexOf('<div class="icon-swatches"');
  const end = html.indexOf('<div role="group" aria-label="Значок"', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

function buttonTag(group: string, label: string) {
  const pattern = new RegExp(`<button(?=[^>]*aria-label="${label}")[^>]*>`);
  const match = pattern.exec(group);
  expect(match, `button ${label}`).not.toBeNull();
  return match![0];
}

function pressedLabels(group: string) {
  return [...group.matchAll(/<button[^>]*aria-label="([^"]+)"[^>]*>/g)]
    .filter((match) => match[0].includes('aria-pressed="true"'))
    .map((match) => match[1]);
}

describe('IconPicker markup', () => {
  test('renders swatches in the specified order with accessible group and palette control', () => {
    const html = renderToStaticMarkup(<PickerHarness required kind="portfolio" />);
    expect(html).toContain('role="group" aria-label="Цвет значка"');
    expect(html).not.toContain('type="color"');
    const group = colorGroup(html);
    const labels = ['В цвете темы', ...colorNames, 'Свой цвет'];
    let previous = -1;
    for (const label of labels) {
      const position = group.indexOf(`aria-label="${label}"`);
      expect(position, label).toBeGreaterThan(previous);
      previous = position;
    }
    expect(pressedLabels(group)).toEqual(['В цвете темы']);
    const custom = buttonTag(group, 'Свой цвет');
    expect(custom).toContain('aria-pressed="false"');
    expect(custom).toContain('aria-expanded="false"');
    expect(custom).toMatch(/aria-controls="[^"]+"/);
    expect(html).toContain('Палитра цветов');
    expect(html).toContain('<option value="popular" selected="">Популярные</option>');
    expect(html).toContain('<option value="vivid">Яркие</option>');
    expect(html).toContain('class="icon-color-current">В цвете темы</span>');
    expect(html.indexOf('class="icon-palette-control"')).toBeLessThan(html.indexOf('<div class="icon-swatches"'));
  });

  test('selected adaptive color is determined by reference and shows its Russian name', () => {
    const html = renderToStaticMarkup(
      <PickerHarness item={{ icon: 'wallet', color: 'palette:popular:emerald' }} required kind="portfolio" />,
    );
    const group = colorGroup(html);
    expect(pressedLabels(group)).toEqual(['Изумрудный']);
    expect(buttonTag(group, 'Изумрудный')).toContain('aria-pressed="true"');
    expect(buttonTag(group, 'Свой цвет')).toContain('aria-pressed="false"');
    expect(html).toContain('class="icon-color-current">Изумрудный</span>');
  });

  test('vivid palette color selects its own palette and shows accessible name', () => {
    const html = renderToStaticMarkup(
      <PickerHarness item={{ icon: 'wallet', color: 'palette:vivid:red' }} required kind="portfolio" />,
    );
    expect(html).toContain('<option value="vivid" selected="">Яркие</option>');
    const group = colorGroup(html);
    expect(pressedLabels(group)).toEqual(['Ярко-красный']);
    expect(buttonTag(group, 'Ярко-красный')).toContain('aria-pressed="true"');
    expect(html).toContain('class="icon-color-current">Ярко-красный</span>');
  });

  test('custom color selects only the custom swatch and normalizes its visible hex', () => {
    const html = renderToStaticMarkup(
      <PickerHarness item={{ icon: 'wallet', color: '#A94DC1' }} required kind="portfolio" />,
    );
    const group = colorGroup(html);
    expect(pressedLabels(group)).toEqual(['Свой цвет']);
    expect(buttonTag(group, 'Свой цвет')).toContain('aria-pressed="true"');
    expect(html).toContain('Свой цвет · #a94dc1');
  });

  test('unknown reference selects no swatch and displays fallback label', () => {
    const html = renderToStaticMarkup(
      <PickerHarness item={{ icon: 'wallet', color: 'palette:future:red' }} required kind="portfolio" />,
    );
    expect(pressedLabels(colorGroup(html))).toEqual([]);
    expect(html).toContain('Неизвестный цвет');
    expect(html).not.toContain('Свой цвет ·');
  });

  test('old null colors show synthetic custom hex fallback', () => {
    const account = renderToStaticMarkup(
      <PickerHarness item={{ icon: 'creditCard', color: null, base: 'DEBIT' }} required kind="account" />,
    );
    expect(pressedLabels(colorGroup(account))).toEqual(['Свой цвет']);
    expect(account).toContain('Свой цвет · #0284c7');
    const category = renderToStaticMarkup(
      <PickerHarness item={{ icon: null, color: null }} required kind="category" />,
    );
    expect(pressedLabels(colorGroup(category))).toEqual(['Свой цвет']);
    expect(category).toContain('Свой цвет · #059669');
  });
});

describe('ItemIcon colors', () => {
  test('adaptive colors resolve through CSS variables and update with theme attributes', () => {
    const html = renderToStaticMarkup(
      <ItemIcon item={{ icon: 'wallet', color: 'palette:popular:emerald' }} badge />,
    );
    expect(html).toContain('stroke="var(--icon-color-popular-emerald, var(--accent))"');
    expect(html).toContain('--account-color:var(--icon-color-popular-emerald, var(--accent))');
  });

  test('theme and unknown references use var(--accent); null uses legacy fallback', () => {
    expect(renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: 'theme' }} />)).toContain(
      'stroke="var(--accent)"',
    );
    expect(renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: 'palette:future:red' }} />)).toContain(
      'stroke="var(--accent)"',
    );
    expect(renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: null }} />)).toContain('stroke="#059669"');
  });

  test('custom hex remains a literal color', () => {
    const html = renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: '#A94DC1' }} />);
    expect(html).toContain('stroke="#a94dc1"');
  });
});

describe('ColorPanel markup', () => {
  test('renders accessible controls in DOM order with slider and distinct field names', () => {
    const panel = panelFromHex('#a94dc1');
    const html = renderToStaticMarkup(
      <ColorPanel
        panel={panel}
        panelId="panel"
        headingId="heading"
        onChange={() => {}}
        onCancel={() => {}}
        onSave={() => {}}
      />,
    );
    expect(html).toContain('<section id="panel" class="icon-color-panel" aria-labelledby="heading">');
    expect(html).toContain('<h3 id="heading">Свой цвет</h3>');
    expect(html).toContain('class="icon-color-area" aria-hidden="true"');
    expect(html).not.toContain('tabindex="0"');
    expect(html).toContain('type="range"');
    expect(html).toContain('min="0"');
    expect(html).toContain('max="359"');
    expect(html).toContain('step="1"');
    expect(html).toContain('aria-label="Слайдер оттенка"');
    expect(html).toContain('aria-label="Оттенок, 0–360"');
    expect(html).toContain('aria-label="Насыщенность, 0–100"');
    expect(html).toContain('aria-label="Светлота, 0–100"');
    expect(html).toContain('aria-label="Красный канал, 0–255"');
    expect(html).toContain('aria-label="Зелёный канал, 0–255"');
    expect(html).toContain('aria-label="Синий канал, 0–255"');
    expect(html).toContain('aria-label="HEX-цвет"');
    expect(html).toContain('value="#a94dc1"');
    expect([...html.matchAll(/class="icon-color-scrub"/g)]).toHaveLength(6);
    expect(html).toContain('aria-label="Значение R: изменить перетаскиванием"');
    expect(html).toContain('aria-label="Значение H: изменить перетаскиванием"');
    expect(html).not.toContain('Значение HEX: изменить перетаскиванием');
    expect(html).toContain('class="icon-color-input-row"');
    expect(html).toContain('Потяните вверх, чтобы увеличить');
    expect(html).toContain('Копировать HEX');
    expect(html).toContain('Отмена');
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Сохранить<\/button>/);
    expect(html).not.toContain('type="submit"');
    expect(html).toContain('role="status"');
    const slider = html.indexOf('aria-label="Слайдер оттенка"');
    const hue = html.indexOf('aria-label="Оттенок, 0–360"');
    const red = html.indexOf('aria-label="Красный канал, 0–255"');
    const hex = html.indexOf('aria-label="HEX-цвет"');
    const copy = html.indexOf('Копировать HEX');
    const cancel = html.indexOf('>Отмена</button>');
    const save = html.indexOf('>Сохранить</button>');
    expect(slider).toBeLessThan(hue);
    expect(hue).toBeLessThan(red);
    expect(red).toBeLessThan(hex);
    expect(hex).toBeLessThan(copy);
    expect(copy).toBeLessThan(cancel);
    expect(cancel).toBeLessThan(save);
  });

  test('invalid HEX disables Save and links the error with aria-describedby', () => {
    const panel = panelEdit(panelFromHex('#a94dc1'), 'hex', 'a94');
    const html = renderToStaticMarkup(
      <ColorPanel
        panel={panel}
        panelId="panel"
        headingId="heading"
        onChange={() => {}}
        onCancel={() => {}}
        onSave={() => {}}
      />,
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="panel-hex-error"');
    expect(html).toContain('id="panel-hex-error"');
    expect(html).toContain('Введите 6 шестнадцатеричных цифр');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Сохранить<\/button>/);
  });

  test('out of range numeric field disables Save with an error', () => {
    const panel = panelEdit(panelFromHex('#a94dc1'), 'r', '300');
    const html = renderToStaticMarkup(
      <ColorPanel
        panel={panel}
        panelId="panel"
        headingId="heading"
        onChange={() => {}}
        onCancel={() => {}}
        onSave={() => {}}
      />,
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('id="panel-r-error"');
    expect(html).toContain('Значение вне диапазона');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Сохранить<\/button>/);
  });
});
