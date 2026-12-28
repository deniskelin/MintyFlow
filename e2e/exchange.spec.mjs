import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import {
  addOperation,
  addSeries,
  apiGet,
  apiPost,
  applyPeriod,
  button,
  expect,
  goToSection,
  openJournalTools,
  test,
} from './fixtures.mjs';

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return ~value >>> 0;
}
function xmlEscape(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function makeXlsx(rows) {
  const sheet = rows
    .map(
      (row, rowIndex) =>
        '<row r="' +
        (rowIndex + 1) +
        '">' +
        row
          .map((value, column) => {
            const ref = String.fromCharCode(65 + column) + (rowIndex + 1);
            return (
              '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(value) + '</t></is></c>'
            );
          })
          .join('') +
        '</row>',
    )
    .join('');
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const link = (type, target) =>
    '<Relationships xmlns="' +
    pkg +
    '"><Relationship Id="rId1" Type="' +
    rel +
    '/' +
    type +
    '" Target="' +
    target +
    '"/></Relationships>';
  const files = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': link('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml':
      '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="Выписка" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': link('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + main + '"><sheetData>' + sheet + '</sheetData></worksheet>',
  };
  const local = [];
  const central = [];
  let offset = 0;
  let centralSize = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(33, 12);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    head.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    local.push(head, name, data);
    central.push(entry, name);
    offset += 30 + name.length + data.length;
    centralSize += 46 + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

async function openImportDialog(page) {
  await openJournalTools(page);
  await button(page, 'Импорт').click();
  const dialog = page.locator('dialog');
  await expect(dialog.locator('input[type=file]')).toBeVisible();
  return dialog;
}
async function previewFile(dialog, file) {
  await dialog.locator('input[type=file]').setInputFiles(file);
  await button(dialog.page(), 'Предпросмотр').click();
  await expect(dialog).toContainText('Проверка операций');
}
const csv = (lines) => ({
  name: 'statement.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from('\ufeff' + lines.join('\r\n') + '\r\n', 'utf8'),
});
async function exportRows(user, portfolioId, from, to) {
  return await apiPost(user.api, '/api/portfolios/exchange/export', {
    from,
    to,
    portfolios: [portfolioId],
  });
}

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
  await goToSection(page, 'Портфели');
});

test('confirms a CSV statement row on another date and amount, cancels safely and keeps analytics consistent', async ({
  page,
  user,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const category = portfolio.category('Дача');
  const plan = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '900',
    date: '2027-07-05',
    accountId: account.id,
    categoryId: category.id,
    tags: ['Дом'],
  });
  const file = csv(['Дата;Сумма;Название;Счёт;Статус', '06.07.2027;-950;Интернет;Зарплатный;Выполнена']);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  let dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Подтверждение плана');
  await expect(dialog).toContainText('Почему совпало');
  await expect(dialog).toContainText('Остаток плана');
  await expect(dialog).toContainText('05.07.2027');
  await expect(dialog).toContainText('06.07.2027');
  await expect(dialog).toContainText('950 ₽');
  await expect(dialog).toContainText('900 ₽');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
  await dialog.locator('.dismiss').click();
  let history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.find((item) => item.id === plan.id)).toMatchObject({ closed: false, payments: [] });
  dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Подтверждено планов · 1');
  await dialog.locator('.dismiss').click();
  history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  const confirmed = history.find((item) => item.id === plan.id);
  expect(confirmed).toMatchObject({ closed: true, amount: '90000', planned: '2027-07-05', due: '2027-07-05' });
  expect(confirmed.payments).toHaveLength(1);
  expect(confirmed.payments[0]).toMatchObject({ date: '2027-07-06', amount: '95000', accountId: account.id });
  dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Уже учтено');
  await expect(dialog).toContainText('Возможные дубликаты · 1');
  await expect(button(dialog.page(), 'Подтвердить импорт')).toBeDisabled();
  await dialog.locator('.dismiss').click();
  await goToSection(page, 'Аналитика');
  await applyPeriod(page, page.locator('.analytics-period .period-trigger'), '2027-07-01', '2027-07-31');
  await page.getByRole('combobox', { name: 'Раздел аналитики' }).selectOption('plan');
  const comparison = page.locator('.comparison').filter({ hasText: 'Интернет' });
  await comparison.locator('summary').click();
  await expect(comparison).toContainText('900 ₽');
  await expect(comparison).toContainText('950 ₽');
  await expect(comparison).toContainText('−50 ₽');
  await expect(comparison).toContainText('105,56%');
  await expect(comparison).toContainText('Сдвиг даты, дн. · 1');
});

