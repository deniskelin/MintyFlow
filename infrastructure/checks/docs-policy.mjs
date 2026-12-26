import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const negative =
  /(?:не\s+(?:запускайте|используйте|выполняйте|делайте|рекомендуется|следует)|не\s+использует|нельзя|запрещ|избегайте|предупрежд|вместо|без\s+`?--delete-branch\b)/iu;

function markdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(path));
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(path);
  }
  return files;
}

export function docFiles(rootDir = root) {
  const files = markdownFiles(join(rootDir, 'docs'));
  for (const name of ['AGENTS.md', 'README.md', 'GLOSSARY.md', 'CHANGELOG.md']) {
    const path = join(rootDir, name);
    if (existsSync(path)) files.push(path);
  }
  return files.sort();
}

export function validateDocsPolicy(files) {
  const failures = [];
  for (const { file, source } of files) {
    const path = (isAbsolute(file) ? relative(root, file) : file).replaceAll('\\', '/');
    const check = (line, number) => {
      if (!/\bgh\s+pr\s+merge\b/.test(line) || !line.includes('--delete-branch')) return;
      if (negative.test(line)) return;
      failures.push(
        `${path}:${number}: не рекомендуйте «gh pr merge ... --delete-branch»; используйте «mise run merge-pr -- <PR>» и оставляйте только предупреждение о риске для worktree.`,
      );
    };
    let combined = '';
    let start = 0;
    for (const [index, raw] of source.split(/\r?\n/).entries()) {
      if (!combined) start = index + 1;
      combined = combined ? `${combined} ${raw.trimStart()}` : raw;
      if (/\\\s*$/.test(combined)) {
        combined = combined.replace(/\\\s*$/, '').trimEnd();
        continue;
      }
      check(combined, start);
      combined = '';
    }
    if (combined) check(combined, start);
  }
  return failures;
}

export function loadDocFiles(rootDir = root) {
  return docFiles(rootDir).map((file) => ({ file, source: readFileSync(file, 'utf8') }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = validateDocsPolicy(loadDocFiles());
  if (failures.length) {
    console.error(`Нарушена политика документации:\n${failures.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(`Проверено Markdown-документов: ${docFiles().length}. Противоречивых рекомендаций merge нет.`);
  }
}
