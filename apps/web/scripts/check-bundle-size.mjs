import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// Лимиты в КиБ gzip меняются командой bundle:update или при пересмотре бюджета.
export const limits = { initial: 375, deferred: 322, total: 695 };
// Допуск перерасхода в КиБ gzip: в его пределах сборка предупреждает, но не падает.
export const tolerance = { initial: 4, deferred: 4, total: 8 };

const labels = { initial: 'Начальная загрузка', deferred: 'Отложенные модули', total: 'Вся сборка' };
const docRow = /^(\|\s*Лимиты[^|\n]*\|\s*—\s*\|\s*)(\d+)(\s*\|\s*)(\d+)(\s*\|\s*)(\d+)(\s*\|)/gm;

function initialFiles(manifest, files) {
  const initial = new Set();
  const visited = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error('Нет записи Vite для ' + key);
    initial.add(chunk.file);
    for (const css of chunk.css ?? []) initial.add(css);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  visit('index.html');
  for (const name of initial) if (!files.has(name)) throw new Error('Нет файла ' + name);
  return initial;
}

export function measure(manifest, files) {
  const initial = initialFiles(manifest, files);
  const bytes = { initialJs: 0, initial: 0, deferred: 0, total: 0 };
  for (const [name, size] of files) {
    bytes[initial.has(name) ? 'initial' : 'deferred'] += size;
    if (initial.has(name) && name.endsWith('.js')) bytes.initialJs += size;
    bytes.total += size;
  }
  return bytes;
}

export function exceeded(bytes, budgets = limits) {
  return Object.keys(budgets).filter((key) => bytes[key] > budgets[key] * 1024);
}

export function toleratedLimits(base = limits, slack = tolerance) {
  return Object.fromEntries(Object.keys(base).map((key) => [key, base[key] + slack[key]]));
}

export function nextLimits(bytes, current = limits) {
  return Object.fromEntries(
    Object.keys(current).map((key) => {
      const required = Math.ceil((bytes[key] + 1024) / 1024);
      return [key, Math.max(current[key], required)];
    }),
  );
}

export function updateSourceLimits(source, next) {
  const pattern = /export const limits = \{ initial: \d+, deferred: \d+, total: \d+ \};/;
  const matches = source.match(new RegExp(pattern.source, 'g')) ?? [];
  if (matches.length !== 1)
    throw new Error('Ожидалась одна строка limits в check-bundle-size.mjs, найдено ' + matches.length);
  const line = `export const limits = { initial: ${next.initial}, deferred: ${next.deferred}, total: ${next.total} };`;
  return source.replace(pattern, line);
}

export function updateDocumentLimits(markdown, next) {
  const rows = [...markdown.matchAll(docRow)];
  if (rows.length !== 1) {
    throw new Error('В docs/guides/development.md должна быть ровно одна строка «Лимиты…», найдено ' + rows.length);
  }
  const row = rows[0];
  const updated = `${row[1]}${next.initial}${row[3]}${next.deferred}${row[5]}${next.total}${row[7]}`;
  return markdown.slice(0, row.index) + updated + markdown.slice(row.index + row[0].length);
}

export function largestChunks(manifest, files, scope = 'deferred', count = 8) {
  const initial = initialFiles(manifest, files);
  return [...files]
    .filter(([name]) => scope === 'total' || (scope === 'initial') === initial.has(name))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, count)
    .map(([file, bytes]) => ({ file, bytes }));
}

export function budgetSummary(label, used, limitKib) {
  const limit = limitKib * 1024;
  const delta = limit - used;
  const balance = delta < 0 ? 'перерасход ' + -delta : 'запас ' + delta;
  return `${label}: ${used} / ${limit} Б gzip (${(used / 1024).toFixed(1)} / ${limitKib} КиБ, ${balance} Б)`;
}

function readDist() {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  if (!existsSync(join(dist, '.vite/manifest.json'))) {
    throw new Error(
      'Нет ' +
        join(dist, '.vite/manifest.json') +
        '. Сначала соберите веб-клиент: pnpm --filter @mintyflow/web build',
    );
  }
  const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));
  const files = new Map();
  for (const file of readdirSync(join(dist, 'assets'), { recursive: true })) {
    if (!/\.(js|css)$/.test(file)) continue;
    files.set('assets/' + file.replaceAll('\\', '/'), gzipSync(readFileSync(join(dist, 'assets', file))).length);
  }
  return { manifest, files };
}

function checkBudget() {
  const { manifest, files } = readDist();
  const bytes = measure(manifest, files);
  console.log('Начальный JS gzip, байт', bytes.initialJs);
  for (const key of Object.keys(limits)) console.log(budgetSummary(labels[key], bytes[key], limits[key]));
  const failed = new Set(exceeded(bytes, toleratedLimits()));
  for (const key of exceeded(bytes)) {
    const withinTolerance = !failed.has(key);
    const write = withinTolerance ? console.warn.bind(console) : console.error.bind(console);
    const overage = bytes[key] - limits[key] * 1024;
    write(
      `Превышен бюджет веб-сборки — ${labels[key]} на ${overage} Б gzip` +
        (withinTolerance ? ` (в пределах допуска ${tolerance[key]} КиБ)` : ''),
    );
    if (withinTolerance) write('Обновите лимиты: pnpm --filter @mintyflow/web bundle:update');
    write('Крупнейшие файлы:');
    for (const item of largestChunks(manifest, files, key)) {
      write(`  ${item.bytes} Б gzip  ${item.file}`);
    }
  }
  if (failed.size) process.exitCode = 1;
}

function updateBudget() {
  const { manifest, files } = readDist();
  const bytes = measure(manifest, files);
  const next = nextLimits(bytes);
  const sourcePath = fileURLToPath(import.meta.url);
  const docPath = fileURLToPath(new URL('../../../docs/guides/development.md', import.meta.url));
  const source = readFileSync(sourcePath, 'utf8');
  const markdown = readFileSync(docPath, 'utf8');
  const nextSource = updateSourceLimits(source, next);
  const nextMarkdown = updateDocumentLimits(markdown, next);
  if (nextSource !== source) writeFileSync(sourcePath, nextSource);
  if (nextMarkdown !== markdown) writeFileSync(docPath, nextMarkdown);
  console.log('Начальный JS gzip, байт', bytes.initialJs);
  for (const key of Object.keys(limits)) {
    const used = (bytes[key] / 1024).toFixed(1);
    const change =
      next[key] === limits[key] ? `${limits[key]} КиБ gzip не меняется` : `${limits[key]} → ${next[key]} КиБ gzip`;
    console.log(`${labels[key]}: ${change} (${used} КиБ)`);
  }
  const changed = nextSource !== source || nextMarkdown !== markdown;
  console.log(changed ? 'Лимиты и строка таблицы обновлены.' : 'Лимиты уже соответствуют сборке.');
  if (changed && process.platform === 'win32') {
    console.warn(
      'Измерение на Windows может отличаться от Linux-сборки: перед слиянием сверьте лимиты в Linux-сборке.',
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.slice(2).includes('--update')) updateBudget();
    else checkBudget();
  } catch (error) {
    console.error('Ошибка проверки бюджета веб-сборки: ' + error.message);
    process.exitCode = 1;
  }
}
