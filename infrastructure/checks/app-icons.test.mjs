import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ICON_FILES,
  readReference,
  validateAppIcons,
  validateReference,
} from '../../apps/web/scripts/generate-app-icons.mjs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('palette schema, labels, themes, icon reference, icon files and docs table stay in sync', () => {
  const reference = readReference();
  assert.deepEqual(validateReference(reference), []);
  const schemaSource = read('packages/contracts/src/settings.ts');
  const schemaBlock = schemaSource.match(/export const paletteIdSchema = z\.enum\(\[([\s\S]*?)\]\);/);
  assert.ok(schemaBlock, 'Не найден paletteIdSchema в settings.ts');
  const ids = [...schemaBlock[1].matchAll(/'([a-z]+)'/g)].map((match) => match[1]);
  assert.deepEqual(ids, Object.keys(reference));

  const labelsSource = read('apps/web/src/dashboard-ru.ts');
  const labelsBlock = labelsSource.match(/palettes:\s*\{([\s\S]*?)\n {2}\},/);
  assert.ok(labelsBlock, 'Не найден словарь palettes в dashboard-ru.ts');
  const labels = Object.fromEntries(
    [...labelsBlock[1].matchAll(/([a-z]+): '([^']+)'/g)].map((match) => [match[1], match[2]]),
  );
  assert.deepEqual(Object.keys(labels), ids);

  const themeSource = read('apps/web/src/theme.ts');
  const themeBlock = themeSource.match(/export const themes[\s\S]*?= \{([\s\S]*?)\n\};/);
  assert.ok(themeBlock, 'Не найден объект themes в theme.ts');
  const themeIds = [...themeBlock[1].matchAll(/^ {2}([a-z]+): \{/gm)].map((match) => match[1]);
  assert.deepEqual(themeIds, ids);

  const doc = read('docs/design/app-icons.md');
  assert.ok(doc.includes(`${ids.length} палитр × 2 темы`), 'Устаревшее число палитр в app-icons.md');
  const expectedRows = ids.flatMap((id) =>
    [
      ['light', 'Светлая'],
      ['dark', 'Тёмная'],
    ].map(([theme, themeLabel]) => {
      const colors = reference[id][theme];
      return `| ${labels[id]} | ${themeLabel} | \`${colors.background}\` | \`${colors.foreground}\` | \`${colors.accent}\` |`;
    }),
  );
  const section = doc.match(/## Эталонные цвета\n([\s\S]*?)\nГеометрия знака:/);
  assert.ok(section, 'Не найдена таблица эталонных цветов в app-icons.md');
  const rows = section[1]
    .split(/\r?\n/)
    .filter((line) => line.startsWith('| ') && !line.startsWith('| ---') && !line.includes('| Палитра |'));
  assert.deepEqual(rows, expectedRows);
});

test('app icon files cover every palette, theme and size with expected colors', () => {
  assert.equal(ICON_FILES.length, 27);
  assert.deepEqual(validateAppIcons(), []);
});
