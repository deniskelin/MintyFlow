import { Buffer } from 'node:buffer';
import { apiGet, apiPost, button, expect, goToSection, openJournalTools, test } from './fixtures.mjs';

const csv = (lines) => ({
  name: 'statement.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from('\ufeff' + lines.join('\r\n') + '\r\n', 'utf8'),
});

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

async function openRulesDialog(page) {
  await openJournalTools(page);
  await button(page, 'Правила импорта').click();
  const dialog = page.locator('dialog');
  await expect(dialog.getByRole('heading', { name: 'Правила импорта', exact: true })).toBeVisible();
  return dialog;
}

async function exportRows(user, portfolioId, from, to) {
  return await apiPost(user.api, '/api/portfolios/exchange/export', {
    from,
    to,
    portfolios: [portfolioId],
  });
}

test('refines, toggles, reorders and applies import rules with manual protection', async ({
  page,
  user,
  portfolio,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');

  let dialog = await openRulesDialog(page);
  await button(dialog, 'Новое правило').click();
  await dialog.getByRole('combobox', { name: 'Вид операции', exact: true }).selectOption('EXPENSE');
  await dialog.getByLabel('Фрагмент описания').fill('Метро');
  await dialog.getByRole('combobox', { name: 'Категория', exact: true }).selectOption({ label: 'Транспорт' });
  await dialog.getByLabel('Теги через запятую').fill('Поездки');
  await button(dialog, 'Сохранить правило').click();
  await expect(dialog.locator('.rule-item')).toHaveCount(1);
  await expect(dialog.locator('.rule-item')).toContainText('Транспорт');
  await expect(dialog.locator('.rule-item')).toContainText('Поездки');

  await button(dialog, 'Новое правило').click();
  await dialog.getByLabel('Фрагмент описания').fill('москва');
  await dialog.getByRole('combobox', { name: 'Категория', exact: true }).selectOption({ label: 'Дача' });
  await dialog.getByLabel('Теги через запятую').fill('Город');
  await button(dialog, 'Сохранить правило').click();
  await expect(dialog.locator('.rule-item')).toHaveCount(2);
  await expect(dialog.locator('.rule-item').nth(1)).toContainText('Пересекается с правилом');
  await expect(dialog.locator('.rule-item').nth(1)).toContainText('«Метро»');

  await dialog.getByRole('button', { name: 'Выключить: москва', exact: true }).click();
  await expect(dialog.locator('.rule-item').nth(1)).toContainText('Выключено');
  await dialog.getByRole('button', { name: 'Включить: москва', exact: true }).click();
  await expect(dialog.locator('.rule-item').nth(1)).not.toContainText('Выключено');

  await dialog.getByRole('button', { name: 'Поднять правило: москва', exact: true }).click();
  await expect(dialog.locator('.rule-item').first()).toContainText('москва');
  await dialog.getByRole('button', { name: 'Поднять правило: Метро', exact: true }).click();
  await expect(dialog.locator('.rule-item').first()).toContainText('Метро');

  await dialog.getByRole('button', { name: 'Изменить правило: Метро', exact: true }).click();
  await dialog.getByLabel('Фрагмент описания').fill('метро москва');
  await button(dialog, 'Сохранить правило').click();
  await expect(dialog.locator('.rule-item').first()).toContainText('метро москва');
  await dialog.getByRole('button', { name: 'Удалить правило: москва', exact: true }).click();
  await expect(dialog.locator('.rule-item')).toHaveCount(1);
  await dialog.locator('.dismiss').click();

  const file = csv([
    'Дата;Сумма;Название;Счёт;Статус',
    '05.07.2027;-100;МЕТРО Москва;Зарплатный;Выполнена',
    '06.07.2027;-200;метро  Москва;Зарплатный;Выполнена',
    '07.07.2027;-300;Метро Маркет;Зарплатный;Выполнена',
  ]);
  dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  const first = dialog.getByRole('group', { name: 'Строка 2', exact: true });
  const second = dialog.getByRole('group', { name: 'Строка 3', exact: true });
  const third = dialog.getByRole('group', { name: 'Строка 4', exact: true });
  await expect(first).toContainText('Сработало правило');
  await expect(first).toContainText('метро москва');
  await expect(second).toContainText('Сработало правило');
  await expect(third).not.toContainText('Сработало правило');
  await expect(first.getByLabel(/^Категория:/)).toHaveValue(
    await apiGet(user.api, `/api/portfolios/${portfolio.id}/import-rules`).then((rules) => rules[0].categoryId),
  );
  await expect(first).toContainText('До');
  await expect(first).toContainText('После');

  await first.getByLabel(/^Категория:/).selectOption({ label: 'Дача' });
  await first.getByLabel(/^Теги:/).fill('Поездки, Ручной');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Добавлено операций · 3');
  await dialog.locator('.dismiss').click();

  const exported = await exportRows(user, portfolio.id, '2027-07-01', '2027-07-31');
  const byName = new Map(exported.map((item) => [item.name, item]));
  expect(byName.get('МЕТРО Москва')).toMatchObject({
    date: '2027-07-05',
    amount: '-10000',
    account: 'Зарплатный',
    category: 'Дача',
    tags: ['Поездки', 'Ручной'],
  });
  expect(byName.get('метро  Москва')).toMatchObject({
    date: '2027-07-06',
    amount: '-20000',
    category: 'Транспорт',
    tags: ['Поездки'],
  });
  expect(byName.get('Метро Маркет')).toMatchObject({ amount: '-30000', category: '', tags: [] });

  dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  await expect(dialog).toContainText('Уже учтено');
  await expect(dialog).toContainText('Возможные дубликаты · 3');
  await expect(button(dialog.page(), 'Подтвердить импорт')).toBeDisabled();
  await dialog.locator('.dismiss').click();
  expect(await exportRows(user, portfolio.id, '2027-07-01', '2027-07-31')).toHaveLength(3);
});

test('applies the same rules to an XLSX preview and import', async ({ page, user, portfolio }) => {
  const transport = portfolio.category('Транспорт');
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/import-rules`, {
    kind: 'EXPENSE',
    description: 'метро москва',
    categoryId: transport.id,
    tags: ['Поездки'],
  });
  const workbook = makeXlsx([
    ['Дата', 'Сумма', 'Название', 'Счёт', 'Статус'],
    ['05.07.2027', '-100', 'МЕТРО Москва', 'Зарплатный', 'Выполнена'],
    ['06.07.2027', '-200', 'Метро Маркет', 'Зарплатный', 'Выполнена'],
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const dialog = await openImportDialog(page);
  await previewFile(dialog, {
    name: 'statement.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: workbook,
  });
  const first = dialog.getByRole('group', { name: 'Строка 2', exact: true });
  const second = dialog.getByRole('group', { name: 'Строка 3', exact: true });
  await expect(first).toContainText('Сработало правило');
  await expect(first.getByLabel(/^Категория:/)).toHaveValue(transport.id);
  await expect(second).not.toContainText('Сработало правило');
  await expect(second.getByLabel(/^Категория:/)).toHaveValue('');
  await button(dialog.page(), 'Подтвердить импорт').click();
  await expect(dialog).toContainText('Добавлено операций · 2');
  await dialog.locator('.dismiss').click();
  const exported = await exportRows(user, portfolio.id, '2027-07-01', '2027-07-31');
  const byName = new Map(exported.map((item) => [item.name, item]));
  expect(byName.get('МЕТРО Москва')).toMatchObject({
    amount: '-10000',
    category: 'Транспорт',
    tags: ['Поездки'],
  });
  expect(byName.get('Метро Маркет')).toMatchObject({ amount: '-20000', category: '', tags: [] });
});

test('offers to save a rule only after explicit consent and keeps changes on decline', async ({
  page,
  user,
  portfolio,
}) => {
  const file = csv([
    'Дата;Сумма;Название;Счёт;Статус',
    '05.07.2027;-100;Кофе Утро;Зарплатный;Выполнена',
    '06.07.2027;-200;Кофе Вечер;Зарплатный;Выполнена',
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  let dialog = await openImportDialog(page);
  await previewFile(dialog, file);
  const first = dialog.locator('.import-row').filter({ hasText: 'Кофе Утро' });
  const second = dialog.locator('.import-row').filter({ hasText: 'Кофе Вечер' });
  await first.getByLabel(/^Категория:/).selectOption({ label: 'Дача' });
  await second.getByLabel(/^Категория:/).selectOption({ label: 'Дача' });
  await expect(dialog).toContainText('Сохранить правило импорта?');
  await expect(dialog).toContainText('Совпадений в файле: 2');
  await expect(dialog).toContainText('Примеры до и после');
  await expect(dialog).toContainText('Кофе Утро');
  await expect(dialog).toContainText('Кофе Вечер');
  expect(await apiGet(user.api, `/api/portfolios/${portfolio.id}/import-rules`)).toEqual([]);
  await button(dialog.page(), 'Не сохранять').click();
  await expect(dialog).not.toContainText('Сохранить правило импорта?');
  expect(await apiGet(user.api, `/api/portfolios/${portfolio.id}/import-rules`)).toEqual([]);
  expect(await exportRows(user, portfolio.id, '2027-07-01', '2027-07-31')).toEqual([]);

  await button(dialog.page(), 'К настройкам').click();
  await button(dialog.page(), 'Предпросмотр').click();
  await expect(dialog).toContainText('Проверка операций');
  const againFirst = dialog.locator('.import-row').filter({ hasText: 'Кофе Утро' });
  const againSecond = dialog.locator('.import-row').filter({ hasText: 'Кофе Вечер' });
  await againFirst.getByLabel(/^Категория:/).selectOption({ label: 'Дача' });
  await againSecond.getByLabel(/^Категория:/).selectOption({ label: 'Дача' });
  await expect(dialog).toContainText('Сохранить правило импорта?');
  await button(dialog.page(), 'Сохранить правило').click();
  await expect(dialog).toContainText('Правило сохранено');
  const rules = await apiGet(user.api, `/api/portfolios/${portfolio.id}/import-rules`);
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatchObject({
    kind: 'EXPENSE',
    description: 'кофе',
    categoryId: portfolio.category('Дача').id,
    tags: [],
    enabled: true,
  });
  expect(await exportRows(user, portfolio.id, '2027-07-01', '2027-07-31')).toEqual([]);
  await dialog.locator('.dismiss').click();
});
