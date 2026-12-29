import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import {
  AccountsRoot,
  arrangeAccountsRootPortfolios,
  isPlainSpaClick,
  resolveAccountsRootFocusTarget,
  type AccountsRootPortfolio,
  type SpaClickEvent,
} from './accounts-root';

const portfolios: AccountsRootPortfolio[] = [
  { id: 'p-archived-1', name: 'Архивный первый', role: 'VIEWER', archived: true, icon: 'wallet', color: '#059669' },
  { id: 'p-active-1', name: 'Личный', role: 'OWNER', archived: false, icon: 'home', color: '#0284c7' },
  { id: 'p-archived-2', name: 'Архивный второй', role: 'MANAGER', archived: true },
  { id: 'p-active-2', name: 'Семья', role: 'MANAGER', archived: false, icon: 'users', color: '#9333ea' },
];

function plainClick(overrides: Partial<SpaClickEvent> = {}): SpaClickEvent {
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

describe('AccountsRoot', () => {
  test('показывает все портфели: активные первыми, архивные после них с пометкой и ролью', () => {
    const html = renderToStaticMarkup(<AccountsRoot portfolios={portfolios} />);
    expect(html).toContain('<section class="accounts-root"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('>Портфели</h1>');
    expect(html).toContain('href="/accounts/p-active-1"');
    expect(html).toContain('href="/accounts/p-active-2"');
    expect(html).toContain('href="/accounts/p-archived-1"');
    expect(html).toContain('href="/accounts/p-archived-2"');
    expect(html).toContain('Личный');
    expect(html).toContain('Семья');
    expect(html).toContain('Владелец');
    expect(html).toContain('Управляющий');
    expect(html).toContain('Наблюдатель');
    expect(html).toContain('В архиве');
    expect(html).toContain('<svg');
    expect(html).not.toContain('Пока нет портфелей');
    expect(html.indexOf('href="/accounts/p-active-1"')).toBeLessThan(html.indexOf('href="/accounts/p-active-2"'));
    expect(html.indexOf('href="/accounts/p-active-2"')).toBeLessThan(html.indexOf('href="/accounts/p-archived-1"'));
    expect(html.indexOf('href="/accounts/p-archived-1"')).toBeLessThan(
      html.indexOf('href="/accounts/p-archived-2"'),
    );
    expect(html).not.toContain('₽');
  });

  test('с одним портфелем остаётся списком из одного элемента без автоперехода', () => {
    const html = renderToStaticMarkup(<AccountsRoot portfolios={[portfolios[1]!]} />);
    expect(html).toContain('href="/accounts/p-active-1"');
    expect(html.match(/class="accounts-root-row"/g)).toHaveLength(1);
    expect(html).toContain('>Портфели</h1>');
    expect(html).not.toContain('Пока нет портфелей');
  });

  test('пустое состояние показывает пояснение и создание только когда оно доступно', () => {
    const empty = renderToStaticMarkup(<AccountsRoot portfolios={[]} onCreate={() => {}} />);
    expect(empty).toContain('Пока нет портфелей');
    expect(empty).toContain('Создайте первый портфель');
    expect(empty).toContain('Создать портфель');
    expect(empty).not.toContain('accounts-root-list');

    const unavailable = renderToStaticMarkup(
      <AccountsRoot portfolios={[]} canCreate={false} onCreate={() => {}} />,
    );
    expect(unavailable).toContain('Пока нет портфелей');
    expect(unavailable).not.toContain('Создать портфель');

    const withoutHandler = renderToStaticMarkup(<AccountsRoot portfolios={[]} />);
    expect(withoutHandler).not.toContain('Создать портфель');
  });

  test('все архивные портфели показываются списком, а не пустым состоянием', () => {
    const html = renderToStaticMarkup(<AccountsRoot portfolios={portfolios.filter((item) => item.archived)} />);
    expect(html).toContain('href="/accounts/p-archived-1"');
    expect(html).toContain('href="/accounts/p-archived-2"');
    expect(html).toContain('В архиве');
    expect(html).not.toContain('Пока нет портфелей');
  });

  test('действия создания и корзины показываются отдельно от пути и без ссылок', () => {
    const html = renderToStaticMarkup(
      <AccountsRoot
        portfolios={portfolios.slice(1, 2)}
        onCreate={() => {}}
        basketCount={2}
        onOpenBasket={() => {}}
      />,
    );
    expect(html).toContain('Создать портфель');
    expect(html).toContain('Корзина (2)');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Действия"');

    const withoutBasket = renderToStaticMarkup(
      <AccountsRoot portfolios={portfolios.slice(1, 2)} basketCount={0} onOpenBasket={() => {}} />,
    );
    expect(withoutBasket).not.toContain('Корзина');

    const withSlot = renderToStaticMarkup(
      <AccountsRoot portfolios={[]} basket={<button type="button">Корзина (1)</button>} basketCount={0} />,
    );
    expect(withSlot).toContain('Корзина (1)');
    expect(withSlot).not.toContain('>Корзина (0)<');
  });

  test('сортировка сохраняет переданный порядок внутри активных и архивных групп', () => {
    expect(arrangeAccountsRootPortfolios(portfolios).map((item) => item.id)).toEqual([
      'p-active-1',
      'p-active-2',
      'p-archived-1',
      'p-archived-2',
    ]);
  });

  test('фокус-инициатор выбирает строку портфеля или заголовок при её отсутствии', () => {
    expect(
      resolveAccountsRootFocusTarget(portfolios, { target: 'portfolio', portfolioId: 'p-archived-1' }),
    ).toEqual({ target: 'portfolio', portfolioId: 'p-archived-1' });
    expect(resolveAccountsRootFocusTarget(portfolios, { target: 'portfolio', portfolioId: 'missing' })).toEqual({
      target: 'heading',
    });
    expect(resolveAccountsRootFocusTarget(portfolios, { target: 'heading' })).toEqual({ target: 'heading' });
    expect(resolveAccountsRootFocusTarget(portfolios)).toEqual({ target: 'heading' });
  });

  test('SPA-клик перехватывается только для обычного нажатия без модификаторов', () => {
    expect(isPlainSpaClick(plainClick())).toBe(true);
    expect(isPlainSpaClick(plainClick(), { target: '_self' })).toBe(true);
    expect(isPlainSpaClick(plainClick(), { target: '_blank' })).toBe(false);
    expect(isPlainSpaClick(plainClick(), { download: true })).toBe(false);
    expect(isPlainSpaClick(plainClick({ button: 1 }))).toBe(false);
    expect(isPlainSpaClick(plainClick({ defaultPrevented: true }))).toBe(false);
    expect(isPlainSpaClick(plainClick({ ctrlKey: true }))).toBe(false);
    expect(isPlainSpaClick(plainClick({ metaKey: true }))).toBe(false);
    expect(isPlainSpaClick(plainClick({ shiftKey: true }))).toBe(false);
    expect(isPlainSpaClick(plainClick({ altKey: true }))).toBe(false);
  });
});
