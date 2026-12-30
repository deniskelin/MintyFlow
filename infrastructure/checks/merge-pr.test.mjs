import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mergePr } from './merge-pr.mjs';
import { releasePreflight } from './merge-pr-preflight.mjs';
import { git, registerManaged } from './managed-worktree.mjs';
import { worktreePlan } from './worktree.mjs';

function fixture(t, managed = false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'minty merge ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => git(root, ...args);
  run('init', '-b', 'main');
  run('config', 'user.name', 'Local test');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'commit.gpgsign', 'false');
  run('remote', 'add', 'origin', 'git@github.com:example/demo.git');
  writeFileSync(join(root, '.gitignore'), '.worktrees/\n');
  mkdirSync(join(root, 'infrastructure/production'), { recursive: true });
  writeFileSync(join(root, 'infrastructure/production/bundle.sh'), 'files=(compose.yaml deploy.sh)\n');
  run('add', '.gitignore', 'infrastructure/production/bundle.sh');
  run('commit', '-m', 'base');
  const base = run('rev-parse', 'main');
  const branch = 'codex/demo';
  const target = worktreePlan(branch, root);
  run('worktree', 'add', '-b', branch, target.path);
  writeFileSync(join(target.path, 'one'), 'one');
  git(target.path, 'add', 'one');
  git(target.path, 'commit', '-m', 'one');
  if (managed) registerManaged(root, target);
  const head = run('rev-parse', branch);
  const repo = { full_name: 'example/demo' };
  const pr = {
    number: 7,
    title: 'feat(web): добавить иконки',
    state: 'open',
    merged: false,
    merged_at: null,
    merge_commit_sha: null,
    base: { ref: 'main', repo, sha: base },
    head: { ref: branch, repo, sha: head },
  };
  return { root, path: target.path, branch, head, run, pr };
}

function mockGh(
  pr,
  calls = [],
  checks = [{ name: 'checks', state: 'SUCCESS' }],
  files = [],
  remoteMain = pr.base?.sha,
) {
  return (...args) => {
    calls.push(args);
    if (args[0] === 'api') {
      if (String(args[3]).includes('/files')) return files.join('\n');
      if (String(args[3]).endsWith('/git/ref/heads/main')) return JSON.stringify({ object: { sha: remoteMain } });
      return JSON.stringify(pr);
    }
    if (args[1] === 'checks') return JSON.stringify(checks);
    if (args[0] === 'pr' && args[1] === 'merge') {
      pr.state = 'closed';
      pr.merged = true;
      pr.merged_at = '2026-01-01';
      pr.merge_commit_sha = 'f'.repeat(40);
      return '';
    }
    throw new Error('Неожиданный вызов gh: ' + args.join(' '));
  };
}

test('refuses merge from worktree with the PR branch checked out', (t) => {
  const { path, root, pr } = fixture(t);
  const calls = [];
  assert.throws(
    () => mergePr(path, ['7'], mockGh(pr, calls)),
    (error) =>
      /Ветка PR codex\/demo выписана в текущей worktree/.test(error.message) &&
      error.message.includes(`cd "${root}"`) &&
      error.message.includes('mise run merge-pr -- 7'),
  );
  assert.deepEqual(calls, [['api', '--hostname', 'github.com', 'repos/example/demo/pulls/7']]);
  assert.equal(pr.state, 'open');
});

