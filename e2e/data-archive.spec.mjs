import { readFile } from 'node:fs/promises';
import {
  addOperation,
  apiGet,
  apiPost,
  button,
  confirmOperation,
  createTelegramUser,
  expect,
  getPortfolio,
  test,
} from './fixtures.mjs';

test('data archive exports all-time zip and imports it into another account', async ({
  page,
  user,
  portfolio,
  browser,
}) => {
  const salary = portfolio.account('Зарплатный');
  expect(salary).toBeTruthy();
  const operation = await addOperation(user.api, portfolio.id, {
    name: 'Архивная операция',
    kind: 'INCOME',
    amount: '15000',
    date: '2026-12-10',
    done: false,
  });
  await confirmOperation(user.api, portfolio.id, operation.id, {
    date: '2026-12-10',
    amount: '15000',
    accountId: salary.id,
  });

  await page.goto('/settings/data');
  await expect(page.getByRole('heading', { name: 'Архив данных', exact: true })).toBeVisible();
  await expect(page.locator('.screen-path')).toContainText('Архив данных');
  await expect(page.locator('.data-archive .period-trigger').first()).toContainText('За всё время');
  await expect(page.getByRole('heading', { name: 'Экспорт', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Импорт', exact: true })).toBeVisible();

  await button(page, 'Сформировать архив').click();
  const downloadLink = page.getByRole('link', { name: 'Скачать архив', exact: true });
  await expect(downloadLink).toBeVisible({ timeout: 45000 });
  await expect(page.getByText('Архив содержит финансовые данные, не шифруется')).toBeVisible();

  // A ready export is restored after reload.
  await page.reload();
  await expect(page.getByRole('link', { name: 'Скачать архив', exact: true })).toBeVisible({ timeout: 30000 });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Скачать архив', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^mintyflow-data-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.zip$/);
  const archivePath = await download.path();
  expect(archivePath).toBeTruthy();
  const archive = await readFile(archivePath);
  expect(archive.length).toBeGreaterThan(22);
  expect(archive[0]).toBe(0x50);
  expect(archive[1]).toBe(0x4b);

  // Restore on a clean target: a portfolio that still exists under another owner is blocked by the spec,
  // so remove the source portfolio after exporting it.
  const portfolioName = portfolio.portfolio.name;
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/lifecycle`, {
    action: 'TRASH',
    name: portfolioName,
  });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/lifecycle`, {
    action: 'PURGE',
    name: portfolioName,
    confirm: true,
    password: user.password,
  });

  const telegram = await createTelegramUser('archive');
  const targetContext = await browser.newContext();
  await targetContext.addCookies(telegram.cookies);
  const targetPage = await targetContext.newPage();
  try {
    await targetPage.goto('/settings/data');
    await expect(targetPage.getByRole('heading', { name: 'Архив данных', exact: true })).toBeVisible();
    await targetPage.locator('input[type=file]').setInputFiles(archivePath);
    await expect(targetPage.getByText('Выбран файл:')).toBeVisible();
    await button(targetPage, 'Проверить архив').click();

    await expect(targetPage.getByRole('heading', { name: 'Предпросмотр импорта', exact: true })).toBeVisible({
      timeout: 60000,
    });
    await expect(targetPage.locator('.data-archive-portfolio')).toContainText('Семья');
    const keepRadio = targetPage.getByRole('radio', { name: /Сохранить текущие данные/ });
    const replaceRadio = targetPage.getByRole('radio', { name: /Заменить совпадающие записи/ });
    await expect(keepRadio).toBeChecked();
    await replaceRadio.check();
    await expect(targetPage.getByText('Выбрана замена совпадающих записей')).toBeVisible();
    await expect(targetPage.getByText('Затрагиваемые портфели:')).toBeVisible();

    await button(targetPage, 'Подтвердить импорт').click();
    const dialog = targetPage.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Подтвердите импорт архива' })).toBeVisible();
    await expect(
      dialog.getByText('У аккаунта нет пароля: действие подтверждается активной сессией.'),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();

    const job = targetPage.locator('.data-archive-job');
    await expect(job.getByText('Импорт завершён.')).toBeVisible({ timeout: 45000 });
    await expect(job).toContainText('Семья');
    await expect(job).toContainText('Применено');

    // A saved import result is visible after reload.
    await targetPage.reload();
    await expect(targetPage.getByRole('heading', { name: 'Применение архива', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(targetPage.locator('.data-archive-job')).toContainText('Готово');

    const listed = await apiGet(telegram.api, '/api/portfolios');
    const restored = listed.portfolios.find((item) => item.name === 'Семья');
    expect(restored).toBeTruthy();
    const restoredPortfolio = await getPortfolio(telegram.api, restored.id);
    expect(restoredPortfolio.rows.some((row) => row.name === 'Архивная операция')).toBe(true);
  } finally {
    await targetContext.close();
    await telegram.api.dispose();
  }
});
