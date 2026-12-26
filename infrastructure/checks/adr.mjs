import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Исторические дубли номеров из main до появления проверки. Новые дубли запрещены.
export const LEGACY_ADR_DUPLICATES = {
  '0002': ['0002-plan-mutated-on-write.md', '0002-working-period.md'],
  '0003': ['0003-offline-mode.md', '0003-scenario-overlay.md'],
  '0006': ['0006-admin-without-financial-access.md', '0006-portfolio-projection.md'],
};

export function adrNumberingIssues(files, legacy = LEGACY_ADR_DUPLICATES) {
  const issues = [];
  const groups = new Map();
  for (const file of [...files].sort()) {
    if (!file.endsWith('.md')) continue;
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
    if (names.length < 2) continue;
    const allowed = legacy[number] ?? [];
    const unexpected = names.filter((name) => !allowed.includes(name));
    if (unexpected.length > 0) {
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