test('merges squash from main without --delete-branch and prints managed cleanup steps', (t) => {
  const { root, path, branch, head, pr } = fixture(t, true);
  const calls = [];
  const output = [];
  const log = console.log;
  console.log = (...args) => output.push(args.join(' '));
  let result;
  try {
    result = mergePr(root, ['7'], mockGh(pr, calls));
  } finally {
    console.log = log;
  }
  assert.deepEqual(calls, [
    ['api', '--hostname', 'github.com', 'repos/example/demo/pulls/7'],
    ['pr', 'checks', '7', '--repo', 'github.com/example/demo', '--required', '--json', 'name,state'],
    [
      'api',
      '--hostname',
      'github.com',
      'repos/example/demo/pulls/7/files?per_page=100',
      '--paginate',
      '--jq',
      '.[] | .filename, .previous_filename // empty',
    ],
    ['api', '--hostname', 'github.com', 'repos/example/demo/git/ref/heads/main'],
    ['api', '--hostname', 'github.com', 'repos/example/demo/git/ref/heads/main'],
    ['pr', 'merge', '7', '--repo', 'github.com/example/demo', '--squash', '--match-head-commit', head],
    ['api', '--hostname', 'github.com', 'repos/example/demo/pulls/7'],
  ]);
  assert.ok(calls.flat().every((arg) => arg !== '--delete-branch'));
  assert.equal(result.sha, head);
  assert.equal(result.branch, branch);
  assert.equal(result.mergeCommitSha, 'f'.repeat(40));
  assert.equal(result.worktreePath, path);
  assert.equal(result.managed, true);
  assert.match(result.steps.join('\n'), /mise run worktree-cleanup -- 7 --dry-run/);
  assert.match(result.steps.join('\n'), /mise run worktree-cleanup -- 7 --apply/);
  assert.match(result.steps.join('\n'), /рекурсивно/);
  assert.doesNotMatch(result.steps.join('\n'), /git branch -d/);
  const text = output.join('\n');
  assert.match(text, /PR #7 слит squash-коммитом f{40}/);
  assert.match(text, /worktree-cleanup -- 7 --dry-run/);
});

test('prints Orca and manual cleanup steps for an unregistered linked worktree', (t) => {
  const { root, path, branch, head, pr } = fixture(t, false);
  const result = mergePr(root, ['7'], mockGh(pr));
  assert.equal(result.worktreePath, path);
  assert.equal(result.managed, false);
  const steps = result.steps.join('\n');
  assert.match(steps, /после завершения сессии/i);
  assert.match(steps, /orca worktree rm --worktree path:/);
  assert.match(steps, /worktree-cleanup -- 7 --external/);
  const removeRef = `git -C "${root}" update-ref -d "refs/heads/${branch}" ${head}`;
  assert.ok(steps.includes(removeRef));
  assert.ok(steps.indexOf('orca worktree rm') < steps.indexOf(removeRef));
  assert.doesNotMatch(steps, /git branch -d/);
  assert.doesNotMatch(steps, /git worktree remove/);
});

test('prints branch-only cleanup steps when no worktree holds the PR branch', (t) => {
  const { root, path, branch, head, pr } = fixture(t, false);
  git(root, 'worktree', 'remove', path);
  const result = mergePr(root, ['7'], mockGh(pr));
  assert.equal(result.worktreePath, null);
  assert.equal(result.managed, false);
  const steps = result.steps.join('\n');
  const removeRef = `git -C "${root}" update-ref -d "refs/heads/${branch}" ${head}`;
  assert.ok(steps.includes(removeRef));
  assert.doesNotMatch(steps, /git branch -d/);
  assert.doesNotMatch(steps, /orca worktree rm/);
});

test('requires explicit acknowledgement for production bundle changes', (t) => {
  const blocked = fixture(t);
  const blockedCalls = [];
  assert.throws(
    () =>
      mergePr(
        blocked.root,
        ['7'],
        mockGh(
          blocked.pr,
          blockedCalls,
          [{ name: 'checks', state: 'SUCCESS' }],
          ['infrastructure/production/compose.yaml', 'docs/production.md'],
        ),
      ),
    (error) =>
      error.message.includes('infrastructure/production/compose.yaml') &&
      error.message.includes('docs/production.md#синхронизация-конфигурации') &&
      error.message.includes('--accept-production-sync'),
  );
  assert.ok(!blockedCalls.some((call) => call[1] === 'merge'));

  const accepted = fixture(t);
  const result = mergePr(
    accepted.root,
    ['7', '--accept-production-sync'],
    mockGh(accepted.pr, [], [{ name: 'checks', state: 'SUCCESS' }], ['infrastructure/production/compose.yaml']),
  );
  assert.deepEqual(result.productionChanges, ['infrastructure/production/compose.yaml']);
});

test('ignores production files outside the server bundle list', (t) => {
  const { root, pr } = fixture(t);
  const result = mergePr(
    root,
    ['7'],
    mockGh(pr, [], [{ name: 'checks', state: 'SUCCESS' }], ['infrastructure/production/monitor.sh']),
  );
  assert.deepEqual(result.productionChanges, []);
});

test('rejects fork, wrong base, closed PR, mismatched SHA and bad arguments', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  for (const [object, key, value] of [
    [pr.head, 'repo', null],
    [pr.base, 'ref', 'release'],
    [pr.base, 'sha', 'bad'],
    [pr, 'merged', true],
    [pr, 'state', 'closed'],
    [pr.head, 'sha', 'bad'],
  ]) {
    const saved = object[key];
    object[key] = value;
    assert.throws(() => mergePr(root, ['7'], mockGh(pr, calls)), /Неверный PR|Ожидался открытый PR/);
    object[key] = saved;
  }
  assert.throws(() => mergePr(root, ['abc'], mockGh(pr)), /merge-pr/);
  assert.throws(() => mergePr(root, ['7', '--delete-branch'], mockGh(pr)), /merge-pr/);
  assert.throws(
    () => mergePr(root, ['7', '--accept-production-sync', '--accept-production-sync'], mockGh(pr)),
    /merge-pr/,
  );
  assert.ok(calls.every((call) => call[0] === 'api'));
});

