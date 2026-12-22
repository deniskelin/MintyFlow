import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { loadDocFiles, validateDocsPolicy } from './docs-policy.mjs';

test('repository docs do not recommend gh pr merge --delete-branch', () => {
  assert.deepEqual(validateDocsPolicy(loadDocFiles()), []);
});

test('flags a positive gh pr merge recommendation but keeps warnings and safe wrappers', () => {
  const failures = validateDocsPolicy([
    {
      file: 'docs/example.md',
      source: [
        '- Слияние выполняйте через `gh pr merge --squash --delete-branch`.',
        '- Не запускайте `gh pr merge --delete-branch` изнутри удаляемой worktree.',
        '- Обёртка вызывает `gh pr merge --squash --match-head-commit <sha>` без `--delete-branch`.',
        '- Он не использует `gh pr merge --delete-branch`: gh может сломать активную worktree.',
        '- Вместо `gh pr merge --delete-branch` используйте `mise run merge-pr -- 123`.',
      ].join('\n'),
    },
  ]);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /docs\/example\.md:1:/);
  assert.match(failures[0], /mise run merge-pr/);
});

test('flags continued shell commands spanning lines', () => {
  const failures = validateDocsPolicy([
    {
      file: 'docs/example.md',
      source: ['gh pr merge 123 --squash \\', '  --delete-branch'].join('\n'),
    },
  ]);
  assert.equal(failures.length, 1);
});
