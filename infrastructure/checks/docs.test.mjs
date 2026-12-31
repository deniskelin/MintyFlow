import assert from 'node:assert/strict';
import test from 'node:test';
import { exactPath, validateDocs } from './docs.mjs';

function check(source, extra = {}) {
  const files = [
    { file: 'AGENTS.md', source },
    { file: 'docs/adr/README.md', source: '[План](0001-plan.md)' },
    { file: 'docs/adr/0001-plan.md', source: '# План' },
    { file: 'docs/a.md', source: '## Даты и периоды!\n## Даты и периоды!\n[назад](../AGENTS.md)' },
    ...Object.entries(extra).map(([file, source]) => ({ file, source })),
  ];
  return validateDocs(files, {
    exists: (path) => files.some((f) => f.file === path),
    tasks: new Set(['test']),
    scripts: new Set(['check:docs']),
  });
}

test('resolves relative links, Unicode fragments and duplicate headings, skips code and external URLs', () => {
  assert.deepEqual(
    check(
      [
        '[текст](docs/a.md#даты-и-периоды-1) [план](docs/adr/0001-plan.md#%D0%BF%D0%BB%D0%B0%D0%BD)',
        '[внешняя](https://example.org) `[пример](missing.md)`',
        '```sh',
        '[пример](missing.md)',
        'mise run test',
        'pnpm run check:docs',
        '```',
        '`origin/main`, pnpm junctions, `pnpm install --frozen-lockfile` `pnpm --filter app test`',
      ].join('\n'),
    ),
    [],
  );
});

test('reports broken paths, anchors, commands and missing ADR index entries', () => {
  const issues = check(
    '[ссылка](docs/a.md#нет)\n[файл](lost.md) `docs/no.md`\n`mise run nope` `pnpm check:oops`\n```sh\npnpm run lost\n```',
    { 'docs/adr/0002-more.md': '# Решение' },
  );
  for (const name of [
    '#нет',
    'lost.md',
    'docs/no.md',
    'mise run nope',
    'pnpm check:oops',
    'pnpm run lost',
    '0002-more.md',
  ]) {
    assert.ok(
      issues.some((issue) => issue.includes(name)),
      issues.join('\n'),
    );
  }
  assert.match(issues[0], /AGENTS.md:1/);
});

test('flags superseded UX reports in navigation but preserves historical references', () => {
  const old = 'docs/ux-audit/2026-01-01/ux-improvement-report-a.md';
  const recent = 'docs/ux-audit/2026-02-01/ux-improvement-report-b.md';
  const files = { [old]: '', [recent]: '[старый](../2026-01-01/ux-improvement-report-a.md)' };
  assert.deepEqual(check('[отчёт](' + recent + ')', files), []);
  assert.equal(check('[отчёт](' + old + ')', files).length, 1);
});

test('flags stray single-letter lines outside code fences', () => {
  const issues = check('Текст\n\nD\nДочерний абзац\n```\nD\n```');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /AGENTS\.md:3:.*одиночный символ/);
});

test('matches case even on Windows', () => {
  assert.ok(exactPath(import.meta.dirname, 'docs.mjs'));
  assert.ok(!exactPath(import.meta.dirname, 'Docs.mjs'));
  assert.ok(!exactPath(import.meta.dirname, 'docs.mjs/absent'));
});