test('fails without confirmation and does not claim success', (t) => {
  const { root, pr } = fixture(t);
  const gh = (...args) => {
    if (args[0] === 'api') {
      if (String(args[3]).endsWith('/git/ref/heads/main')) return JSON.stringify({ object: { sha: pr.base.sha } });
      return JSON.stringify(pr);
    }
    if (args[1] === 'checks') return JSON.stringify([{ name: 'checks', state: 'SUCCESS' }]);
    return '';
  };
  assert.throws(() => mergePr(root, ['7'], gh), /Нет подтверждения merge/);
  assert.equal(pr.state, 'open');
});

test('refuses merge when main advanced past the PR base', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  assert.throws(
    () => mergePr(root, ['7'], mockGh(pr, calls, undefined, undefined, 'b'.repeat(40))),
    (error) =>
      error.message.includes('отстаёт от main') &&
      error.message.includes('git fetch origin main && git rebase origin/main') &&
      error.message.includes('повторите merge-pr'),
  );
  assert.ok(!calls.some((call) => call[1] === 'merge'));
  assert.equal(pr.state, 'open');
});

function advancedMainGh(pr, calls, main, comparison) {
  const fallback = mockGh(pr, calls, undefined, undefined, main);
  return (...args) => {
    if (args[0] === 'api' && String(args[3]).includes(`/compare/${pr.base.sha}...${main}`)) {
      calls.push(args);
      return JSON.stringify(comparison);
    }
    return fallback(...args);
  };
}

test('allows merge when main advanced only by release metadata', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  const output = [];
  const log = console.log;
  const main = 'b'.repeat(40);
  console.log = (...args) => output.push(args.join(' '));
  let result;
  try {
    result = mergePr(
      root,
      ['7'],
      advancedMainGh(pr, calls, main, {
        status: 'ahead',
        merge_base_commit: { sha: pr.base.sha },
        files: [
          { filename: 'version.txt' },
          { filename: 'CHANGELOG.md' },
          { filename: '.github/.release-please-manifest.json' },
        ],
      }),
    );
  } finally {
    console.log = log;
  }
  assert.equal(result.mergeCommitSha, 'f'.repeat(40));
  assert.match(output.join('\n'), /только на метаданные релиза/);
  assert.ok(calls.some((call) => call[1] === 'merge'));
});

test('rejects non-release or unconfirmable main advances even with metadata files', (t) => {
  for (const comparison of [
    { status: 'diverged', merge_base_commit: { sha: 'a'.repeat(40) }, files: [{ filename: 'version.txt' }] },
    { status: 'ahead', merge_base_commit: { sha: 'c'.repeat(40) }, files: [{ filename: 'version.txt' }] },
    {
      status: 'ahead',
      merge_base_commit: { sha: 'a'.repeat(40) },
      files: [{ filename: 'version.txt' }, { filename: 'apps/web/src/main.tsx' }],
    },
    {
      status: 'ahead',
      merge_base_commit: { sha: 'a'.repeat(40) },
      files: [{ filename: 'version.txt', previous_filename: 'old.txt' }],
    },
    {
      status: 'ahead',
      merge_base_commit: { sha: 'a'.repeat(40) },
      files: Array(300).fill({ filename: 'version.txt' }),
    },
  ]) {
    const { root, pr } = fixture(t);
    const calls = [];
    assert.throws(
      () => mergePr(root, ['7'], advancedMainGh(pr, calls, 'b'.repeat(40), comparison)),
      /отстаёт от main/,
    );
    assert.ok(!calls.some((call) => call[1] === 'merge'));
  }
});

test('refuses merge when main changes between base check and squash', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  const fallback = mockGh(pr, calls);
  let reads = 0;
  const gh = (...args) => {
    if (args[0] === 'api' && String(args[3]).endsWith('/git/ref/heads/main')) {
      reads += 1;
      calls.push(args);
      return JSON.stringify({ object: { sha: reads === 1 ? pr.base.sha : 'b'.repeat(40) } });
    }
    return fallback(...args);
  };
  assert.throws(() => mergePr(root, ['7'], gh), /Изменился main во время merge-pr/);
  assert.ok(!calls.some((call) => call[1] === 'merge'));
});

