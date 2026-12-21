import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { publishRelease, releaseNotesFromChangelog } from './publish.mjs';

const SERVICES = ['api', 'web', 'migrate'];
const VERSION = 'v1.2.3';
const REVISION = 'a'.repeat(40);
const SECRET = 'ghp_1234567890abcdefghijklmnopqrstuvwxyz';
const DIGESTS = {
  api: `sha256:${'1'.repeat(64)}`,
  web: `sha256:${'2'.repeat(64)}`,
  migrate: `sha256:${'3'.repeat(64)}`,
};

function labels(service) {
  return {
    'org.opencontainers.image.source': 'https://github.com/deniskelin/MintyFlow',
    'org.opencontainers.image.version': VERSION,
    'org.opencontainers.image.revision': REVISION,
    'com.mintyflow.service': service,
  };
}

function manifest(services = SERVICES) {
  return (
    services.map((service) => `ghcr.io/deniskelin/mintyflow-${service}@${DIGESTS[service]}`).join('\n') +
    (services.length ? '\n' : '')
  );
}

function serviceFromRef(ref) {
  const service = SERVICES.find((name) => ref.includes(`mintyflow-${name}`));
  if (!service) throw new Error(`Unknown image reference: ${ref}`);
  return service;
}

function fixture(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mintyflow-publish-test-'));
  const diagnosticsPath = join(dir, 'diagnostics', 'release.json');
  const state = {
    manifest: options.manifest ?? null,
    published: false,
    remote: {},
    packages: {},
    labelsByDigest: new Map(),
    localLabels: {},
    pushes: { api: 0, web: 0, migrate: 0 },
  };
  for (const service of SERVICES) {
    state.localLabels[service] = options.localLabels?.[service] ?? labels(service);
    state.labelsByDigest.set(DIGESTS[service], state.localLabels[service]);
    state.remote[service] = options.remote?.[service] ?? null;
    state.packages[service] = state.remote[service] ? 'private' : 'missing';
  }
  Object.assign(state.packages, options.packages ?? {});
  for (const service of SERVICES) {
    if (options.remoteLabels?.[service]) {
      state.labelsByDigest.set(state.remote[service], options.remoteLabels[service]);
    }
  }
  const calls = [];
  const env = {
    MINTYFLOW_VERSION: VERSION,
    MINTYFLOW_REVISION: REVISION,
    GITHUB_REPOSITORY: 'deniskelin/MintyFlow',
    GITHUB_REPOSITORY_OWNER: 'deniskelin',
    GH_TOKEN: SECRET,
    MINTYFLOW_DIAGNOSTICS: diagnosticsPath,
    ...(options.env ?? {}),
  };

  function run(binary, args) {
    const command = [binary, ...args].join(' ');
    calls.push(command);
    if (binary === 'git') {
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return REVISION;
      if (args[0] === 'rev-parse' && args[1] === `refs/tags/${VERSION}^{commit}`) {
        return options.tagRevision ?? REVISION;
      }
    }
    if (binary === 'gh') {
      if (args[0] === 'release' && args[1] === 'view') {
        return JSON.stringify({
          isDraft: state.published ? false : (options.isDraft ?? true),
          tagName: options.tagName ?? VERSION,
          assets: state.manifest === null ? [] : [{ name: 'images.txt' }],
        });
      }
      if (args[0] === 'release' && args[1] === 'download') {
        const target = args[args.indexOf('-D') + 1];
        writeFileSync(join(target, 'images.txt'), state.manifest);
        return '';
      }
      if (args[0] === 'release' && args[1] === 'upload') {
        state.manifest = readFileSync(args[3], 'utf8');
        return '';
      }
      if (args[0] === 'release' && args[1] === 'edit') {
        if (options.editFailure) throw new Error(options.editFailure);
        if ((state.manifest?.trim().split('\n') ?? []).length !== 3) {
          throw new Error('Incomplete release manifest');
        }
        const notesIndex = args.indexOf('--notes-file');
        if (notesIndex >= 0) state.notes = readFileSync(args[notesIndex + 1], 'utf8');
        state.published = true;
        return '';
      }
      if (args[0] === 'api') {
        const service = serviceFromRef(args[1]);
        const visibility = state.packages[service];
        if (!visibility || visibility === 'missing') throw new Error('gh: Not Found (HTTP 404)');
        return visibility;
      }
    }
    if (binary === 'docker') {
      if (args[0] === 'buildx' && args[1] === 'imagetools') {
        const ref = args.at(-1);
        const service = serviceFromRef(ref);
        if (!state.remote[service]) throw new Error(`ERROR: ${ref}: not found`);
        return state.remote[service];
      }
      if (args[0] === 'image' && args[1] === 'inspect') {
        const ref = args[2];
        const service = serviceFromRef(ref);
        const imageLabels = ref.includes('@')
          ? state.labelsByDigest.get(ref.split('@')[1])
          : state.localLabels[service];
        if (!imageLabels) throw new Error(`Error: No such image: ${ref}`);
        return JSON.stringify(imageLabels);
      }
      if (args[0] === 'pull') {
        const ref = args.at(-1);
        if (!state.labelsByDigest.has(ref.split('@')[1])) throw new Error(`Failed to pull ${ref}`);
        return '';
      }
      if (args[0] === 'push') {
        const ref = args[1];
        const service = serviceFromRef(ref);
        state.pushes[service] += 1;
        if (state.pushes[service] <= (options.pushFailures?.[service] ?? 0)) {
          const configured = options.pushErrors?.[service];
          const message = typeof configured === 'function' ? configured(state.pushes[service]) : configured;
          throw new Error(message ?? `docker push ${ref} failed`);
        }
        state.remote[service] = DIGESTS[service];
        if (state.packages[service] === 'missing') state.packages[service] = 'private';
        return '';
      }
    }
    throw new Error(`Unexpected command: ${command}`);
  }

  return {
    calls,
    state,
    diagnosticsPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
    start: (overrides = {}) =>
      publishRelease({
        env,
        run,
        sleep: async () => {},
        retryDelayMs: 0,
        diagnosticsPath,
        ...overrides,
      }),
    diagnostics: async () => JSON.parse(readFileSync(diagnosticsPath, 'utf8')),
  };
}

