import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  goToSection,
  button,
  expect,
  fill,
  getPortfolio,
  openPortfolioAccounts,
  selectPortfolio,
  test,
} from './fixtures.mjs';

test('combines portfolios, archives, restores and deletes an empty test portfolio', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await page.getByRole('link', { name: 'Создать портфель', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  await fill(page, 'name', 'Личное');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
  await goToSection(page, 'Сводный обзор');
  await button(page, 'Выбрать портфели').click();
  await page.getByLabel('Семья', { exact: true }).uncheck();
  await button(page, 'Сохранить').click();
  await expect(page.locator('.home-empty')).toBeVisible();
  await expect(button(page, 'Добавить счёт')).toBeVisible();
  await page.reload();
  await expect(page.locator('.home-empty')).toBeVisible();
  const accounts = page.getByLabel('Показатель', { exact: true });
  await goToSection(page, 'Прогноз');
  await expect(accounts).toBeVisible();
  await expect(accounts).not.toContainText('Семья · Зарплатный');
  await goToSection(page, 'Сводный обзор');
  await button(page, 'Выбрать портфели').click();
  await page.getByLabel('Все активные портфели').check();
  await button(page, 'Сохранить').click();
  await expect(page.locator('.tile-free strong')).toHaveText('300 000 ₽');
  await page.setViewportSize({ width: 1440, height: 900 });
  await goToSection(page, 'Прогноз');
  await expect(accounts).toContainText('Семья · Зарплатный');
  await goToSection(page, 'Сводный обзор');
  await expect(page.locator('.tile-free strong')).toHaveText('300 000 ₽');
  await page.setViewportSize({ width: 390, height: 844 });
  await selectPortfolio(page, 'Личное');
  await button(page, 'Архивировать').click();
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Восстановить')).toBeVisible();
  await expect(button(page, 'Добавить счёт')).toHaveCount(0);
  await button(page, 'Удалить портфель').click();
  await expect(page.getByRole('dialog')).toContainText('Введите название портфеля: Личное');
  await fill(page, 'name', 'Личное');
  await button(page, 'Подтвердить').click();
  await button(page, 'Корзина (1)').click();
  await button(page, 'Восстановить').click();
  await button(page, 'Подтвердить').click();
  const personalLink = page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', { name: /Личное/ });
  await expect(personalLink).toBeVisible();
  await personalLink.click();
  await expect(page.getByRole('heading', { name: 'Личное', exact: true })).toBeVisible();
  await button(page, 'Удалить портфель').click();
  await fill(page, 'name', 'Личное');
  await button(page, 'Подтвердить').click();
  await button(page, 'Корзина (1)').click();
  await button(page, 'Удалить навсегда').click();
  await fill(page, 'name', 'Личное');
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Корзина (1)')).toHaveCount(0);
});

test('shares with a viewer, promotes, demotes and revokes', async ({ page, browser, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  await openPortfolioAccounts(page);
  await button(page, 'Участники').click();
  await button(page, 'Создать приглашение').click();
  const link = await page.getByLabel('Ссылка-приглашение').inputValue();
  await button(page, 'Закрыть').click();
  const guestEmail = uniqueEmail('guest');
  const guest = await browser.newPage();
  try {
    await guest.goto(link);
    await guest.getByRole('button', { name: 'Регистрация по приглашению' }).click();
    await guest.locator('input[name=email]').fill(guestEmail);
    await guest.locator('input[name=password]').fill(uniquePassword());
    await guest.getByRole('button', { name: 'Создать аккаунт и принять приглашение' }).click();
    await selectPortfolio(guest, 'Семья');
    await expect(guest.getByRole('heading', { name: 'Семья' })).toBeVisible();
    await expect(guest.getByRole('link', { name: 'Настройки портфеля', exact: true })).toHaveCount(0);
    const menu = guest.getByRole('navigation');
    await goToSection(guest, 'Прогноз');
    await expect(menu.getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
    await goToSection(guest, 'Сводный обзор');
    await expect(menu.getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
    await page.reload();
    await selectPortfolio(page, 'Семья');
    await button(page, 'Участники').click();
    await page.getByLabel('Роль участника ' + guestEmail).selectOption('MANAGER');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await guest.reload();
    await selectPortfolio(guest, 'Семья');
    await expect(guest.getByRole('link', { name: 'Настройки портфеля', exact: true })).toBeVisible();
    const addCategory = (name) =>
      guest.request.post('/api/portfolios/' + portfolio.id + '/categories', {
        headers: { origin: BASE_URL },
        data: { name },
      });
    expect((await addCategory('Семейный отдых')).ok()).toBe(true);
    await button(page, 'Участники').click();
    await page.getByLabel('Роль участника ' + guestEmail).selectOption('VIEWER');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // У гостя ещё открыт экран управляющего. Сервер уже должен запретить запись.
    expect((await addCategory('Семейные поездки')).status()).toBe(403);
    await guest.reload();
    await selectPortfolio(guest, 'Семья');
    await expect(guest.getByRole('heading', { name: 'Семья' })).toBeVisible();
    await expect(guest.getByRole('link', { name: 'Настройки портфеля', exact: true })).toHaveCount(0);
    const shared = await getPortfolio(guest.request, portfolio.id);
    expect(shared.role).toBe('VIEWER');
    const names = shared.categories.map((category) => category.name);
    expect(names).toContain('Семейный отдых');
    expect(names).not.toContain('Семейные поездки');
    await button(page, 'Участники').click();
    await button(page, 'Отозвать доступ').click();
    await button(page, 'Подтвердить').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await guest.reload();
    await expect(guest.getByText('Пока нет портфелей')).toBeVisible();
  } finally {
    await guest.close();
  }
});

async function chooseCustomColor(page, hex) {
  const swatches = page.getByRole('group', { name: 'Цвет значка' });
  const custom = swatches.getByRole('button', { name: 'Свой цвет', exact: true });
  await custom.click();
  await expect(custom).toHaveAttribute('aria-expanded', 'true');
  const controls = await custom.getAttribute('aria-controls');
  expect(controls).toBeTruthy();
  const panel = page.locator(`[id="${controls}"]`);
  await expect(panel).toBeVisible();
  const hexField = panel.getByLabel(/HEX/i);
  await hexField.fill(hex);
  await hexField.press('Enter');
  await panel.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(custom).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.color').first()).toContainText('Свой цвет · ' + hex.toLowerCase());
}

test('portfolio icon follows the chosen color on creation and editing', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  await page.getByRole('link', { name: 'Создать портфель', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  await fill(page, 'name', 'Поездки');
  const swatches = page.getByRole('group', { name: 'Цвет значка' });
  await expect(swatches.getByRole('button')).toHaveCount(17);
  await expect(page.getByRole('combobox', { name: 'Палитра цветов' })).toHaveValue('popular');
  await chooseCustomColor(page, '#2468ac');
  const search = page.getByRole('searchbox', { name: 'Поиск значков' });
  const category = page.getByLabel('Категория значков');
  const choices = page.locator('.portfolio-icons button');
  await expect(choices).toHaveCount(100);
  await expect(choices.first().locator('svg')).toHaveCSS('width', '28px');
  await expect(choices.first().locator('svg')).toHaveCSS('filter', 'none');
  await expect(page.locator('.color svg')).toHaveCSS('width', '32px');
  await expect(page.locator('.portfolio-icons')).toHaveCount(10);
  await category.selectOption({ label: 'Транспорт' });
  await expect(choices).toHaveCount(10);
  await search.fill('самолет');
  await expect(page.getByText('Значков не найдено')).toBeVisible();
  await button(page, 'Сбросить фильтры').click();
  await search.fill('  САМОЛЁТ  ');
  await search.press('Enter');
  await expect(choices).toHaveCount(1);
  await button(page, 'Путешествия').click();
  await expect(page.locator('.color svg')).toHaveAttribute('stroke', '#2468ac');
  await button(page, 'Сохранить').click();
  const heading = page.getByRole('heading', { name: 'Поездки' });
  await expect(heading.locator('.item-badge')).toHaveCSS('width', '30px');
  await expect(heading.locator('svg')).toHaveCSS('width', '17px');
  await expect(heading.locator('svg')).toHaveAttribute('stroke', '#2468ac');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Настройки портфеля', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Настройки портфеля', exact: true })).toBeVisible();
  await expect(button(page, 'Путешествия')).toHaveAttribute('aria-pressed', 'true');
  await category.selectOption({ label: 'Дом и семья' });
  await search.fill('дети малыш');
  await button(page, 'Ребёнок').click();
  await search.fill('другой запрос');
  await expect(page.locator('.color').first()).toContainText('Ребёнок');
  expect(await page.locator('.portfolio-picker').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await chooseCustomColor(page, '#a24567');
  await button(page, 'Сохранить').click();
  const icon = page.locator('.choices button').filter({ hasText: 'Поездки' }).locator('svg');
  await expect(icon).toHaveAttribute('stroke', '#a24567');
  await page.reload();
  await expect(icon).toHaveAttribute('stroke', '#a24567');
  await expect(icon).toHaveClass(/lucide-baby/);
});
