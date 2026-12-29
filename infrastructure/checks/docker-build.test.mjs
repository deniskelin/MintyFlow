import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { captureBuildLog, inspectBuild, networkSummary, retryBuild } from './docker-build.mjs';
import { composeTaskArgs, taskSteps } from './test-compose.mjs';

test('retry waits three times at most and returns the last build status', async () => {
  const delays = [];
  let runs = 0;
  const run = () => ({ status: ++runs === 4 ? 0 : 1, tail: 'Lockfile is up to date\nread ECONNRESET' });
  assert.equal(await retryBuild(run, (ms) => delays.push(ms)), 0);
  assert.deepEqual(delays, [2000, 8000, 16000]);
  runs = 0;
  assert.equal(
    await retryBuild(
      () => {
        runs++;
        return { status: 1, tail: 'unexpected status code: 503' };
      },
      () => {},
    ),
    1,
  );
  assert.equal(runs, 4);
});

test('retries transient BuildKit lease loss during Docker build', async () => {
  const delays = [];
  let runs = 0;
  for (const tail of [
    '#11 ERROR: lease "z7dphegicrufn4z6zc2p9308f": not found',
    'target setup: failed to solve: lease "thqayw9vsmjlfpa0xe5052v7k": not found',
    '#16 [web dependencies] RUN pnpm install\n#16 CANCELED\ntarget setup: failed to solve: lease "4hagbzt8p7v1c2ofkfrtlbj2s": not found',
  ]) {
    runs = 0;
    delays.length = 0;
    const status = await retryBuild(
      () => ({ status: ++runs === 2 ? 0 : 1, tail }),
      (ms) => delays.push(ms),
    );
    assert.equal(status, 0);
    assert.equal(runs, 2);
    assert.deepEqual(delays, [2000]);
  }
});

test('build logs stay out of stdout and failures show the tail', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'p0-docker-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'build.log');
  let stdout = '';
  let stderr = '';
  const quiet = captureBuildLog({
    logFile: file,
    verbose: false,
    stdout: { write: (value) => (stdout += value) },
    stderr: { write: (value) => (stderr += value) },
  });
  quiet.write('stdout', 'step 1\n');
  quiet.write('stderr', 'step 2\n');
  quiet.flush(0);
  assert.equal(stdout, '');
  assert.equal(stderr, '');
  assert.match(readFileSync(file, 'utf8'), /step 1\nstep 2/);
  quiet.flush(1);
  assert.equal(stdout, '');
  assert.match(stderr, /Сборка Docker не удалась/);
  assert.match(stderr, /step 1\nstep 2/);

  let verboseOut = '';
  let verboseErr = '';
  const verbose = captureBuildLog({
    logFile: file,
    header: '$ docker build\n',
    verbose: true,
    stdout: { write: (value) => (verboseOut += value) },
    stderr: { write: (value) => (verboseErr += value) },
  });
  verbose.write('stdout', 'streamed out\n');
  verbose.write('stderr', 'streamed err\n');
  verbose.flush(1);
  assert.equal(verboseOut, 'streamed out\n');
  assert.match(verboseErr, /streamed err\n/);
  assert.match(verboseErr, /полный журнал/);
  assert.match(readFileSync(file, 'utf8'), /^\$ docker build\nstreamed out\nstreamed err/);
});

test('unknown, permanent and interrupted failures never retry', async () => {
  for (const tail of [
    'x509',
    '401 Unauthorized',
    'checksum mismatch',
    'ERR_PNPM_OUTDATED_LOCKFILE',
    'ENOSPC',
    'canceled',
  ]) {
    assert.equal(await retryBuild(() => ({ status: 1, tail: 'ETIMEDOUT\n' + tail }), assert.fail), 1);
  }
  for (const status of [0, 1, null, 130]) {
    assert.equal(
      await retryBuild(() => ({ status, tail: status === 1 ? 'tsc failed' : 'EAI_AGAIN' }), assert.fail),
      status ?? 1,
    );
  }
});