test('blocks invalid titles and missing or unsuccessful required checks before merge', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  const ok = { name: 'checks', state: 'SUCCESS' };
  for (const checks of [
    [],
    [{ ...ok, name: 'other' }],
    ...['IN_PROGRESS', 'FAILURE', 'CANCELLED', 'SKIPPED'].map((state) => [ok, { name: 'other', state }]),
  ]) {
    assert.throws(() => mergePr(root, ['7'], mockGh(pr, calls, checks)), /обязательных проверок/);
  }
  pr.title = 'Добавить иконки';
  assert.throws(() => mergePr(root, ['7'], mockGh(pr, calls)), /Conventional Commits/);
  assert.ok(!calls.some((call) => call[1] === 'merge'));
});

test('accepts skipped required check when the latest completed run on the same head succeeded', (t) => {
  const { root, head, pr } = fixture(t);
  const calls = [];
  let checkRunsUrl = '';
  const fallback = mockGh(pr, calls, [
    { name: 'checks', state: 'SUCCESS' },
    { name: 'title', state: 'SKIPPED' },
  ]);
  const gh = (...args) => {
    if (args[0] === 'api' && String(args[3]).includes('/check-runs?')) {
      checkRunsUrl = args[3];
      return [
        ['title', 'completed', 'success', '2026-01-01T00:00:00Z', '1'].join('\t'),
        ['title', 'completed', 'skipped', '2026-01-01T00:00:01Z', '2'].join('\t'),
      ].join('\n');
    }
    return fallback(...args);
  };
  const result = mergePr(root, ['7'], gh);
  assert.equal(result.sha, head);
  assert.match(checkRunsUrl, new RegExp(`/commits/${head}/check-runs`));
  assert.ok(calls.some((call) => call[1] === 'merge'));
});

test('rejects skipped required check when the latest completed run did not succeed', (t) => {
  const { root, pr } = fixture(t);
  const calls = [];
  const fallback = mockGh(pr, calls, [
    { name: 'checks', state: 'SUCCESS' },
    { name: 'title', state: 'SKIPPED' },
  ]);
  const gh = (...args) => {
    if (args[0] === 'api' && String(args[3]).includes('/check-runs?'))
      return [
        ['title', 'completed', 'success', '2026-01-01T00:00:00Z', '1'].join('\t'),
        ['title', 'completed', 'failure', '2026-01-01T00:00:01Z', '2'].join('\t'),
        ['title', 'completed', 'skipped', '2026-01-01T00:00:02Z', '3'].join('\t'),
      ].join('\n');
    return fallback(...args);
  };
  assert.throws(() => mergePr(root, ['7'], gh), /обязательных проверок/);
  assert.ok(!calls.some((call) => call[1] === 'merge'));
});

test('explains missing required checks and action_required release PRs', (t) => {
  const { root, pr } = fixture(t);
  const missing = (...args) => {
    if (args[0] === 'api') return JSON.stringify(pr);
    if (args[1] === 'checks') throw new Error('no checks reported on the branch');
    throw new Error('Неожиданный вызов gh: ' + args.join(' '));
  };
  assert.throws(
    () => mergePr(root, ['7'], missing),
    (error) => /нет обязательных проверок/i.test(error.message) && /RELEASE_PLEASE_TOKEN/.test(error.message),
  );
  const required = mockGh(pr, [], [{ name: 'checks', state: 'ACTION_REQUIRED' }]);
  assert.throws(
    () => mergePr(root, ['7'], required),
    (error) => /action_required/.test(error.message) && /RELEASE_PLEASE_TOKEN/.test(error.message),
  );
  pr.head.ref = 'release-please--branches--main';
  const releaseRequired = mockGh(pr, [], [{ name: 'other', state: 'SUCCESS' }]);
  assert.throws(
    () => mergePr(root, ['7'], releaseRequired),
    (error) => /release-please--branches--main|RELEASE_PLEASE_TOKEN/.test(error.message),
  );
});

