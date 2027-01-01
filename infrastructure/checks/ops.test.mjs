import { existsSync, mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { atLeastVersion, localPostgresStatus, parseVersion } from './doctor.mjs';
import { formatAge, selectLatestBackup } from './backup-verify.mjs';
import {
  compareVersions,
  productionBundleChanges,
  renderReleaseStatus,
  summarizeReleaseChecks,
} from './release-status.mjs';
import { testProjectName, taskSteps } from './test-compose.mjs';
import { git } from './managed-worktree.mjs';
import { createWorktree, workspaceRoot, worktreePlan } from './worktree.mjs';
import { installDependencies } from './pnpm.mjs';

import { adrNumberingIssues } from './adr.mjs';
import { markPrismaGenerated, prismaClientState } from './prepare-api.mjs';

const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('ops helpers', () => {
  test('regenerates the Prisma client when schema, migrations or config change', () => {
    const repoRoot = mkdtempSync(join(tmpdir(), 'mintyflow-prisma-'));
    directories.push(repoRoot);
    const apiRoot = join(repoRoot, 'apps/api');
    const prismaRoot = join(apiRoot, 'prisma');
    mkdirSync(join(prismaRoot, 'migrations/202612210001_test'), { recursive: true });
    writeFileSync(join(prismaRoot, 'schema.prisma'), 'model A {}');
    writeFileSync(join(prismaRoot, 'migrations/202612210001_test/migration.sql'), 'sql');
    writeFileSync(join(prismaRoot, 'migrations/migration_lock.toml'), 'provider = "postgresql"');
    writeFileSync(join(apiRoot, 'prisma.config.ts'), 'export default {}');
    writeFileSync(join(apiRoot, 'package.json'), '{}');

    const initial = prismaClientState(repoRoot);
    assert.equal(initial.upToDate, false);
    mkdirSync(join(apiRoot, 'src/generated/prisma'), { recursive: true });
    writeFileSync(join(apiRoot, 'src/generated/prisma/client.ts'), '');
    markPrismaGenerated(repoRoot, initial.digest);
    assert.equal(prismaClientState(repoRoot).upToDate, true);

    writeFileSync(join(prismaRoot, 'migrations/202612210001_test/migration.sql'), 'sql-changed');
    const migrationChanged = prismaClientState(repoRoot);
    assert.equal(migrationChanged.upToDate, false);
    markPrismaGenerated(repoRoot, migrationChanged.digest);
    assert.equal(prismaClientState(repoRoot).upToDate, true);

    for (const file of ['prisma.config.ts', 'package.json']) {
      writeFileSync(join(apiRoot, file), 'changed');
      assert.equal(prismaClientState(repoRoot).upToDate, false);
      markPrismaGenerated(repoRoot);
    }
    writeFileSync(join(prismaRoot, 'schema.prisma'), 'model B {}');
    assert.equal(prismaClientState(repoRoot).upToDate, false);
  });

  test('allows an ADR index and rejects any duplicate or malformed numbers', () => {
    const files = ['README.md', '0002-plan-mutated-on-write.md'];
    assert.deepEqual(adrNumberingIssues(files), []);
    assert.match(adrNumberingIssues([...files, '0002-working-period.md']).join('\n'), /0002.*дублируются/);
    assert.match(adrNumberingIssues([...files, 'notes.md']).join('\n'), /NNNN-название\.md/);
  });

  test('compares minimum tool versions', () => {
    assert.deepEqual(parseVersion('Docker Compose version v2.24.4'), [2, 24, 4]);
    assert.equal(atLeastVersion('2.24.4', '2.24.4'), true);
    assert.equal(atLeastVersion('2.25.0', '2.24.4'), true);
    assert.equal(atLeastVersion('2.23.9', '2.24.4'), false);
    assert.equal(atLeastVersion('bad', '2.24.4'), false);
  });

  test('reports local PostgreSQL availability and Docker fallback', () => {
    const missing = localPostgresStatus({
      env: {},
      platform: 'win32',
      run: () => ({ ok: false, text: '' }),
    });
    assert.equal(missing.level, 'warn');
    assert.match(missing.detail, /mise run e2e -- <аргументы>/);
    assert.match(missing.detail, /PG_BIN/);

    const seen = [];
    const found = localPostgresStatus({
      env: { PG_BIN: 'C:/pg/bin' },
      platform: 'win32',
      run: (command) => {
        seen.push(command);
        return { ok: true, text: 'initdb (PostgreSQL) 17.2' };
      },
    });
    assert.equal(found.level, 'ok');
    assert.match(found.detail, /PostgreSQL\) 17\.2/);
    assert.equal(seen[0], resolve('C:/pg/bin', 'initdb.exe'));
  });

  test('builds worktree path only for a harness-prefixed branch', () => {
    const repoRoot = resolve('repo-root');
    const target = worktreePlan('opencode/offline-mode', repoRoot);
    assert.equal(target.branch, 'opencode/offline-mode');
    assert.equal(target.path, join(repoRoot, '.worktrees', 'offline-mode'));
    assert.throws(() => worktreePlan('lionfish', repoRoot), /префиксом харнесса/);
    assert.throws(() => worktreePlan('opencode/bad name', repoRoot), /префиксом харнесса/);
  });

  test('resolves the workspace root for nested linked worktrees', () => {
    const workspace = resolve(tmpdir(), 'mintyflow-workspace-root');
    assert.equal(workspaceRoot(workspace), workspace);
    assert.equal(workspaceRoot(join(workspace, '.worktrees', 'task-a')), workspace);
    assert.equal(workspaceRoot(join(workspace, '.worktrees', 'task-a', '.worktrees', 'task-b')), workspace);
  });

  test('installs worktree dependencies with the frozen lockfile and reports failures', () => {
    const seen = [];
    installDependencies('C:/worktree', (args, options) => {
      seen.push([args, options.cwd]);
      return { status: 0 };
    });
    assert.deepEqual(seen, [[['install', '--frozen-lockfile', '--ignore-scripts'], 'C:/worktree']]);
    assert.throws(
      () => installDependencies('C:/worktree', () => ({ status: 1 })),
      /Не удалось установить зависимости.*pnpm install --frozen-lockfile --ignore-scripts/,
    );
  });

  test('creates a worktree and installs dependencies after adding it', () => {
    const repo = mkdtempSync(join(tmpdir(), 'mintyflow-worktree-'));
    directories.push(repo);
    git(repo, 'init', '-b', 'main');
    git(repo, 'config', 'user.name', 'Local test');
    git(repo, 'config', 'user.email', 'test@example.invalid');
    git(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), 'test\n');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-m', 'base');
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const run = (args, options = {}) => {
      if (args[0] === 'fetch') return { ok: true, stdout: '', stderr: '' };
      try {
        return { ok: true, stdout: git(options.cwd ?? repo, ...args), stderr: '' };
      } catch (error) {
        return { ok: false, stdout: '', stderr: String(error.message) };
      }
    };
    const installed = [];
    const target = createWorktree('opencode/demo', {
      repoRoot: repo,
      run,
      install: (path) => installed.push(path),
      log: () => {},
    });
    assert.deepEqual(installed, [target.path]);
    assert.equal(existsSync(target.path), true);
    assert.equal(existsSync(join(target.path, '.local')), true);
    assert.equal(git(repo, 'branch', '--show-current'), 'main');
    assert.equal(git(target.path, 'branch', '--show-current'), 'opencode/demo');
  });

  test('derives a unique compose project and allows an explicit override', () => {
    const first = testProjectName(resolve('worktree-a'), {});
    const second = testProjectName(resolve('worktree-b'), {});
    assert.match(first, /^mintyflow-test-[0-9a-f]{8}$/);
    assert.notEqual(first, second);
    assert.equal(
      testProjectName(resolve('worktree-a'), { MINTYFLOW_TEST_PROJECT: 'mintyflow-test' }),
      'mintyflow-test',
    );
    assert.throws(
      () => testProjectName(resolve('worktree-a'), { MINTYFLOW_TEST_PROJECT: 'Bad Project' }),
      /MINTYFLOW_TEST_PROJECT/,
    );
    const steps = taskSteps('test', 'my-project');
    assert(steps.every((args) => args.includes('my-project')));
    assert.match(steps.at(-1).join(' '), /down$/);
    const apiSteps = taskSteps('api', 'my-project', ['test/integration/auth.test.ts']);
    assert(apiSteps.every((args) => args.includes('my-project')));
    assert(apiSteps.some((args) => args.join(' ').includes('vitest run test/integration/auth.test.ts')));
    assert(
      apiSteps.some((args) => args.slice(-6).join(' ') === 'build setup api web test migrate'),
      'API-режим собирает только необходимые сервисы',
    );
    assert.match(apiSteps.at(-1).join(' '), /down$/);
    assert.match(taskSteps('api', 'my-project').join('\n'), /test:integration/);
    const noBuild = taskSteps('api', 'my-project', ['--no-build', 'test/integration/auth.test.ts']);
    assert(!noBuild.some((args) => args.includes('build')));
    assert(noBuild.some((args) => args.join(' ').includes('vitest run test/integration/auth.test.ts')));
  });

  test('selects the newest valid backup and rejects an empty directory', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mintyflow-backups-'));
    directories.push(directory);
    assert.throws(() => selectLatestBackup(directory), /нет архивов/);
    const older = join(directory, 'manual-2026-12-16-120000.age');
    const newer = join(directory, 'auto-2026-12-17-030000.age');
    writeFileSync(older, 'old');
    writeFileSync(newer, 'new');
    writeFileSync(join(directory, 'notes.txt'), 'ignored');
    utimesSync(older, new Date('2026-12-16T12:00:00Z'), new Date('2026-12-16T12:00:00Z'));
    utimesSync(newer, new Date('2026-12-17T03:00:00Z'), new Date('2026-12-17T03:00:00Z'));
    assert.equal(selectLatestBackup(directory).name, 'auto-2026-12-17-030000.age');
    mkdirSync(join(directory, 'manual-2026-12-18-120000.age'));
    assert.throws(() => selectLatestBackup(directory), /повреждён/);
    assert.equal(formatAge(2.5), '2.5 ч.');
  });

  test('renders release status and warns about mismatches', () => {
    const lines = renderReleaseStatus({
      repository: 'deniskelin/MintyFlow',
      release: { tag_name: 'v1.3.0', published_at: '2026-12-17T05:59:27Z', assets: [{ name: 'images.txt' }] },
      drafts: [],
      releaseSecret: 'present',
      releasePullRequest: {
        number: 42,
        title: 'chore(main): release 1.4.0',
        draft: false,
        checks: { state: 'success', text: 'checks: success' },
      },
      releaseRuns: [
        { id: 123, conclusion: 'success', head_sha: 'abcdef123456', created_at: '2026-12-17T05:51:04Z' },
      ],
      productionRuns: [
        { id: 124, conclusion: 'failure', head_sha: 'abcdef123456', created_at: '2026-12-17T05:59:33Z' },
      ],
      local: { head: '1111111', describe: 'v1.2.0', version: '1.2.0' },
    });
    const text = lines.join('\n');
    assert.match(text, /v1\.3\.0/);
    assert.match(text, /images\.txt есть/);
    assert.match(text, /Секрет RELEASE_PLEASE_TOKEN: настроен/);
    assert.match(text, /Релизный PR: #42 chore\(main\): release 1\.4\.0/);
    assert.match(text, /Проверки релизного PR: checks: success/);
    assert.match(text, /Выпуск: #123 success/);
    assert.match(text, /Продакшен: #124 failure/);
    assert.match(text, /отличается от релиза 1\.3\.0/);
    assert.match(text, /git pull --ff-only origin main/);
    assert.match(text, /статусом failure/);

    const worktree = renderReleaseStatus({
      repository: 'deniskelin/MintyFlow',
      release: { tag_name: 'v2.10.1', published_at: '2026-12-17T05:59:27Z', assets: [{ name: 'images.txt' }] },
      drafts: [],
      releasePullRequest: null,
      releaseRuns: [],
      productionRuns: [],
      local: {
        head: '1111111',
        describe: 'v2.10.0',
        version: '2.10.0',
        branch: 'opencode/retro-tooling',
        mainPath: 'D:/docker/MintyFlow',
      },
    }).join('\n');
    assert.match(worktree, /отдельной worktree \(opencode\/retro-tooling\)/);
    assert.match(worktree, /после слияния ветки это ожидаемо/);
    assert.match(worktree, /git -C "D:\/docker\/MintyFlow" pull --ff-only origin main/);
  });

  test('does not ask to pull during an in-progress release and hints stale drafts', () => {
    assert.equal(compareVersions('v2.41.1', '2.40.0'), 1);
    assert.equal(compareVersions('2.40.0', 'v2.41.1'), -1);
    assert.equal(compareVersions('v2.41.1', '2.41.1'), 0);

    const base = {
      repository: 'deniskelin/MintyFlow',
      release: { tag_name: 'v2.40.0', published_at: '2026-12-31T00:00:00Z', assets: [{ name: 'images.txt' }] },
      drafts: [{ tag_name: 'v2.41.0' }],
      releaseSecret: 'present',
      releasePullRequest: null,
      productionRuns: [],
      local: { head: '1111111', describe: 'v2.41.1', version: '2.41.1', branch: 'main' },
    };
    const active = renderReleaseStatus({
      ...base,
      releaseRuns: [{ id: 1, status: 'in_progress', head_sha: 'abcdef1', created_at: '2027-01-01T00:00:00Z' }],
    }).join('\n');
    assert.match(active, /Выпуск ещё не завершён/);
    assert.doesNotMatch(active, /обновите рабочую копию/);
    assert.doesNotMatch(active, /черновик v2\.41\.0 не опубликован/);

    const failed = renderReleaseStatus({
      ...base,
      releaseRuns: [{ id: 2, conclusion: 'failure', status: 'completed', head_sha: 'abcdef1' }],
    }).join('\n');
    assert.match(failed, /новее последнего опубликованного релиза 2\.40\.0/);
    assert.match(failed, /черновик v2\.41\.0 не опубликован/);
    assert.match(failed, /docs\/production\.md#провал-verify-после-создания-тега/);
    assert.doesNotMatch(failed, /обновите рабочую копию/);

    const stale = renderReleaseStatus({
      ...base,
      release: { tag_name: 'v2.41.1', published_at: '2027-01-01T00:00:00Z', assets: [{ name: 'images.txt' }] },
      releaseRuns: [{ id: 3, conclusion: 'success', status: 'completed', head_sha: 'abcdef1' }],
    }).join('\n');
    assert.doesNotMatch(stale, /новее последнего опубликованного/);
    assert.match(stale, /остался неопубликованный черновик v2\.41\.0/);
  });

  test('explains missing release secret and release PR check states', () => {
    const actionRequired = summarizeReleaseChecks(
      [],
      [
        {
          event: 'pull_request',
          status: 'completed',
          conclusion: 'action_required',
        },
      ],
    );
    assert.equal(actionRequired.state, 'action-required');
    assert.match(actionRequired.text, /RELEASE_PLEASE_TOKEN/);
    const queued = summarizeReleaseChecks([], [{ event: 'pull_request', status: 'queued', conclusion: null }]);
    assert.equal(queued.state, 'pending');
    assert.match(queued.text, /ожидают выполнения/);
    assert.equal(summarizeReleaseChecks([], []).state, 'missing');
    assert.equal(
      summarizeReleaseChecks([{ name: 'checks', status: 'completed', conclusion: 'success' }], []).state,
      'success',
    );
    assert.equal(
      summarizeReleaseChecks([{ name: 'checks', status: 'in_progress', conclusion: null }], []).state,
      'pending',
    );
    assert.equal(
      summarizeReleaseChecks([{ name: 'checks', status: 'completed', conclusion: 'failure' }], []).state,
      'failed',
    );

    const text = renderReleaseStatus({
      repository: 'deniskelin/MintyFlow',
      release: null,
      drafts: [],
      releaseSecret: 'missing',
      releasePullRequest: {
        number: 43,
        title: 'chore(main): release 1.5.0',
        draft: false,
        checks: actionRequired,
      },
      releaseRuns: [],
      productionRuns: [],
      local: { head: '1111111', describe: 'v1.5.0', version: '1.5.0' },
    }).join('\n');
    assert.match(text, /Секрет RELEASE_PLEASE_TOKEN: отсутствует/);
    assert.match(text, /Проверки релизного PR: ожидают подтверждения \(action_required\)/);
  });

  test('warns when production bundle changed since last successful deploy', () => {
    assert.deepEqual(
      productionBundleChanges('base', 'target', () => 'infrastructure/production/compose.yaml\n'),
      ['infrastructure/production/compose.yaml'],
    );
    assert.deepEqual(
      productionBundleChanges('same', 'same', () => assert.fail('git diff must not run for equal SHAs')),
      [],
    );
    const text = renderReleaseStatus({
      repository: 'deniskelin/MintyFlow',
      release: null,
      drafts: [],
      releaseSecret: 'present',
      releasePullRequest: null,
      releaseRuns: [],
      productionRuns: [],
      productionBundleChanges: ['infrastructure/production/compose.yaml'],
      local: { head: '1111111', describe: 'v1.5.0', version: '1.5.0' },
    }).join('\n');
    assert.match(text, /изменился серверный комплект \(infrastructure\/production\/compose\.yaml\)/);
    assert.match(text, /синхронизируйте его на сервере по docs\/production\.md до деплоя/);
  });
});