test('publishes all three images once and undrafts only the complete release', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const result = await f.start();
  assert.equal(result.status, 'published');
  assert.equal(f.state.published, true);
  assert.deepEqual(f.state.pushes, { api: 1, web: 1, migrate: 1 });
  assert.equal(f.state.manifest, manifest());
  assert.equal(f.calls.filter((call) => call.startsWith('gh release edit ')).length, 1);
  const diagnostics = await f.diagnostics();
  assert.equal(diagnostics.status, 'published');
  assert.deepEqual(
    SERVICES.map((service) => diagnostics.services[service].status),
    ['pushed', 'pushed', 'pushed'],
  );
  assert(!JSON.stringify(diagnostics).includes(SECRET));
});

test('syncs release notes from the version section of CHANGELOG.md', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'mintyflow-notes-'));
  const changelogPath = join(directory, 'CHANGELOG.md');
  const changelog = [
    '# Changelog',
    '',
    '## [1.2.4](https://example.test/1.2.4) (2026-12-22)',
    '',
    '* Будущее изменение',
    '',
    '## [1.2.3](https://example.test/1.2.3) (2026-12-21)',
    '',
    '### Features',
    '',
    '* Основное изменение',
    '',
    '### Примечания к обновлению',
    '',
    '* Нужно войти заново',
    '',
    '## [1.2.2](https://example.test/1.2.2) (2026-12-20)',
    '',
  ].join('\n');
  writeFileSync(changelogPath, changelog);
  const f = fixture();
  t.after(() => {
    rmSync(directory, { recursive: true, force: true });
    f.cleanup();
  });
  await f.start({ changelogPath });
  assert.equal(f.state.published, true);
  assert.match(f.state.notes, /^## \[1\.2\.3\]/);
  assert.match(f.state.notes, /Примечания к обновлению/);
  assert.match(f.state.notes, /Нужно войти заново/);
  assert.doesNotMatch(f.state.notes, /1\.2\.4|1\.2\.2/);
  assert.match(f.calls.at(-1), /gh release edit v1\.2\.3 .*--notes-file /);
  assert.equal(
    releaseNotesFromChangelog(changelog, 'v1.2.4').trim(),
    '## [1.2.4](https://example.test/1.2.4) (2026-12-22)\n\n* Будущее изменение',
  );
  assert.equal(releaseNotesFromChangelog(changelog, 'v9.9.9'), null);
});

test('reuses confirmed digests on rerun without pushing images again', async (t) => {
  const f = fixture({
    manifest: manifest(),
    remote: { api: DIGESTS.api, web: DIGESTS.web, migrate: DIGESTS.migrate },
  });
  t.after(f.cleanup);
  const result = await f.start();
  assert.equal(result.status, 'published');
  assert.deepEqual(f.state.pushes, { api: 0, web: 0, migrate: 0 });
  assert(!f.calls.some((call) => call.startsWith('docker push ')));
  const diagnostics = await f.diagnostics();
  assert.deepEqual(
    SERVICES.map((service) => diagnostics.services[service].status),
    ['reused', 'reused', 'reused'],
  );
});

test('continues a partial release from the confirmed api digest', async (t) => {
  const f = fixture({
    manifest: manifest(['api']),
    remote: { api: DIGESTS.api },
    packages: { api: 'private', web: 'missing', migrate: 'missing' },
  });
  t.after(f.cleanup);
  await f.start();
  assert.deepEqual(f.state.pushes, { api: 0, web: 1, migrate: 1 });
  assert(!f.calls.some((call) => call.includes(`docker push ghcr.io/deniskelin/mintyflow-api:${VERSION}`)));
  assert.equal(f.state.manifest, manifest());
  const diagnostics = await f.diagnostics();
  assert.equal(diagnostics.services.api.status, 'reused');
  assert.equal(diagnostics.services.web.status, 'pushed');
  assert.equal(diagnostics.services.migrate.status, 'pushed');
});

