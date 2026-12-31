import { existsSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { dirname, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adrNumberingIssues } from './adr.mjs';
import { loadDocFiles, validateDocsPolicy } from './docs-policy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const index = 'docs/adr/README.md';
const report = /^docs\/ux-audit\/(\d{4}-\d\d-\d\d)\/ux-improvement-report-.*\.md$/;
const builtins = new Set([
  'install',
  'exec',
  'dlx',
  'add',
  'remove',
  'update',
  'config',
  'list',
  'why',
  'help',
  'store',
  'fetch',
  'init',
  'audit',
  'outdated',
  'prune',
  'rebuild',
  'publish',
  'pack',
]);

// Commands inside fenced examples matter, Markdown links there are literal text.
function* lines(source) {
  let fence;
  for (const [i, line] of source.split(/\r?\n/).entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = undefined;
      continue;
    }
    yield { number: i + 1, line, fenced: Boolean(fence), markdown: fence ? '' : line.replace(/`[^`]+`/g, '') };
  }
}

function headings(source) {
  const anchors = new Set();
  for (const { markdown, line } of lines(source)) {
    if (!/^#{1,6}\s/.test(markdown)) continue;
    const slug = line
      .replace(/^#+\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
      .replaceAll(' ', '-');
    let anchor = slug;
    for (let i = 1; anchors.has(anchor); i++) anchor = slug + '-' + i;
    anchors.add(anchor);
  }
  return anchors;
}

function checkCommands(line, { tasks, scripts }, fail) {
  for (const [command, name] of line.matchAll(/\bmise run ([\w:-]+)/g)) {
    if (!tasks.has(name)) fail(command);
  }
  for (const [command, run, name] of line.matchAll(/\bpnpm (run )?([a-z][\w:-]*)/g)) {
    if (!run && builtins.has(name)) continue;
    if (!scripts.has(name)) fail(command);
  }
}

export function exactPath(root, path) {
  let current = root;
  for (const part of path.split('/').filter(Boolean)) {
    if (
      part === '..' ||
      !lstatSync(current, { throwIfNoEntry: false })?.isDirectory() ||
      !readdirSync(current).includes(part)
    )
      return false;
    current = resolve(current, part);
  }
  return existsSync(current);
}

export function validateDocs(files, env) {
  const issues = validateDocsPolicy(files);
  const anchors = new Map(files.map(({ file, source }) => [file, headings(source)]));
  const adrs = files.map(({ file }) => file).filter((file) => posix.dirname(file) === 'docs/adr' && file !== index);
  issues.push(...adrNumberingIssues(adrs.map((file) => posix.basename(file))));
  const indexed = new Set();
  const newest = files
    .map(({ file }) => report.exec(file)?.[1])
    .filter(Boolean)
    .sort()
    .at(-1);

  for (const { file, source } of files) {
    for (const { number, line, fenced, markdown } of lines(source)) {
      const fail = (message) => issues.push(file + ':' + number + ': ' + message);
      if (!fenced && /^[A-Za-zА-Яа-яЁё]$/.test(line.trim()))
        fail('Похоже на случайный одиночный символ — удалите строку');
      if (fenced) checkCommands(line, env, fail);
      else for (const [, code] of line.matchAll(/`([^`]+)`/g)) checkCommands(code, env, fail);
      if (file === 'AGENTS.md') {
        for (const [, path] of line.matchAll(/`((?:[\w.-]+\/)+[\w.-]+|[\w-]+\.(?:md|mjs|toml|json))`/g)) {
          if (!path.startsWith('origin/') && !env.exists(path)) fail('Путь не найден: ' + path);
        }
      }
      for (const [, href] of markdown.matchAll(/\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) {
        if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue;
        let path, fragment;
        try {
          [path, fragment] = href.split('#').map(decodeURIComponent);
        } catch {
          fail('Некорректная ссылка: ' + href);
          continue;
        }
        const target = path ? posix.join(posix.dirname(file), path) : file;
        if (target.startsWith('../') || !env.exists(target)) {
          fail('Цель не найдена: ' + href);
          continue;
        }
        if (file === index) indexed.add(target);
        if (fragment && target.endsWith('.md') && !anchors.get(target)?.has(fragment)) {
          fail('Заголовок не найден: ' + href);
        }
        const date = report.exec(target)?.[1];
        if (date && date < newest && !file.startsWith('docs/ux-audit/')) {
          fail('Обновите ссылку на отчёт UX за ' + newest + ': ' + href);
        }
      }
    }
  }
  for (const file of adrs) {
    if (!indexed.has(file)) issues.push(index + ': добавьте ссылку на ' + file);
  }
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = loadDocFiles().map(({ file, source }) => ({
    file: relative(root, file).replaceAll('\\', '/'),
    source,
  }));
  const mise = readFileSync(resolve(root, 'mise.toml'), 'utf8');
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const issues = validateDocs(files, {
    exists: (path) => exactPath(root, path),
    tasks: new Set([...mise.matchAll(/^\[tasks\.([\w:-]+)\]/gm)].map((match) => match[1])),
    scripts: new Set(Object.keys(pkg.scripts)),
  });
  for (const issue of issues) console.error(issue);
  if (issues.length) process.exitCode = 1;
  else console.log('Проверено Markdown-документов: ' + files.length);
}
