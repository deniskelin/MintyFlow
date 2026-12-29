import { ItemIcon } from './icon-picker';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Dialog } from './finance';
import { Button, CheckboxField, Icon } from './ui';

test('Button exposes variants, sizes, loading and disabled states', () => {
  const primary = renderToStaticMarkup(<Button>Сохранить</Button>);
  expect(primary).toContain('type="button"');
  expect(primary).toContain('button button-primary button-md');
  expect(primary).toContain('button-label');

  for (const variant of ['secondary', 'ghost', 'danger', 'icon'] as const) {
    const html = renderToStaticMarkup(
      <Button variant={variant} size={variant === 'icon' ? 'sm' : 'lg'} aria-label="Действие">
        {variant === 'icon' ? null : 'Действие'}
      </Button>,
    );
    expect(html).toContain(`button-${variant}`);
    expect(html).toContain(`button-${variant === 'icon' ? 'sm' : 'lg'}`);
  }

  const loading = renderToStaticMarkup(
    <Button loading icon={<Icon name="check" />}>
      Отправляем
    </Button>,
  );
  expect(loading).toContain('is-loading');
  expect(loading).toContain('aria-busy="true"');
  expect(loading).toContain('disabled=""');
  expect(loading).toContain('button-spinner');
  expect(loading).not.toContain('button-glyph');

  const disabled = renderToStaticMarkup(<Button disabled>Недоступно</Button>);
  expect(disabled).toContain('disabled=""');
  expect(disabled).not.toContain('aria-busy');
});

test('Icon uses the shared path and stays decorative by default', () => {
  const html = renderToStaticMarkup(<Icon name="calendar" size={24} strokeWidth={2} />);
  expect(html).toContain('width="24"');
  expect(html).toContain('stroke-width="2"');
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain('M3 5h18v16H3Z');
});

test('CheckboxField wraps a long label and optional description inside the label', () => {
  const html = renderToStaticMarkup(
    <CheckboxField
      name="repeat"
      label="Очень длинная подпись флажка, которая должна переноситься без обрезки"
      description="Пояснение"
    />,
  );
  expect(html).toMatch(/^<label class="check-field">/);
  expect(html).toContain('type="checkbox"');
  expect(html).toContain('name="repeat"');
  expect(html).toContain('check-field-text');
  expect(html).toContain('Пояснение');
  expect(html).toContain('</label>');
});

test('Dialog supports sizes, mobile sheet variant and title markup', () => {
  const html = renderToStaticMarkup(
    <Dialog close={() => {}} size="md" mobile="sheet" title="Заголовок" description="Пояснение">
      <p>Содержимое</p>
    </Dialog>,
  );
  expect(html).toContain('class="dialog dialog-md dialog-mobile-sheet"');
  expect(html).toContain('aria-labelledby="');
  expect(html).toContain('aria-describedby="');
  expect(html).toContain('dialog-header');
  expect(html).toContain('Заголовок');
  expect(html).toContain('Пояснение');
  expect(html).toContain('aria-label="Закрыть"');
  expect(html).not.toContain('×');
  expect(html).toContain('<svg');
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain('M6 6l12 12M18 6 6 18');
});

test('Dialog without title uses the same icon close button', () => {
  const html = renderToStaticMarkup(
    <Dialog close={() => {}}>
      <h2>Заголовок формы</h2>
    </Dialog>,
  );
  expect(html).toContain('aria-label="Закрыть"');
  expect(html).toContain('<svg');
  expect(html).toContain('aria-hidden="true"');
  expect(html).not.toContain('×');
});

test('unknown or unavailable icons fall back to a wallet in the selected color', () => {
  for (const icon of ['unknown', 'constructor', 'lucide:FutureIcon']) {
    const html = renderToStaticMarkup(<ItemIcon item={{ icon, color: '#059669' }} />);
    expect(html).toContain('lucide-wallet');
    expect(html).toContain('stroke="#059669"');
  }
});

test('adaptive, theme and unknown colors resolve through CSS variables', () => {
  const adaptive = renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: 'palette:popular:red' }} />);
  expect(adaptive).toContain('stroke="var(--icon-color-popular-red, var(--accent))"');
  expect(renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: 'theme' }} />)).toContain(
    'stroke="var(--accent)"',
  );
  expect(renderToStaticMarkup(<ItemIcon item={{ icon: 'wallet', color: 'palette:future:red' }} />)).toContain(
    'stroke="var(--accent)"',
  );
});
