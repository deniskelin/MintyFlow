import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// Лимиты в КиБ gzip меняются только при пересмотре бюджета.
export const limits = { initial: 374, deferred: 322, total: 695 };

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

export function exceeded(bytes) {
  return Object.keys(limits).filter((key) => bytes[key] > limits[key] * 1024);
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));
  const files = new Map();
  for (const file of readdirSync(join(dist, 'assets'), { recursive: true })) {
    if (!/\.(js|css)$/.test(file)) continue;
    files.set('assets/' + file.replaceAll('\\', '/'), gzipSync(readFileSync(join(dist, 'assets', file))).length);
  }
  const bytes = measure(manifest, files);
  console.log('Начальный JS gzip, байт', bytes.initialJs);
  const labels = { initial: 'Начальная загрузка', deferred: 'Отложенные модули', total: 'Вся сборка' };
  for (const key of Object.keys(limits)) console.log(budgetSummary(labels[key], bytes[key], limits[key]));
  for (const key of exceeded(bytes)) {
    console.error('Превышен бюджет веб-сборки — ' + labels[key]);
    console.error('Крупнейшие файлы:');
    for (const item of largestChunks(manifest, files, key)) {
      console.error(`  ${item.bytes} Б gzip  ${item.file}`);
    }
    process.exitCode = 1;
  }
}