test('imports XLSX with partial and final plan confirmations', async ({ page, user, portfolio }) => {
  const account = portfolio.account('Зарплатный');
  const internet = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '900',
    date: '2027-08-05',
    accountId: account.id,
  });
  const phone = await addOperation(user.api, portfolio.id, {
    name: 'Телефон',
    kind: 'EXPENSE',
    amount: '900',
    date: '2027-08-15',
    accountId: account.id,
  });
  const workbook = makeXlsx([
    ['Дата', 'Сумма', 'Название', 'Счёт', 'Статус'],
    ['06.08.2027', '-700', 'Интернет', 'Зарплатный', 'Выполнена'],
    ['16.08.2027', '-700', 'Телефон', 'Зарплатный', 'Выполнена'],
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const dialog = await openImportDialog(page);
  await previewFile(dialog, {
    name: 'statement.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: workbook,
  });
  await expect(dialog).toContainText('Подтверждение плана');
  await expect(dialog).toContainText('Частично');
  await expect(dialog).toContainText('Завершить с фактом');
  const internetRow = dialog.locator('.import-row').filter({ hasText: 'Интернет' });
  const phoneRow = dialog.locator('.import-row').filter({ hasText: 'Телефон' });
  await expect(internetRow.getByRole('radio', { name: /Частично/ })).toBeChecked();
  await phoneRow.getByRole('radio', { name: /Завершить с фактом/ }).check();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Подтверждено планов · 2');
  await dialog.locator('.dismiss').click();
  const history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.find((item) => item.id === internet.id)).toMatchObject({
    closed: false,
    amount: '90000',
    planned: '2027-08-05',
    due: '2027-08-05',
  });
  expect(history.find((item) => item.id === internet.id).payments).toEqual([
    expect.objectContaining({ date: '2027-08-06', amount: '70000' }),
  ]);
  expect(history.find((item) => item.id === phone.id)).toMatchObject({
    closed: true,
    amount: '90000',
    planned: '2027-08-15',
    due: '2027-08-15',
  });
  expect(history.find((item) => item.id === phone.id).payments).toEqual([
    expect.objectContaining({ date: '2027-08-16', amount: '70000' }),
  ]);
  const exported = await exportRows(user, portfolio.id, '2027-08-01', '2027-08-31');
  expect(
    exported
      .filter((item) => item.operationId === internet.id)
      .map((item) => [item.date, item.amount, item.actual]),
  ).toEqual([
    ['2027-08-05', '-20000', false],
    ['2027-08-06', '-70000', true],
  ]);
  expect(
    exported.filter((item) => item.operationId === phone.id).map((item) => [item.date, item.amount, item.actual]),
  ).toEqual([['2027-08-16', '-70000', true]]);
});

test('shows ambiguous plan variants from CSV and confirms only the chosen plan', async ({
  page,
  user,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const first = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '900',
    date: '2027-09-05',
    accountId: account.id,
  });
  const second = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '900',
    date: '2027-09-06',
    accountId: account.id,
  });
  const file = csv(['Дата;Сумма;Название;Счёт;Статус', '06.09.2027;-950;Интернет;Зарплатный;Выполнена']);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Найдено несколько похожих планов');
  await expect(dialog).toContainText('05.09.2027');
  await expect(dialog).toContainText('06.09.2027');
  await expect(button(dialog.page(), 'Подтвердить импорт')).toBeDisabled();
  const row = dialog.locator('.import-row').filter({ hasText: 'Интернет' });
  await row.getByRole('radio', { name: /05\.09\.2027/ }).check();
  await expect(button(dialog.page(), 'Подтвердить импорт')).toBeEnabled();
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Подтверждено планов · 1');
  await dialog.locator('.dismiss').click();
  const history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.find((item) => item.id === first.id)).toMatchObject({ closed: true });
  expect(history.find((item) => item.id === first.id).payments).toHaveLength(1);
  expect(history.find((item) => item.id === second.id)).toMatchObject({ closed: false, payments: [] });
});

test('keeps two identical purchases from CSV and does not add a third on repeat', async ({
  page,
  user,
  portfolio,
}) => {
  const lines = [
    'Дата;Сумма;Название;Счёт;Статус',
    '10.10.2027;-500;Кофе;Зарплатный;Выполнена',
    '10.10.2027;-500;Кофе;Зарплатный;Выполнена',
  ];
  const file = csv(lines);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  let dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Возможные дубликаты · 1');
  const rows = dialog.locator('.import-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByRole('checkbox')).not.toBeChecked();
  await rows.nth(1).getByRole('checkbox').check();
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Добавлено операций · 2');
  await dialog.locator('.dismiss').click();
  let history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.filter((item) => item.name === 'Кофе')).toHaveLength(2);
  dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Уже учтено');
  await expect(dialog).toContainText('Возможные дубликаты · 2');
  await expect(button(dialog.page(), 'Подтвердить импорт')).toBeDisabled();
  await dialog.locator('.dismiss').click();
  history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.filter((item) => item.name === 'Кофе')).toHaveLength(2);
});