function releaseFixture({ root, pr: original }, options = {}) {
  const pr = { ...original, base: { ...original.base }, head: { ...original.head } };
  const main = 'a'.repeat(40);
  pr.head.ref = 'release-please--branches--main';
  pr.base.sha = main;
  const calls = [];
  const fallback = mockGh(pr);
  let dispatched = false;
  const gh = (...args) => {
    calls.push(args);
    const path = args[3]?.replace('repos/example/demo/', '');
    if (args[0] !== 'api' || path === 'pulls/7') {
      if (dispatched && args[1] === 'checks' && options.failedChecks) return '[]';
      return fallback(...args);
    }
    assert.equal(args[2], 'github.com');
    if (path === 'git/ref/heads/main')
      return JSON.stringify({ object: { sha: dispatched && options.moved ? 'b'.repeat(40) : main } });
    if (path === `compare/${main}...${pr.head.sha}`)
      return JSON.stringify({
        status: 'ahead',
        merge_base_commit: { sha: main },
        files: [{ filename: 'version.txt' }],
        ...options.comparison,
      });
    if (path === 'actions/workflows/production.yml/dispatches') {
      assert.deepEqual(args.slice(4), [
        '-H',
        'X-GitHub-Api-Version: 2026-03-10',
        '-f',
        'ref=main',
        '-f',
        'inputs[tag]=preflight',
      ]);
      assert.equal(dispatched, false);
      dispatched = true;
      options.update?.(pr);
      return JSON.stringify({ workflow_run_id: options.missingId ? undefined : 42 });
    }
    assert.ok(dispatched);
    if (path === 'actions/runs/42')
      return JSON.stringify({
        id: 42,
        path: '.github/workflows/production.yml',
        event: 'workflow_dispatch',
        head_branch: 'main',
        head_sha: main,
        status: 'completed',
        conclusion: 'success',
        run_attempt: 1,
        ...options.run,
      });
    if (path === 'actions/runs/42/attempts/1/jobs')
      return JSON.stringify({ jobs: [{ name: 'deploy', conclusion: options.job ?? 'success' }] });
    throw new Error('Unexpected request: ' + path);
  };
  return { merge: () => mergePr(root, ['7'], gh), calls, pr, gh };
}

test('preflight waits for completion of the same dispatch', (t) => {
  const run = { status: 'queued', conclusion: null };
  const { pr, gh, calls } = releaseFixture(fixture(t), { run });
  releasePreflight('example/demo', pr, gh, () => {
    assert.equal(run.status, 'queued');
    run.status = 'completed';
    run.conclusion = 'success';
  });
  assert.equal(calls.filter((args) => args[3].endsWith('/runs/42')).length, 2);
});

test('release merge uses the dispatched preflight on remote main and rechecks before pinned squash', (t) => {
  const { merge, calls, pr } = releaseFixture(fixture(t));
  merge();
  assert.deepEqual(
    calls.map((args) => (args[0] === 'api' ? args[3].replace('repos/example/demo/', '') : args[1])),
    [
      'pulls/7',
      'checks',
      'git/ref/heads/main',
      `compare/${pr.base.sha}...${pr.head.sha}`,
      'actions/workflows/production.yml/dispatches',
      'actions/runs/42',
      'actions/runs/42/attempts/1/jobs',
      'checks',
      'pulls/7',
      'git/ref/heads/main',
      'merge',
      'pulls/7',
    ],
  );
  assert.deepEqual(calls.at(-2).slice(-2), ['--match-head-commit', pr.head.sha]);
});

test('release requires a current base and unchanged production files before dispatch', (t) => {
  const local = fixture(t);
  for (const comparison of [
    { status: 'diverged' },
    { files: [{ filename: 'infrastructure/production/deploy.sh' }] },
    { files: [{ filename: 'other', previous_filename: '.github/workflows/production.yml' }] },
    { files: Array(300).fill({ filename: 'other' }) },
  ]) {
    const { merge, calls } = releaseFixture(local, { comparison });
    assert.throws(merge, /отстаёт|docs\/production.md/);
    assert.ok(!calls.flat().some((arg) => arg.includes('dispatches') || arg === 'merge'));
  }
});

test('release refuses unrelated, unsuccessful, skipped or unconfirmed preflight and concurrent changes', (t) => {
  const local = fixture(t);
  for (const [options, pattern] of [
    [{ missingId: true }, /ID/],
    ...[
      { id: 43 },
      { head_sha: 'b'.repeat(40) },
      { path: 'other' },
      { event: 'push' },
      { head_branch: 'other' },
      { run_attempt: 2 },
    ].map((run) => [{ run }, /не соответствует/]),
    [{ run: { conclusion: 'failure' } }, /синхронизируйте.*docs\/production.md/],
    [{ job: 'skipped' }, /не пройден/],
    [{ moved: true }, /Изменился main/],
    [
      {
        update: (pr) => {
          pr.head.sha = 'c'.repeat(40);
        },
      },
      /PR изменился/,
    ],
    [
      {
        update: (pr) => {
          pr.base.sha = 'c'.repeat(40);
        },
      },
      /PR изменился/,
    ],
    [{ failedChecks: true }, /обязательных проверок/],
  ]) {
    const { merge, calls } = releaseFixture(local, options);
    assert.throws(merge, pattern);
    assert.ok(!calls.some((args) => args[1] === 'merge'));
  }
});
