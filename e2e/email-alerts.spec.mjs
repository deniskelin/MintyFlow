import { button, expect, test } from './fixtures.mjs';
test('email preferences on mobile', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  let events = [],
    verified = false,
    requested = false;
  await page.route('**/api/email-alerts', async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action === 'request') requested = true;
    if (body?.action === 'save') {
      if (!verified) expect(body.code).toBe('12345678');
      events = body.events;
      verified = events.length > 0;
    }
    await route.fulfill({ json: { available: true, verified, events } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await button(page, 'Аккаунт').click();
  await page.locator('.mail-alerts summary').click();
  await page.locator('.mail-alerts').getByLabel('Скоро платёж').check();
  await button(page, 'Получить код на почту').click();
  await expect(page.getByText(/Код отправлен на почту/)).toBeVisible();
  expect(requested).toBeTruthy();
  await page.getByLabel('Код из письма').fill('12345678');
  await button(page, 'Сохранить подписку').click();
  await expect(button(page, 'Отключить письма')).toBeVisible();
  expect(events).toEqual(['upcoming']);
  expect(await page.locator('.mail-alerts').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await button(page, 'Отключить письма').click();
  await expect(page.getByText('Письма отключены.')).toBeVisible();
  expect(events).toEqual([]);
});
