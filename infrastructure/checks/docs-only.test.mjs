import assert from 'node:assert/strict';
import test from 'node:test';
import { isDocsOnly } from './docs-only.mjs';

test('classifies PR with only Markdown files as documentation-only', () => {
  assert.equal(isDocsOnly(['docs/guides/development.md', 'AGENTS.md', '']), true);
  assert.equal(isDocsOnly(['docs/README.MD']), true);
});

test('requires runtime and documentation tooling changes to run full checks', () => {
  for (const files of [
    [],
    ['docs/guides/development.md', 'apps/web/src/main.tsx'],
    ['docs/ux-audit/measure.mjs'],
    ['docs/design/theme.css'],
    ['README.md', 'package.json'],
    ['apps/web/src/main.ts', 'docs/main.ts.md'],
  ]) {
    assert.equal(isDocsOnly(files), false);
  }
});
