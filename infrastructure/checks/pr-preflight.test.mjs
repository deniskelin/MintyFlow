import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DOCS_CHECK,
  divergenceFailure,
  formatBehindContext,
  mainBranchFailure,
  overlappingFiles,
  parseDivergence,
  preflightPlan,
} from './pr-preflight.mjs';

test('preflight skips code checks for docs-only changes and reports empty diff', () => {
  assert.deepEqual(preflightPlan([]).checks, ['Изменений относительно origin/main нет.']);
  assert.deepEqual(preflightPlan(['docs/guides/development.md', 'AGENTS.md']).checks, [DOCS_CHECK]);
});

test('preflight rejects working directly on main', () => {
  assert.match(mainBranchFailure('main'), /прямой push в main защищён/);
  assert.equal(mainBranchFailure('opencode/example'), null);
});

test('preflight requires full Linux E2E for navigation, shell and shared E2E controls', () => {
  for (const file of [
    'apps/web/src/navigation.tsx',
    'apps/web/src/shortcut-list.tsx',
    'apps/web/src/capabilities-screen.tsx',
    'apps/web/src/workspace-sidebar.tsx',
    'apps/web/src/screen-path.tsx',
    'apps/web/src/date-picker.tsx',
    'apps/web/src/date-picker.css',
    'e2e/fixtures.mjs',
  ]) {
    const checks = preflightPlan([file]).checks;
    assert.ok(checks.includes('pnpm check:fast --quiet'));
    assert.ok(checks.some((check) => check.startsWith('mise run e2e-linux')));
  }
});

test('preflight adds UI checks for web changes', () => {
  for (const file of [
    'apps/web/src/workspace.css',
    'apps/web/src/icon-picker.tsx',
    'apps/web/src/accounts-ru.ts',
  ]) {
    const checks = preflightPlan([file]).checks;
    assert.ok(checks.includes('pnpm check:fast --quiet'));
    assert.ok(
      checks.some((check) => check.startsWith('mise run check-ui')),
      file,
    );
  }
  assert.ok(
    !preflightPlan(['apps/api/src/access.ts']).checks.some((check) => check.startsWith('mise run check-ui')),
  );
});

test('preflight adds API and Docker checks for matching changes', () => {
  const mixedDocs = preflightPlan(['docs/guides/development.md', 'apps/web/src/ru.ts']).checks;
  assert.ok(mixedDocs.includes(DOCS_CHECK));
  const api = preflightPlan(['apps/api/src/access.ts']).checks;
  assert.ok(api.some((check) => check.startsWith('mise run api-test-local')));
  const contracts = preflightPlan(['packages/contracts/src/settings.ts']).checks;
  assert.ok(contracts.some((check) => check.startsWith('mise run api-test-local')));
  for (const file of [
    'apps/api/prisma/schema.prisma',
    'apps/api/prisma/migrations/20261230_add_demo/migration.sql',
    'infrastructure/backup/restore.sh',
  ]) {
    const backup = preflightPlan([file]).checks;
    assert.ok(
      backup.some((check) => check.startsWith('mise run test-backup')),
      file,
    );
  }
  const lock = preflightPlan(['pnpm-lock.yaml']).checks;
  assert.ok(lock.some((check) => check.startsWith('mise run lint и mise run test')));
  const docker = preflightPlan(['Dockerfile']).checks;
  assert.ok(docker.some((check) => check.startsWith('mise run lint и mise run test')));
});

test('preflight requires operations and workflow checks for production and CI changes', () => {
  const deploy = preflightPlan(['infrastructure/production/deploy.sh']).checks;
  assert.ok(deploy.some((check) => check.startsWith('mise run check-operations')));
  assert.ok(!deploy.some((check) => check.includes('actionlint')));

  const workflow = preflightPlan(['.github/workflows/checks.yml']).checks;
  assert.ok(workflow.some((check) => check.includes('mise run actionlint')));
  assert.ok(workflow.some((check) => check.includes('node infrastructure/checks/actions.mjs')));
  assert.ok(!workflow.some((check) => check.startsWith('mise run check-operations')));

  const production = preflightPlan(['.github/workflows/production.yml']).checks;
  assert.ok(production.some((check) => check.startsWith('mise run check-operations')));
  assert.ok(production.some((check) => check.includes('mise run actionlint')));
});

test('preflight blocks a branch that is behind the base', () => {
  assert.deepEqual(parseDivergence('2\t3\n'), { ahead: 2, behind: 3 });
  assert.match(divergenceFailure({ ahead: 2, behind: 3 }, 'origin/main'), /отстаёт от origin\/main на 3/);
  assert.equal(divergenceFailure({ ahead: 2, behind: 0 }, 'origin/main'), null);
  assert.throws(() => parseDivergence('bad'), /Не удалось определить/);
});

test('preflight explains behind commits and overlapping files without hiding truncation', () => {
  assert.deepEqual(overlappingFiles(['b.md', 'a.md', 'b.md'], ['a.md', 'c.md']), ['a.md']);
  const commits = Array.from({ length: 12 }, (_, index) => `${index} коммит`);
  const text = formatBehindContext(
    { commits, baseFiles: ['AGENTS.md', 'docs/guides/development.md'], branchFiles: ['AGENTS.md'] },
    10,
  );
  assert.match(text, /0 коммит/);
  assert.doesNotMatch(text, /10 коммит/);
  assert.match(text, /ещё 2/);
  assert.match(text, /AGENTS\.md/);
  assert.doesNotMatch(text, /docs\/guides\/development\.md/);
  assert.match(text, /перепроверьте/);
});

test('preflight reports no overlap and release-only main advance', () => {
  assert.match(
    formatBehindContext({ commits: ['abc fix'], baseFiles: ['docs/a.md'], branchFiles: ['apps/web/src/a.ts'] }),
    /Пересечения изменённых файлов нет/,
  );
  const release = formatBehindContext({
    commits: ['def chore(main): release 2.36.0'],
    baseFiles: ['version.txt', 'CHANGELOG.md', '.github/.release-please-manifest.json'],
    branchFiles: ['apps/web/src/main.tsx'],
  });
  assert.match(release, /только метаданные релиза/);
  assert.match(release, /merge-pr разрешит слияние без rebase/);
});
