import { readdirSync, readFileSync } from 'node:fs';

export const BROWSER_SHARD_COUNT = 5;

export function distribute(files, timings) {
  const groups = Array.from({ length: BROWSER_SHARD_COUNT }, () => ({ files: [], load: 0 }));
  const weight = (file) => timings[file] || 3000;
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b, 'en'))) {
    const group = groups.reduce((a, b) => (a.load <= b.load ? a : b));
    group.files.push(file);
    group.load += weight(file);
  }
  return groups;
}

export function groupFiles(index) {
  const files = readdirSync(new URL('../../e2e/', import.meta.url), { recursive: true })
    .filter((file) => file.endsWith('.spec.mjs') && file !== 'first-admin.spec.mjs')
    .map((file) => file.replaceAll('\\', '/'));
  const timings = JSON.parse(readFileSync(new URL('./browser-times.json', import.meta.url), 'utf8'));
  const group = distribute(files, timings)[Number(index) - 1];
  if (!group?.files.length) throw new Error('Пустая или неизвестная группа браузерных тестов');
  return group.files.map((file) => '**/' + file);
}
