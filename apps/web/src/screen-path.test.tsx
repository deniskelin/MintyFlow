import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import {
  handleScreenPathClick,
  ScreenPath,
  SCREEN_PATH_COMPACT_QUERY,
  screenPathLayoutForViewport,
  screenPathLayoutForWidth,
  shouldHandleScreenPathClick,
  type ScreenPathBrand,
  type ScreenPathClickEvent,
  type ScreenPathNode,
} from './screen-path';

const brand: ScreenPathBrand = { label: 'MintyFlow', href: '/', current: false };

const nodes: ScreenPathNode[] = [
  { key: 'accounts', label: 'Портфели', href: '/accounts' },
  { key: 'portfolio', label: 'Личный', href: '/accounts/p1' },
  { key: 'account', label: 'Кредитка', href: '/accounts/p1/a1' },
];

function openingTag(html: string, className: string): string {
  const match = html.match(new RegExp(`<[a-z]+[^>]*class="[^"]*${className}[^"]*"[^>]*>`));
  if (!match) throw new Error(`Не найден элемент с классом ${className}`);
  return match[0];
}

function countMatches(html: string, pattern: RegExp): number {
  return html.match(pattern)?.length ?? 0;
}

function clickEvent(overrides: Partial<ScreenPathClickEvent> = {}) {
  const preventDefault = vi.fn();
  const event: ScreenPathClickEvent = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault,
    ...overrides,
  };
  return { event, preventDefault };
}

