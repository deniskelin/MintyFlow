import { request } from '@playwright/test';
import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import { apiPost, button, expect, fill, fillDate, goToSection, test } from './fixtures.mjs';

async function inviteManager(ownerApi, portfolioId) {
  const invite = await apiPost(ownerApi, `/api/portfolios/${portfolioId}/invitations`, { role: 'MANAGER' });
  const client = await request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { origin: BASE_URL },
  });
  const email = uniqueEmail('payer');
  const password = uniquePassword();
  const response = await client.post('/api/auth/register', { data: { email, password, invite: invite.token } });
  if (!response.ok()) throw new Error(`Не удалось пригласить участника: ${response.status()}`);
  const body = await response.json();
  return { email, id: body.user.id, api: client };
}

test('назначает ответственного, показывает его в журнале и календаре, фильтрует мои платежи на телефоне', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  const manager = await inviteManager(user.api, portfolio.id);
  try {
    await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    await page.goto('/');
    await goToSection(page, 'Портфели');
    await goToSection(page, 'Операции');

    await page.locator('.ledger .add-op').click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByText('Дополнительные параметры', { exact: true }).click();
    await fill(page, 'name', 'Коммуналка');
    await fill(page, 'amount', '6000');
    await fillDate(page, 'date', '2026-12-20');
    await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
    await expect(page.locator('.operation-form label').filter({ hasText: 'Кто оплатит' })).toBeVisible();
    await page.locator('select[name=payerId]').selectOption({ label: manager.email });
    await expect(page.getByText('Ответственный получит напоминание об оплате')).toBeVisible();
    await button(page, 'Сохранить').click();
    await expect(dialog).toHaveCount(0);

    const row = page.locator('.ledger-row').filter({ hasText: 'Коммуналка' });
    await expect(row).toContainText('Ответственный: ' + manager.email);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await button(page, 'Мои платежи').click();
    await expect(row).toHaveCount(0);

    // Второй участник видит назначенный на него платёж в фильтре «Мои платежи» на телефоне.
    const memberPage = await browser.newPage({
      storageState: await manager.api.storageState(),
      viewport: { width: 390, height: 844 },
    });
    try {
      await memberPage.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
      await memberPage.goto('/');
      const skip = button(memberPage, 'Пропустить');
      if (await skip.isVisible().catch(() => false)) await skip.click();
      await goToSection(memberPage, 'Операции');
      const memberRow = memberPage.locator('.ledger-row').filter({ hasText: 'Коммуналка' });
      await button(memberPage, 'Мои платежи').click();
      await expect(memberRow).toHaveCount(1);
      await expect(memberRow).toContainText('Ответственный: ' + manager.email);
      await expect(memberRow).toContainText('6 000 ₽');
    } finally {
      await memberPage.close();
    }

    await button(page, 'Все').click();
    await expect(row).toHaveCount(1);

    // Владелец меняет ответственного в форме планового расхода на себя.
    await row.click();
    await page.locator('select[name=planPayerId]').selectOption({ label: user.email });
    await button(page, 'Сохранить ответственного').click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('Ответственный: ' + user.email);

    await button(page, 'Мои платежи').click();
    await expect(row).toHaveCount(1);

    // Частичная оплата 2 000 ₽ из 6 000 ₽ оставляет в «Моих платежах» 4 000 ₽.
    await row.click();
    await fill(page, 'amount', '2000');
    await page.locator('select[name=remainder]').selectOption('KEEP');
    await button(page, 'Подтвердить выполнение').click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Частично');
    await expect(row).toContainText('4 000 ₽');
    await expect(row).toContainText('Ответственный: ' + user.email);

    await goToSection(page, 'Прогноз');
    await page.locator('.cal-grid [data-date="2026-12-20"] .cal-pick').click();
    const panel = page.locator('.cal-panel');
    await expect(panel).toContainText('Коммуналка');
    await expect(panel).toContainText('Ответственный: ' + user.email);
    await expect(panel).toContainText('4 000 ₽');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    await manager.api.dispose();
  }
});
