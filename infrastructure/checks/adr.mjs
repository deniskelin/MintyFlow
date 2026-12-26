import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function adrNumberingIssues(files) {
  const issues = [];
  const groups = new Map();
  for (const file of [...files].sort()) {
    if (file === 'README.md' || !file.endsWith('.md')) continue;
    const match = /^(\d{4})-.+\.md$/.exec(file);
    if (!match) {
      issues.push(`ADR «${file}» должен иметь имя вида NNNN-название.md`);
      continue;
    }
    const number = match[1];
    const group = groups.get(number) ?? [];
    group.push(file);
    groups.set(number, group);
  }
  for (const [number, names] of groups) {
    if (names.length > 1) {
      issues.push(
        `Номера ADR ${number} дублируются: ${names.join(', ')}; перенумеруйте новые ADR на свободные номера`,
      );
    }
  }
  return issues;
}

export function checkAdrDirectory(directory = resolve(root, 'docs/adr')) {
  return adrNumberingIssues(readdirSync(directory));
}

function main() {
  const issues = checkAdrDirectory();
  if (issues.length === 0) return;
  for (const issue of issues) console.error(`ADR: ${issue}`);
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
