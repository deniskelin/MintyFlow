import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { atLeastVersion, localPostgresStatus, parseVersion } from './doctor.mjs';
import { formatAge, selectLatestBackup } from './backup-verify.mjs';
import { renderReleaseStatus } from './release-status.mjs';
import { testProjectName, taskSteps } from './test-compose.mjs';
import { workspaceRoot, worktreePlan } from './worktree.mjs';

const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('ops helpers', () => {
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
      apiSteps.some((args) => args.slice(-5).join(' ') === 'build api web test migrate'),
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
      releasePullRequest: { number: 42, title: 'chore(main): release 1.4.0', draft: false },
      releaseRuns: [{ conclusion: 'success', head_sha: 'abcdef123456', created_at: '2026-12-17T05:51:04Z' }],
      productionRuns: [{ conclusion: 'failure', head_sha: 'abcdef123456', created_at: '2026-12-17T05:59:33Z' }],
      local: { head: '1111111', describe: 'v1.2.0', version: '1.2.0' },
    });
    const text = lines.join('\n');
    assert.match(text, /v1\.3\.0/);
    assert.match(text, /images\.txt есть/);
    assert.match(text, /Релизный PR: #42 chore\(main\): release 1\.4\.0/);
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
});
