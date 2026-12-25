import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  copyLinuxSnapshots,
  parseVisualBaselinesArgs,
  runVisualBaselines,
  verifyBaselineSha,
} from './visual-baselines.mjs';

const sha = 'a10c955195dd72e1353c78e3cd1779d94cd12719';
const nextSha = 'b10c955195dd72e1353c78e3cd1779d94cd12719';

function tempDir(t, prefix) {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('parses visual baseline arguments', () => {
  assert.deepEqual(parseVisualBaselinesArgs([]), { help: false, ref: '', dir: '.local/visual-baselines' });
  assert.deepEqual(parseVisualBaselinesArgs(['--ref', 'opencode/ui', '--dir', 'tmp/snaps']), {
    help: false,
    ref: 'opencode/ui',
    dir: 'tmp/snaps',
  });
  assert.equal(parseVisualBaselinesArgs(['--help']).help, true);
  assert.throws(() => parseVisualBaselinesArgs(['--ref']), /--ref/);
  assert.throws(() => parseVisualBaselinesArgs(['--unknown']), /Неизвестный аргумент/);
});

test('verifies artifact SHA against local HEAD', () => {
  assert.equal(verifyBaselineSha(`${sha}\n`, sha), sha);
  assert.throws(() => verifyBaselineSha(nextSha, sha), /Артефакт снят с коммита/);
  assert.throws(() => verifyBaselineSha('not-a-sha', sha), /не содержит SHA/);
  assert.throws(() => verifyBaselineSha(sha, 'bad'), /локального HEAD/);
});

test('copies only linux snapshots into the three visual suites', (t) => {
  const repo = tempDir(t, 'mintyflow-visual-repo-');
  const download = tempDir(t, 'mintyflow-visual-download-');
  const suites = [
    ['visual.spec.mjs-snapshots', 'overview-390x844-dark-scenarios-linux.png'],
    ['journal-visual.spec.mjs-snapshots', 'journal-390x844-light-linux.png'],
    ['settings-visual.spec.mjs-snapshots', 'settings-390x844-dark-linux.png'],
  ];
  for (const [directory, linuxFile] of suites) {
    mkdirSync(join(download, directory), { recursive: true });
    writeFileSync(join(download, directory, linuxFile), `new-${linuxFile}`);
    writeFileSync(join(download, directory, linuxFile.replace('-linux.png', '-win32.png')), 'ignore');
    mkdirSync(join(repo, 'e2e', directory), { recursive: true });
    writeFileSync(join(repo, 'e2e', directory, linuxFile), 'old');
  }
  const copied = copyLinuxSnapshots(repo, download);
  assert.equal(copied.length, 3);
  for (const [directory, linuxFile] of suites) {
    assert.equal(readFileSync(join(repo, 'e2e', directory, linuxFile), 'utf8'), `new-${linuxFile}`);
    assert.equal(
      readFileSync(join(download, directory, linuxFile.replace('-linux.png', '-win32.png')), 'utf8'),
      'ignore',
    );
  }
  rmSync(join(download, 'settings-visual.spec.mjs-snapshots'), { recursive: true, force: true });
  assert.throws(() => copyLinuxSnapshots(repo, download), /нет каталога settings-visual/);
});

test('orchestrates dispatch, wait, SHA verification and copy', async (t) => {
  const repo = tempDir(t, 'mintyflow-visual-run-');
  const download = join(repo, '.local', 'visual-baselines');
  const calls = [];
  const logs = [];
  let listCalls = 0;
  let watched;
  const exec = (args) => {
    calls.push(args);
    if (args[0] === 'workflow') return '';
    if (args[0] === 'run' && args[1] === 'list') {
      listCalls += 1;
      return JSON.stringify(listCalls === 1 ? [{ databaseId: 100 }] : [{ databaseId: 100 }, { databaseId: 101 }]);
    }
    if (args[0] === 'run' && args[1] === 'download') {
      for (const [suite, file] of [
        ['visual.spec.mjs-snapshots', 'overview-390x844-dark-scenarios-linux.png'],
        ['journal-visual.spec.mjs-snapshots', 'journal-390x844-light-linux.png'],
        ['settings-visual.spec.mjs-snapshots', 'settings-390x844-dark-linux.png'],
      ]) {
        mkdirSync(join(download, suite), { recursive: true });
        writeFileSync(join(download, suite, file), 'png');
      }
      writeFileSync(join(download, 'linux-baselines-sha.txt'), `${sha}\n`);
      return '';
    }
    throw new Error(`unexpected gh args: ${args.join(' ')}`);
  };
  const git = (args) => {
    if (args[0] === 'rev-parse') return sha;
    if (args[0] === 'status') return ' M e2e/visual.spec.mjs-snapshots/overview-390x844-dark-scenarios-linux.png';
    throw new Error(`unexpected git args: ${args.join(' ')}`);
  };
  const result = await runVisualBaselines({
    repoRoot: repo,
    exec,
    git,
    watch: async (options) => {
      watched = options;
      return { exitCode: 0, summary: 'ok' };
    },
    sleep: async () => {},
    now: () => 0,
    log: (line) => logs.push(line),
  });
  assert.equal(result.runId, 101);
  assert.equal(result.sha, sha);
  assert.equal(result.copied.length, 3);
  assert.equal(result.changed.length, 1);
  assert.equal(watched.id, 101);
  assert.deepEqual(calls[0], [
    'run',
    'list',
    '--workflow',
    'visual-baselines.yml',
    '--limit',
    '20',
    '--json',
    'databaseId',
  ]);
  assert.deepEqual(calls[1], ['workflow', 'run', 'visual-baselines.yml', '--ref', 'main', '-f', `branch=${sha}`]);
  assert.ok(calls.some((args) => args[0] === 'run' && args[1] === 'download' && args.at(-1) === download));
  assert.ok(logs.some((line) => line.includes(`SHA подтверждён: ${sha}`)));
});

test('rejects a baseline artifact from another commit', async (t) => {
  const repo = tempDir(t, 'mintyflow-visual-mismatch-');
  const download = join(repo, '.local', 'visual-baselines');
  let listCalls = 0;
  const exec = (args) => {
    if (args[0] === 'workflow') return '';
    if (args[0] === 'run' && args[1] === 'list') {
      listCalls += 1;
      return JSON.stringify(listCalls === 1 ? [] : [{ databaseId: 101 }]);
    }
    if (args[0] === 'run' && args[1] === 'download') {
      mkdirSync(download, { recursive: true });
      writeFileSync(join(download, 'linux-baselines-sha.txt'), nextSha);
      return '';
    }
    throw new Error(`unexpected gh args: ${args.join(' ')}`);
  };
  const git = (args) => (args[0] === 'rev-parse' ? sha : '');
  await assert.rejects(
    runVisualBaselines({
      repoRoot: repo,
      exec,
      git,
      watch: async () => ({ exitCode: 0, summary: 'ok' }),
      sleep: async () => {},
      now: () => 0,
      log: () => {},
    }),
    /Артефакт снят с коммита/,
  );
});
