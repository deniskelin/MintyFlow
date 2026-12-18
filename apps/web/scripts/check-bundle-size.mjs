import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assetsDir = join(root, 'dist', 'assets');
const baselinePath = join(root, 'scripts', 'bundle-baseline.json');
const budgetBytes = 20 * 1024;

if (!existsSync(assetsDir)) {
  console.error('Нет каталога dist/assets: сначала выполните vite build.');
  process.exit(1);
}

const totals = { js: 0, css: 0 };
for (const file of readdirSync(assetsDir).sort()) {
  if (!/\.(js|css)$/.test(file)) continue;
  const size = gzipSync(readFileSync(join(assetsDir, file))).length;
  if (file.endsWith('.js')) totals.js += size;
  else totals.css += size;
}
const total = totals.js + totals.css;
const kb = (bytes) => (bytes / 1024).toFixed(1) + ' КБ';

if (process.argv.includes('--update')) {
  writeFileSync(baselinePath, JSON.stringify({ ...totals, total }, null, 2) + '\n');
  console.log(`Бюджет веб-сборки обновлён: всего ${kb(total)} gzip.`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
const allowed = baseline.total + budgetBytes;
console.log(
  `Веб-сборка: JS ${kb(totals.js)}, CSS ${kb(totals.css)}, всего ${kb(total)} gzip; ` +
    `база ${kb(baseline.total)}, допустимый рост ${kb(budgetBytes)}.`,
);
if (total > allowed) {
  console.error(
    `Веб-сборка выросла сверх бюджета: ${kb(total)} > ${kb(allowed)} gzip. ` +
      'Осознанно обновите базовый размер командой `pnpm --filter @mintyflow/web run bundle:baseline` после vite build.',
  );
  process.exit(1);
}
