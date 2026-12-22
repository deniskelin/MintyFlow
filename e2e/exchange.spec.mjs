import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { goToSection, addSeries, applyPeriod, button, expect, openJournalTools, test } from './fixtures.mjs';

test('previews CSV, imports once and round trips all three exports', async ({ page, user, portfolio }) => {
  await addSeries(user.api, portfolio.id, {
    name: 'Аванс',
    kind: 'EXPENSE',
    amount: '25000',
    date: '2027-01-01',
    accountId: '',
    categoryId: '',
    comment: '',
    tags: [],
    schedule: {
      start: '2027-01-01',
      unit: 'WEEK',
      interval: 2,
      weekdays: [5],
      days: [1],
      ordinal: 1,
      weekday: 1,
      offset: 0,
      missing: 'LAST',
      weekend: 'NEXT',
      calendar: 'RU',
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  await applyPeriod(page, page.locator('.ledger-filters .period-trigger'), '2027-07-01', '2027-07-31', 'months');
  const dialog = page.locator('dialog');
  const upload = async (file) => {
    await openJournalTools(page);
    await button(page, 'Импорт').click();
    await dialog.locator('input[type=file]').setInputFiles(file);
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/mapping.png' });
    await button(page, 'Предпросмотр').click();
    await expect(dialog).toContainText('Проверка операций');
  };
  const source = {
    name: 'plans.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Дата;Сумма;Название;Комментарий\r\n15.07.2027;"-1 230,09";"Кафе; июль";"=1+2"\r\n16.07.2027;9900000000000000,01;Взнос;Тест\r\n31.02.2027;50;Ошибка;',
    ),
  };
  await upload(source);
  await expect(dialog).toContainText('Ошибки · 1');
  await expect(dialog).toContainText('−1 230,09 ₽');
  await dialog.locator('.dismiss').click();
  await expect(page.locator('.ledger-row').filter({ hasText: 'Кафе; июль' })).toHaveCount(0);
  await upload(source);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/import.png' });
  await button(page, 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Добавлено операций · 2');
  await dialog.locator('.dismiss').click();
  await expect(page.locator('.ledger-row').filter({ hasText: 'Кафе; июль' })).toHaveCount(1);
  await openJournalTools(page);
  await button(page, 'Экспорт').click();
  await applyPeriod(page, dialog.locator('.file-period .period-trigger'), '2027-07-15', '2027-07-16');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/export.png' });
  const files = {};
  for (const format of ['json', 'csv', 'xlsx']) {
    await page.getByLabel('Формат файла').selectOption(format);
    const event = page.waitForEvent('download');
    await button(page, 'Скачать файл').click();
    const download = await event;
    files[format] = await readFile(await download.path());
    if (process.env.MINTYFLOW_PREVIEW) await download.saveAs('test-results/exchange.' + format);
  }
  const result = JSON.parse(files.json.toString()).operations;
  expect(result).toHaveLength(3);
  expect(result.some((r) => r.amount === '990000000000000001')).toBe(true);
  expect(result.some((r) => r.amount === '-123009' && r.name === 'Кафе; июль')).toBe(true);
  expect(result.some((r) => r.amount === '-2500000' && r.name === 'Аванс')).toBe(true);
  expect(files.csv.toString()).toContain("'=1+2");
  await dialog.locator('.dismiss').click();
  await upload({
    name: 'repeat.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: files.xlsx,
  });
  await expect(dialog).toContainText('Возможные дубликаты · 3');
  await expect(button(page, 'Подтвердить импорт')).toBeDisabled();
  await dialog.locator('.dismiss').click();
  await goToSection(page, 'Счета');
});