test('marks rows for review when the plan changes between preview and confirmation', async ({
  page,
  user,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const plan = await addOperation(user.api, portfolio.id, {
    name: 'Аренда',
    kind: 'EXPENSE',
    amount: '900',
    date: '2027-11-05',
    accountId: account.id,
  });
  const file = csv(['Дата;Сумма;Название;Счёт;Статус', '06.11.2027;-900;Аренда;Зарплатный;Выполнена']);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Подтверждение плана');
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/operations/${plan.id}/cancel`, {
    expectedPaid: '0',
  });
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Журнал или план изменились');
  await expect(dialog).toContainText('Строка изменилась — проверьте её заново');
  let history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.find((item) => item.id === plan.id)).toMatchObject({ cancelled: true, payments: [] });
  expect(history.filter((item) => item.name === 'Аренда')).toHaveLength(1);
  await button(dialog.page(), 'Проверить снова').click();
  await expect(dialog).toContainText('Новая операция');
  await expect(dialog).not.toContainText('Журнал или план изменились');
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Добавлено операций · 1');
  await dialog.locator('.dismiss').click();
  history = await apiGet(user.api, `/api/portfolios/${portfolio.id}/operations/history`);
  expect(history.find((item) => item.id === plan.id)).toMatchObject({ cancelled: true, payments: [] });
  expect(history.filter((item) => item.name === 'Аренда')).toHaveLength(2);
});

test('saves a statement profile, previews repeats and warns on uncertain input', async ({ page, portfolio }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  let dialog = await openImportDialog(page);
  const statement = csv(['День;Итого;Название', '25.10.2027;-500;Кофе']);
  const upload = async (file) => {
    const input = dialog.locator('input[type=file]');
    await expect(input).toBeEnabled();
    await input.setInputFiles(file);
  };
  await upload(statement);
  await dialog.getByLabel('Дата', { exact: true }).selectOption('0');
  await dialog.getByLabel('Сумма', { exact: true }).selectOption('1');
  await dialog.getByLabel('Счёт по умолчанию').selectOption({ label: 'Зарплатный' });
  await dialog.getByLabel('Если статус не задан').selectOption('true');
  await dialog.getByLabel('Название профиля').fill('Карта');
  await button(page, 'Сохранить профиль').press('Enter');
  await expect(dialog).toContainText('Профиль сохранён');
  await button(page, 'Предпросмотр').click();
  await button(page, 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Добавлено операций · 1');
  await dialog.locator('.dismiss').click();
  dialog = await openImportDialog(page);
  await upload(statement);
  const review = dialog.getByRole('heading', { name: 'Проверка операций' });
  await expect(review).toBeFocused();
  await expect(review).toHaveAccessibleDescription('Применён профиль · Карта');
  await expect(dialog).toContainText('Уже учтено');
  await expect(button(page, 'Подтвердить импорт')).toBeDisabled();
  await button(page, 'К настройкам').press('Enter');
  await expect(dialog.locator('input[type=file]')).toBeFocused();
  await expect(dialog.getByLabel('Если статус не задан')).toHaveValue('true');
  await expect(dialog.getByLabel('Счёт по умолчанию')).toHaveValue(portfolio.account('Зарплатный').id);
  await upload(csv(['День;Итого;Название', '02.03.2027;-500;Кофе']));
  await expect(dialog).toContainText('Проверьте формат даты');
  await upload(csv(['Итого;День;Название', '-500;25.10.2027;Кофе']));
  await expect(dialog).toContainText('Проверьте столбцы вручную');
  await expect(button(page, 'Предпросмотр')).toBeDisabled();
});

test('keeps the first operation when explicitly applying a headerless profile', async ({ page, portfolio }) => {
  await page.goto('/');
  await goToSection(page, 'Операции');
  const dialog = await openImportDialog(page);
  const input = dialog.locator('input[type=file]');
  await input.setInputFiles(csv(['25.10.2027;-500']));
  await dialog.getByLabel('Первая строка содержит заголовки').uncheck();
  await dialog.getByLabel('Дата', { exact: true }).selectOption('0');
  await dialog.getByLabel('Сумма', { exact: true }).selectOption('1');
  await dialog.getByLabel('Счёт по умолчанию').selectOption(portfolio.account('Зарплатный').id);
  await dialog.getByLabel('Название профиля').fill('Без заголовков');
  await button(page, 'Сохранить профиль').click();
  await expect(dialog).toContainText('Профиль сохранён');
  await input.setInputFiles(csv(['26.10.2027;-550']));
  await dialog.getByLabel('Профиль импорта', { exact: true }).selectOption({ label: 'Без заголовков' });
  await expect(dialog.getByLabel('Первая строка содержит заголовки')).not.toBeChecked();
  await button(page, 'Предпросмотр').click();
  await expect(dialog.locator('.import-row')).toHaveCount(1);
});
