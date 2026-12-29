import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isDocsOnly(files) {
  const paths = files.map((file) => file.trim()).filter(Boolean);
  return paths.length > 0 && paths.every((file) => file.toLowerCase().endsWith('.md'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = readFileSync(0, 'utf8').split(/\r?\n/);
  console.log(isDocsOnly(files) ? 'true' : 'false');
}
