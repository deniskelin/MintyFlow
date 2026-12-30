import { text } from 'node:stream/consumers';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { BROWSER_SHARD_COUNT } from './browser-groups.mjs';

const file = new URL('./browser-times.json', import.meta.url);
const history = JSON.parse(readFileSync(file, 'utf8'));
const records = [...(await text(process.stdin)).matchAll(/E2E_TIMES=(\{[^\r\n]*\})/g)];
if (records.length !== BROWSER_SHARD_COUNT) {
  throw new Error('Нужны результаты ' + BROWSER_SHARD_COUNT + ' групп одного успешного запуска');
}
const files = new Set(
  readdirSync(new URL('../../e2e/', import.meta.url), { recursive: true }).map((name) =>
    name.replaceAll('\\', '/'),
  ),
);
const seen = new Set();
for (const [, line] of records) {
  const values = Object.entries(JSON.parse(line));
  if (!values.length) throw new Error('Нет замеров в группе');
  for (const [name, ms] of values) {
    if (!name.endsWith('.spec.mjs') || !Number.isSafeInteger(ms) || ms < 0 || seen.has(name))
      throw new Error('Некорректный или повторный замер');
    seen.add(name);
    if (files.has(name)) history[name] = Math.min(900000, Math.max(1, ms));
  }
}
writeFileSync(file, JSON.stringify(history, Object.keys(history).sort(), 2) + '\n');