test('adopts a matching image already present at the tag after an interrupted push', async (t) => {
  const f = fixture({
    remote: { api: DIGESTS.api },
    packages: { api: 'private', web: 'missing', migrate: 'missing' },
  });
  t.after(f.cleanup);
  await f.start();
  assert.deepEqual(f.state.pushes, { api: 0, web: 1, migrate: 1 });
  const diagnostics = await f.diagnostics();
  assert.equal(diagnostics.services.api.status, 'adopted');
  assert.equal(f.state.published, true);
});

test('refuses to overwrite a confirmed digest if the registry tag moved', async (t) => {
  const f = fixture({
    manifest: manifest(['api']),
    remote: { api: `sha256:${'f'.repeat(64)}` },
    packages: { api: 'private' },
  });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /подтверждённым дайджестом/);
  assert.deepEqual(f.state.pushes, { api: 0, web: 0, migrate: 0 });
  assert.equal(f.state.published, false);
  assert(!f.calls.some((call) => call.startsWith('gh release edit ')));
  const diagnostics = await f.diagnostics();
  assert.equal(diagnostics.status, 'failed');
});

test('refuses an existing tag with another revision label', async (t) => {
  const f = fixture({
    remote: { api: DIGESTS.api },
    packages: { api: 'private', web: 'missing', migrate: 'missing' },
    remoteLabels: { api: { ...labels('api'), 'org.opencontainers.image.revision': 'b'.repeat(40) } },
  });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /не соответствует релизу/);
  assert.deepEqual(f.state.pushes, { api: 0, web: 0, migrate: 0 });
  assert.equal(f.state.published, false);
  assert(!f.calls.some((call) => call.startsWith('gh release edit ')));
});

test('refuses a local image built for another version before pushing', async (t) => {
  const f = fixture({
    localLabels: { api: { ...labels('api'), 'org.opencontainers.image.version': 'v9.9.9' } },
  });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /не соответствует релизу/);
  assert.deepEqual(f.state.pushes, { api: 0, web: 0, migrate: 0 });
  assert.equal(f.state.published, false);
  assert(!f.calls.some((call) => call.startsWith('gh release edit ')));
});

test('refuses a tag that points to another commit', async (t) => {
  const f = fixture({ tagRevision: 'b'.repeat(40) });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /указывает на другой коммит/);
  assert(!f.calls.some((call) => call.startsWith('docker ')));
  assert.equal(f.state.published, false);
});

test('rejects a malformed or foreign manifest asset before touching the registry', async (t) => {
  const f = fixture({
    manifest: `ghcr.io/evil/mintyflow-api@sha256:${'1'.repeat(64)}\n`,
  });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /недопустимую строку/);
  assert.deepEqual(f.state.pushes, { api: 0, web: 0, migrate: 0 });
  assert.equal(f.state.published, false);
  assert(!f.calls.some((call) => call.startsWith('gh release edit ')));
});

test('refuses a public package before publishing an image', async (t) => {
  const f = fixture({ packages: { api: 'public' } });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /должен быть приватным/);
  assert.deepEqual(f.state.pushes, { api: 0, web: 0, migrate: 0 });
  assert.equal(f.state.published, false);
});

test('bounds push retries per image and keeps the draft with confirmed digests', async (t) => {
  const f = fixture({ pushFailures: { web: 99 } });
  t.after(f.cleanup);
  await assert.rejects(f.start(), /за 3 попытки/);
  assert.deepEqual(f.state.pushes, { api: 1, web: 3, migrate: 0 });
  assert.equal(f.state.published, false);
  assert.equal(f.state.manifest, manifest(['api']));
  assert(!f.calls.some((call) => call.startsWith('gh release edit ')));
  const diagnostics = await f.diagnostics();
  assert.equal(diagnostics.status, 'failed');
  assert.equal(diagnostics.services.web.attempts, 3);
  assert.equal(diagnostics.services.api.status, 'pushed');
});

test('recovers on a later push attempt within the retry limit', async (t) => {
  const f = fixture({ pushFailures: { api: 2 } });
  t.after(f.cleanup);
  await f.start();
  assert.deepEqual(f.state.pushes, { api: 3, web: 1, migrate: 1 });
  assert.equal(f.state.published, true);
  const diagnostics = await f.diagnostics();
  assert.equal(diagnostics.services.api.attempts, 3);
  assert.equal(diagnostics.services.api.status, 'pushed');
});

test('redacts tokens from diagnostics and errors', async (t) => {
  const f = fixture({
    pushFailures: { api: 99 },
    pushErrors: { api: () => `push failed with ${SECRET} Authorization: Bearer ${SECRET}` },
  });
  t.after(f.cleanup);
  await assert.rejects(
    f.start(),
    (error) => !error.message.includes(SECRET) && error.message.includes('[REDACTED]'),
  );
  const raw = readFileSync(f.diagnosticsPath, 'utf8');
  assert(!raw.includes(SECRET));
  assert(raw.includes('[REDACTED]'));
});