function stubViewport(compact: boolean) {
  vi.stubGlobal('window', {
    innerWidth: compact ? 390 : 1440,
    matchMedia: (query: string) => ({
      matches: compact,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('wide path shows brand, links, current text, accessible labels and actions in DOM order', () => {
  const html = renderToStaticMarkup(
    <ScreenPath brand={brand} nodes={nodes} actions={<button>Профиль</button>} onNavigate={() => undefined} />,
  );

  expect(html).toContain('class="screen-path screen-path-wide"');
  expect(html).toContain('aria-label="Путь экрана"');
  expect(html).toContain('<ol class="screen-path-list">');
  expect(html).toContain('screen-path-actions');
  expect(html).toContain('Профиль');

  const brandTag = openingTag(html, 'screen-path-brand');
  expect(brandTag).toContain('href="/"');
  expect(brandTag).toContain('aria-label="MintyFlow — на главную"');
  expect(brandTag).not.toContain('aria-current');
  expect(html).toContain('screen-path-logo');

  const accountsTag = openingTag(html, 'screen-path-link');
  expect(accountsTag).toContain('href="/accounts"');
  expect(html).toContain('href="/accounts/p1"');

  const currentTag = openingTag(html, 'screen-path-current');
  expect(currentTag).toMatch(/^<span\b/);
  expect(currentTag).toContain('aria-current="page"');
  expect(currentTag).not.toContain('href=');
  expect(countMatches(html, /<a\b/g)).toBe(3);
  expect(html).toContain('<span class="screen-path-label">Кредитка</span>');

  expect(countMatches(html, /screen-path-separator/g)).toBe(nodes.length);
  expect(openingTag(html, 'screen-path-separator')).toContain('aria-hidden="true"');

  const navIndex = html.indexOf('class="screen-path-nav"');
  const brandIndex = html.indexOf('class="screen-path-brand"');
  const actionsIndex = html.indexOf('class="screen-path-actions"');
  expect(navIndex).toBeGreaterThanOrEqual(0);
  expect(brandIndex).toBeGreaterThan(navIndex);
  expect(actionsIndex).toBeGreaterThan(brandIndex);
  expect(html.slice(0, actionsIndex)).toContain('screen-path-current');
});

test('custom navigation and home labels replace the defaults', () => {
  const html = renderToStaticMarkup(
    <ScreenPath brand={brand} nodes={nodes} navLabel="Хлебные крошки" homeLabel="домой" />,
  );
  expect(html).toContain('aria-label="Хлебные крошки"');
  expect(html).toContain('aria-label="MintyFlow — домой"');
});

test('home brand stays a link with aria-current and suppresses duplicate path nodes', () => {
  const html = renderToStaticMarkup(
    <ScreenPath
      brand={{ label: 'MintyFlow', href: '/', current: true }}
      nodes={[{ key: 'home', label: 'MintyFlow', href: '/' }, ...nodes]}
      actions={<span>Действия</span>}
      onNavigate={() => undefined}
    />,
  );

  const brandTag = openingTag(html, 'screen-path-brand');
  expect(brandTag).toMatch(/^<a\b/);
  expect(brandTag).toContain('href="/"');
  expect(brandTag).toContain('aria-current="page"');
  expect(countMatches(html, /class="screen-path-brand"/g)).toBe(1);
  expect(countMatches(html, /screen-path-link/g)).toBe(0);
  expect(countMatches(html, /screen-path-separator/g)).toBe(0);
  expect(html).not.toContain('screen-path-current');
});

test('bare path hides brand duplicates but keeps real nodes', () => {
  const html = renderToStaticMarkup(
    <ScreenPath
      brand={brand}
      nodes={[{ key: 'home', label: 'MintyFlow', href: '/' }, ...nodes]}
      onNavigate={() => undefined}
    />,
  );
  expect(countMatches(html, /class="screen-path-brand"/g)).toBe(1);
  expect(countMatches(html, /screen-path-link/g)).toBe(2);
  expect(countMatches(html, /screen-path-separator/g)).toBe(3);
});

test('empty path shows only the brand and a single node has one separator', () => {
  const empty = renderToStaticMarkup(<ScreenPath brand={brand} nodes={[]} />);
  expect(empty).toContain('screen-path-brand');
  expect(empty).not.toContain('screen-path-separator');
  expect(empty).not.toContain('screen-path-link');
  expect(empty).not.toContain('screen-path-current');

  const single = renderToStaticMarkup(
    <ScreenPath brand={brand} nodes={[{ key: 'operations', label: 'Операции', href: '/operations' }]} />,
  );
  expect(countMatches(single, /screen-path-separator/g)).toBe(1);
  expect(openingTag(single, 'screen-path-current')).toContain('aria-current="page"');
  expect(single).toContain('Операции');
});

test('plain left click delegates navigation and prevents default', () => {
  const onNavigate = vi.fn();
  const { event, preventDefault } = clickEvent();
  expect(shouldHandleScreenPathClick(event)).toBe(true);
  handleScreenPathClick(event, '/accounts/p1', onNavigate);
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(onNavigate).toHaveBeenCalledWith('/accounts/p1');
});

test('brand click on home is passed to the integrator without special casing', () => {
  const onNavigate = vi.fn();
  const { event, preventDefault } = clickEvent();
  handleScreenPathClick(event, '/', onNavigate);
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(onNavigate).toHaveBeenCalledWith('/');
});

test('modifier, middle and already prevented clicks stay native', () => {
  const onNavigate = vi.fn();
  const cases: Partial<ScreenPathClickEvent>[] = [
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
    { defaultPrevented: true },
  ];
  for (const overrides of cases) {
    const { event, preventDefault } = clickEvent(overrides);
    expect(shouldHandleScreenPathClick(event)).toBe(false);
    handleScreenPathClick(event, '/accounts', onNavigate);
    expect(preventDefault).not.toHaveBeenCalled();
  }
  expect(onNavigate).not.toHaveBeenCalled();
});

test('without a navigation handler the component does not intercept clicks', () => {
  const { event, preventDefault } = clickEvent();
  expect(shouldHandleScreenPathClick(event)).toBe(true);
  handleScreenPathClick(event, '/accounts', undefined);
  expect(preventDefault).not.toHaveBeenCalled();
});

test('layout switches at 720 px and resolves matchMedia before innerWidth', () => {
  expect(screenPathLayoutForWidth(320)).toBe('compact');
  expect(screenPathLayoutForWidth(720)).toBe('compact');
  expect(screenPathLayoutForWidth(721)).toBe('wide');
  expect(screenPathLayoutForWidth(1440)).toBe('wide');

  let receivedQuery = '';
  expect(
    screenPathLayoutForViewport({
      innerWidth: 1440,
      matchMedia: (query) => {
        receivedQuery = query;
        return { matches: true };
      },
    }),
  ).toBe('compact');
  expect(receivedQuery).toBe(SCREEN_PATH_COMPACT_QUERY);
  expect(screenPathLayoutForViewport({ innerWidth: 720, matchMedia: () => ({ matches: false }) })).toBe('wide');
  expect(screenPathLayoutForViewport({ innerWidth: 720 })).toBe('compact');
  expect(screenPathLayoutForViewport({ innerWidth: 721 })).toBe('wide');
  expect(screenPathLayoutForViewport({})).toBe('wide');
});

test('compact layout rebuilds DOM order as brand, actions, path', () => {
  stubViewport(true);
  const html = renderToStaticMarkup(
    <ScreenPath brand={brand} nodes={nodes} actions={<button>Профиль</button>} onNavigate={() => undefined} />,
  );

  expect(html).toContain('class="screen-path screen-path-compact"');
  expect(html).not.toContain('screen-path-wide');
  const brandIndex = html.indexOf('class="screen-path-brand"');
  const actionsIndex = html.indexOf('class="screen-path-actions"');
  const navIndex = html.indexOf('class="screen-path-nav"');
  expect(brandIndex).toBeGreaterThanOrEqual(0);
  expect(actionsIndex).toBeGreaterThan(brandIndex);
  expect(navIndex).toBeGreaterThan(actionsIndex);

  const navHtml = html.slice(navIndex);
  expect(navHtml).not.toContain('screen-path-brand');
  expect(navHtml).toContain('screen-path-list');
  expect(navHtml).toContain('screen-path-link');
  expect(navHtml).toContain('screen-path-current');
  expect(countMatches(html, /screen-path-separator/g)).toBe(nodes.length);
});

test('compact home repeats only the brand and has no empty navigation landmark', () => {
  stubViewport(true);
  const html = renderToStaticMarkup(
    <ScreenPath
      brand={{ label: 'MintyFlow', href: '/', current: true }}
      actions={<button>Профиль</button>}
      onNavigate={() => undefined}
    />,
  );

  expect(html).toContain('screen-path-compact');
  expect(openingTag(html, 'screen-path-brand')).toContain('aria-current="page"');
  expect(html).toContain('screen-path-actions');
  expect(html).not.toContain('screen-path-nav');
  expect(html).not.toContain('screen-path-separator');
});

test('long unbroken labels stay whole in markup and use wrapping label class', () => {
  const longLabel = 'ОченьДлинноеНазваниеСчётаБезПробелов'.repeat(4);
  const html = renderToStaticMarkup(
    <ScreenPath
      brand={brand}
      nodes={[
        { key: 'accounts', label: 'Портфели', href: '/accounts' },
        { key: 'account', label: longLabel, href: '/accounts/p1/a1' },
      ]}
    />,
  );
  expect(html).toContain(`<span class="screen-path-label">${longLabel}</span>`);
  expect(openingTag(html, 'screen-path-current')).toContain('aria-current="page"');
});
