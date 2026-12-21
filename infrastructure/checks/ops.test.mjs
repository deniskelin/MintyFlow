import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { atLeastVersion, parseVersion } from './doctor.mjs';
import { adrNumberingIssues, LEGACY_ADR_DUPLICATES } from './adr.mjs';
import { formatAge, selectLatestBackup } from './backup-verify.mjs';
import { markPrismaGenerated, prismaClientState } from './prepare-api.mjs';
import { localUpdateHint, renderReleaseStatus } from './release-status.mjs';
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

    writeFileSync(join(prismaRoot, 'schema.prisma'), 'model B {}');
    assert.equal(prismaClientState(repoRoot).upToDate, false);
  });

  test('rejects new duplicate or malformed ADR numbers while keeping the legacy baseline', () => {
    const legacyFiles = [
      ...Object.values(LEGACY_ADR_DUPLICATES).flat(),
      '0001-self-hosted-monolith.md',
      '0004-new.md',
    ];
    assert.deepEqual(adrNumberingIssues(legacyFiles), []);
    assert.match(adrNumberingIssues([...legacyFiles, '0002-new.md']).join('\n'), /0002.*дублируются/);
    assert.match(adrNumberingIssues([...legacyFiles, 'notes.md']).join('\n'), /NNNN-название\.md/);
  });

  test('renders release status and warns about mismatches', () => {
    const status = {
      repository: 'deniskelin/MintyFlow',
      release: { tag_name: 'v1.3.0', published_at: '2026-12-17T05:59:27Z', assets: [{ name: 'images.txt' }] },
      drafts: [],
      releasePullRequest: { number: 42, title: 'chore(main): release 1.4.0', draft: false },
      releaseRuns: [{ conclusion: 'success', head_sha: 'abcdef123456', created_at: '2026-12-17T05:51:04Z' }],
      productionRuns: [{ conclusion: 'failure', head_sha: 'abcdef123456', created_at: '2026-12-17T05:59:33Z' }],
    };
    const lines = renderReleaseStatus({
      ...status,
      local: { head: '1111111', describe: 'v1.2.0', branch: 'main', linkedWorktree: false, version: '1.2.0' },
    });
    const text = lines.join('\n');
    assert.match(text, /v1\.3\.0/);
    assert.match(text, /images\.txt есть/);
    assert.match(text, /Релизный PR: #42 chore\(main\): release 1\.4\.0/);
    assert.match(text, /отличается от релиза 1\.3\.0/);
    assert.match(text, /git pull --ff-only origin main/);
    assert.match(text, /статусом failure/);

    const linkedText = renderReleaseStatus({
      ...status,
      local: {
        head: '2222222',
        describe: 'v1.2.0',
        branch: 'opencode/retro-fixes-2',
        linkedWorktree: true,
        version: '1.2.0',
      },
    }).join('\n');
    assert.match(linkedText, /связанная worktree на ветке opencode\/retro-fixes-2/);
    assert.match(linkedText, /удалите её и обновите основную рабочую копию main/);
    assert.doesNotMatch(linkedText, /git pull --ff-only origin main/);
    assert.match(localUpdateHint({ branch: 'feature/task' }), /переключитесь на main/);
  });
});
