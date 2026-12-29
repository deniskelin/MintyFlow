import { goToSection, button, expect, test } from './fixtures.mjs';

test('Telegram panel shows link timer, copies the link and shares invitations', async ({
  page,
  context,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');

  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  const timezone = page.locator('.timezone-form select[name=timezone]');
  await expect(timezone).toHaveValue('Europe/Moscow');
  await timezone.selectOption('Asia/Vladivostok');
  await button(page, 'Сохранить часовой пояс').click();
  await expect(page.getByText('Часовой пояс сохранён')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  await expect(timezone).toHaveValue('Asia/Vladivostok');

  await page
    .getByRole('navigation', { name: 'Путь экрана' })
    .getByRole('link', { name: 'Настройки', exact: true })
    .click();
  await expect(page).toHaveURL('/settings');
  await page.getByRole('link', { name: 'Telegram-уведомления', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Telegram-уведомления' })).toBeVisible();
  await expect(page.getByText('Telegram не привязан')).toBeVisible();
  await expect(page.locator('form.tg-card input[name=enabled]')).toBeDisabled();
  await expect(page.locator('form.tg-card select[name=timezone]')).toHaveValue('Asia/Vladivostok');

  await button(page, 'Привязать Telegram').click();
  const timer = page.getByRole('timer');
  await expect(timer).toContainText('Ссылка действует ещё');
  await expect(timer).toContainText(/\d{2}:\d{2}/);
  const botLink = await page.getByRole('link', { name: 'Открыть ссылку привязки' }).getAttribute('href');
  expect(botLink).toMatch(/^https:\/\/t\.me\/mintyflow_test_bot\?start=link_[A-Za-z0-9_-]{20,}$/);
  await button(page, 'Скопировать ссылку').click();
  await expect(page.getByText('Ссылка скопирована')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(botLink);
  await button(page, 'Назад').click();
  await expect(page).toHaveURL('/settings');
  await page.getByRole('link', { name: 'MintyFlow — на главную', exact: true }).click();
  await expect(page).toHaveURL('/');

  await goToSection(page, 'Портфели');
  await expect(page.getByRole('heading', { name: 'Портфели', exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', { name: /Семья/ }).click();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  await button(page, 'Участники').click();
  await button(page, 'Создать приглашение').click();
  const invite = await page.getByLabel('Ссылка-приглашение').inputValue();
  expect(invite).toMatch(/\/#invite=[A-Za-z0-9_-]{43}$/);
  const share = page.getByRole('link', { name: 'Поделиться в Telegram' });
  const href = await share.getAttribute('href');
  const url = new URL(href);
  expect(url.origin + url.pathname).toBe('https://t.me/share/url');
  expect(url.searchParams.get('url')).toBe(invite);
  expect(url.searchParams.get('text')).toBe('Приглашение в MintyFlow');
  await expect(share).toHaveAttribute('target', '_blank');
});