test('lint separates build from running checks', () => {
  const project = 'p0-docker';
  assert.deepEqual(taskSteps('lint', project), [
    composeTaskArgs(project, 'build', 'checks'),
    composeTaskArgs(project, 'run', '--rm', '--no-deps', 'checks'),
  ]);
});

test('diagnostics omit values and reject authenticated proxies and unsafe mirrors', () => {
  const args = { MINTYFLOW_CACHE_ID: 'private-id', HTTP_PROXY: 'http://example.invalid:7890' };
  assert.doesNotMatch(networkSummary(args), /private-id|example/);
  for (const overrides of [
    { HTTP_PROXY: 'https://user@example.invalid' },
    { HTTPS_PROXY: 'http://example.invalid/?key=example' },
    { NPM_REGISTRY: 'http://example.invalid' },
    { PRISMA_ENGINES_MIRROR: 'invalid' },
    { MINTYFLOW_CACHE_ID: 'bad/path' },
  ])
    assert.throws(
      () => networkSummary({ ...args, ...overrides }),
      (error) => !/example|bad\/path/.test(error.message),
    );
});

test('Compose resolves shared build args for application, tests and Linux browser', (t) => {
  if (spawnSync('docker', ['compose', 'version']).status !== 0) return t.skip('Docker Compose unavailable');
  const dir = mkdtempSync(join(tmpdir(), 'p0-docker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'env');
  writeFileSync(file, 'http_proxy=http://lower.invalid\nhttps_proxy=http://lower.invalid\nno_proxy=localhost\n');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(path|systemroot|home|programfiles|programdata|appdata|localappdata|userprofile|temp|tmp)$/i.test(key),
    ),
  );
  Object.assign(env, {
    HTTP_PROXY: 'http://upper.invalid',
    NPM_REGISTRY: 'https://npm.invalid',
    PRISMA_ENGINES_MIRROR: 'https://prisma.invalid',
    NODE_IMAGE: 'test.invalid/node:24',
    CADDY_IMAGE: 'test.invalid/caddy:2',
    MINTYFLOW_CACHE_ID: 'p0-docker',
    PLAYWRIGHT_VERSION: '1.66.0',
  });
  const prefix = [
    ...composeTaskArgs('p0-docker'),
    '-f',
    'infrastructure/compose/compose.linux-e2e.yaml',
    '--env-file',
    file,
    '--profile',
    'telegram',
  ];
  const result = spawnSync('docker', [...prefix, 'config', '--format', 'json'], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(inspectBuild(prefix, env), /HTTP proxy да/);
  const { services } = JSON.parse(result.stdout);
  for (const name of ['api', 'web', 'telegram', 'migrate', 'checks', 'test', 'browser']) {
    const { build, environment } = services[name];
    for (const key of [
      'NODE_IMAGE',
      'CADDY_IMAGE',
      'MINTYFLOW_CACHE_ID',
      'NPM_REGISTRY',
      'PRISMA_ENGINES_MIRROR',
    ]) {
      assert.equal(build.args[key], env[key], name + ' ' + key);
    }
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']) {
      assert.equal(build.args[key], build.args[key.toLowerCase()]);
      assert.equal(environment?.[key], undefined);
    }
    assert.equal(build.args.HTTP_PROXY, env.HTTP_PROXY);
    assert.equal(build.args.HTTPS_PROXY, 'http://lower.invalid');
    assert.equal(build.args.NO_PROXY, 'localhost');
  }
  assert.equal(services.test.build.target, 'test');
  for (const volume of services.test.volumes ?? []) {
    const target = String(volume.target ?? '');
    assert.ok(
      !target.startsWith('/workspace/apps/api/src') && !target.startsWith('/workspace/apps/api/test'),
      'test-образ не должен перекрывать исходники и сгенерированный Prisma-клиент bind-mount-ами',
    );
  }
  assert.equal(services.browser.build.args.PLAYWRIGHT_VERSION, env.PLAYWRIGHT_VERSION);
});
