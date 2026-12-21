import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const SERVICES = ['api', 'web', 'migrate'];
const REGISTRY = 'ghcr.io/deniskelin';
const MANIFEST = 'images.txt';
const VERSION_PATTERN = /^v[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const REVISION_PATTERN = /^[0-9a-f]{40}$/;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
const MANIFEST_LINE_PATTERN = /^ghcr\.io\/deniskelin\/mintyflow-(api|web|migrate)@(sha256:[0-9a-f]{64})$/;
const PUSH_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000;

export function releaseNotesFromChangelog(markdown, version) {
  const label = String(version ?? '').replace(/^v/, '');
  if (!label) return null;
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heading = new RegExp(`^## \\[?${escaped}\\]?(?:\\(|\\s|$)`);
  const lines = String(markdown ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return null;
  let end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  if (end < 0) end = lines.length;
  const notes = lines.slice(start, end).join('\n').trim();
  return notes ? `${notes}\n` : null;
}

class FatalError extends Error {}

function imageName(service) {
  return `${REGISTRY}/mintyflow-${service}`;
}

function parseManifest(text) {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const manifest = new Map();
  for (const line of lines) {
    const match = MANIFEST_LINE_PATTERN.exec(line);
    if (!match) throw new FatalError('Файл images.txt содержит недопустимую строку.');
    const [, service, digest] = match;
    if (manifest.has(service)) throw new FatalError(`Файл images.txt содержит повтор образа ${service}.`);
    manifest.set(service, digest);
  }
  const digests = [...manifest.values()];
  if (new Set(digests).size !== digests.length) {
    throw new FatalError('Файл images.txt содержит одинаковые дайджесты разных образов.');
  }
  return manifest;
}

function renderManifest(manifest, complete = false) {
  if (complete && SERVICES.some((service) => !manifest.has(service))) {
    throw new FatalError('Не подтверждены все образы релиза.');
  }
  if (complete && manifest.size !== SERVICES.length) {
    throw new FatalError('Файл images.txt содержит лишние образы.');
  }
  const digests = [...manifest.values()];
  if (new Set(digests).size !== digests.length) {
    throw new FatalError('Файл images.txt содержит одинаковые дайджесты разных образов.');
  }
  const lines = [];
  for (const service of SERVICES) {
    const digest = manifest.get(service);
    if (!digest) continue;
    if (!DIGEST_PATTERN.test(digest)) throw new FatalError(`Недопустимый дайджест образа ${service}.`);
    lines.push(`${imageName(service)}@${digest}`);
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}

function sanitize(value, secrets) {
  let text = String(value ?? '');
  for (const secret of secrets) {
    if (secret) text = text.replaceAll(secret, '[REDACTED]');
  }
  return text
    .replace(/github_pat_[A-Za-z0-9_]+/g, '[REDACTED]')
    .replace(/gh[pousr]_[A-Za-z0-9_]+/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
    .replace(/(Authorization:\s*)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)[^@\s/]+@/g, '$1[REDACTED]@');
}

function isNotFound(error) {
  return /not found|manifest unknown|name unknown|HTTP 404|404 Not Found/i.test(error?.message ?? '');
}

function execute(binary, args) {
  try {
    return execFileSync(binary, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message).trim();
    throw new Error(`Команда ${binary} ${args.join(' ')} завершилась с ошибкой: ${detail}`, { cause: error });
  }
}

export async function publishRelease(options = {}) {
  const env = options.env ?? process.env;
  const run = options.run ?? execute;
  const sleep = options.sleep ?? delay;
  const version = env.MINTYFLOW_VERSION ?? '';
  const revision = env.MINTYFLOW_REVISION ?? '';
  const repo = env.GITHUB_REPOSITORY || 'deniskelin/MintyFlow';
  const owner = env.GITHUB_REPOSITORY_OWNER || repo.split('/')[0];
  const secrets = [env.GH_TOKEN, env.GITHUB_TOKEN].filter(Boolean);
  const maxAttempts = options.attempts ?? PUSH_ATTEMPTS;
  const retryDelay = options.retryDelayMs ?? RETRY_DELAY_MS;
  const diagnosticsPath = options.diagnosticsPath ?? env.MINTYFLOW_DIAGNOSTICS ?? 'release-diagnostics.json';
  const ownedWorkdir = !options.workdir;
  const workdir = options.workdir ?? mkdtempSync(join(tmpdir(), 'mintyflow-publish-'));
  const diagnostics = {
    version: version || null,
    revision: revision || null,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    services: Object.fromEntries(
      SERVICES.map((service) => [service, { status: 'pending', digest: null, attempts: 0 }]),
    ),
    error: null,
  };

  const tagRef = (service) => `${imageName(service)}:${version}`;

  function packageVisibility(service) {
    const path = `/users/${owner}/packages/container/mintyflow-${service}`;
    try {
      return run('gh', ['api', path, '--jq', '.visibility']);
    } catch (error) {
      if (/HTTP 404/.test(error.message)) return null;
      throw error;
    }
  }

  function requirePrivatePackage(service) {
    const visibility = packageVisibility(service);
    if (visibility === null) throw new FatalError(`Пакет mintyflow-${service} не найден в GHCR.`);
    if (visibility !== 'private') throw new FatalError(`Пакет mintyflow-${service} в GHCR должен быть приватным.`);
  }

  function existsPrivatePackage(service) {
    const visibility = packageVisibility(service);
    if (visibility === null) return false;
    if (visibility !== 'private') throw new FatalError(`Пакет mintyflow-${service} в GHCR должен быть приватным.`);
    return true;
  }

  function remoteTagDigest(service) {
    const ref = tagRef(service);
    let raw;
    try {
      raw = run('docker', ['buildx', 'imagetools', 'inspect', '--format', '{{.Manifest.Digest}}', ref]);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    const digest = raw.replace(/^"|"$/g, '').trim();
    if (!DIGEST_PATTERN.test(digest)) {
      throw new FatalError(`Реестр вернул недопустимый дайджест для ${ref}.`);
    }
    return digest;
  }

  function inspectLabels(imageRef) {
    const raw = run('docker', ['image', 'inspect', imageRef, '--format', '{{json .Config.Labels}}']);
    let labels;
    try {
      labels = JSON.parse(raw);
    } catch {
      throw new FatalError(`Не удалось прочитать метки образа ${imageRef}.`);
    }
    if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
      throw new FatalError(`Образ ${imageRef} не содержит меток.`);
    }
    return labels;
  }

  function verifyImageLabels(service, imageRef, labels) {
    const expected = {
      'org.opencontainers.image.source': 'https://github.com/deniskelin/MintyFlow',
      'org.opencontainers.image.version': version,
      'org.opencontainers.image.revision': revision,
      'com.mintyflow.service': service,
    };
    for (const [name, value] of Object.entries(expected)) {
      if (labels[name] !== value) {
        throw new FatalError(`Образ ${imageRef} не соответствует релизу ${version}: метка ${name}.`);
      }
    }
  }

  function verifyLocalImage(service) {
    const ref = tagRef(service);
    verifyImageLabels(service, ref, inspectLabels(ref));
  }

  function verifyDigestImage(service, digest) {
    const ref = `${imageName(service)}@${digest}`;
    run('docker', ['pull', '--quiet', ref]);
    verifyImageLabels(service, ref, inspectLabels(ref));
  }

  function releaseInfo() {
    let info;
    try {
      info = JSON.parse(
        run('gh', ['release', 'view', version, '--repo', repo, '--json', 'isDraft,tagName,assets']),
      );
    } catch (error) {
      throw new FatalError(`Не удалось прочитать черновик релиза ${version}: ${error.message}`);
    }
    if (!info || typeof info !== 'object' || !Array.isArray(info.assets)) {
      throw new FatalError(`Не удалось прочитать черновик релиза ${version}.`);
    }
    return info;
  }

  function uploadManifest(manifest, complete) {
    const path = join(workdir, MANIFEST);
    writeFileSync(path, renderManifest(manifest, complete));
    run('gh', ['release', 'upload', version, path, '--repo', repo, '--clobber']);
  }

  try {
    if (!VERSION_PATTERN.test(version)) {
      throw new FatalError('Ожидается стабильный тег вида v0.0.0 в MINTYFLOW_VERSION.');
    }
    if (!REVISION_PATTERN.test(revision)) {
      throw new FatalError('Ожидается SHA коммита в MINTYFLOW_REVISION.');
    }
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
      throw new FatalError('Число попыток публикации должно быть от 1 до 5.');
    }
    const head = run('git', ['rev-parse', 'HEAD']);
    if (head !== revision) throw new FatalError('Текущий коммит не совпадает с проверенным коммитом релиза.');
    const tagged = run('git', ['rev-parse', `refs/tags/${version}^{commit}`]);
    if (tagged !== revision) throw new FatalError(`Тег ${version} указывает на другой коммит.`);
    let release = releaseInfo();
    if (!release.isDraft || release.tagName !== version) {
      throw new FatalError(`Релиз ${version} должен быть черновиком с тем же тегом.`);
    }
    const changelogPath = options.changelogPath ?? resolve('CHANGELOG.md');
    const notesPath = join(workdir, 'release-notes.md');
    let notesFile = null;
    if (existsSync(changelogPath)) {
      const notes = releaseNotesFromChangelog(readFileSync(changelogPath, 'utf8'), version);
      if (notes) {
        writeFileSync(notesPath, notes);
        notesFile = notesPath;
      }
    }
    let manifest = new Map();
    if (release.assets.some((asset) => asset.name === MANIFEST)) {
      run('gh', ['release', 'download', version, '--repo', repo, '-p', MANIFEST, '-D', workdir]);
      manifest = parseManifest(readFileSync(join(workdir, MANIFEST), 'utf8'));
    }

    for (const service of SERVICES) {
      const state = diagnostics.services[service];
      const ref = tagRef(service);
      const confirmed = manifest.get(service);
      if (confirmed) {
        requirePrivatePackage(service);
        const remote = remoteTagDigest(service);
        if (remote !== confirmed) {
          throw new FatalError(`Тег ${ref} в реестре не совпадает с подтверждённым дайджестом ${confirmed}.`);
        }
        verifyDigestImage(service, confirmed);
        state.status = 'reused';
        state.digest = confirmed;
        console.log(`Образ ${service} уже подтверждён: ${confirmed}`);
        continue;
      }
      verifyLocalImage(service);
      const packageExists = existsPrivatePackage(service);
      const remote = packageExists ? remoteTagDigest(service) : null;
      if (remote) {
        verifyDigestImage(service, remote);
        manifest.set(service, remote);
        state.status = 'adopted';
        state.digest = remote;
        if (manifest.size < SERVICES.length) uploadManifest(manifest, false);
        console.log(`Образ ${service} уже находится в реестре и подтверждён: ${remote}`);
        continue;
      }
      let published = null;
      let lastError = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        state.attempts = attempt;
        let pushError = null;
        try {
          run('docker', ['push', ref]);
        } catch (error) {
          if (error instanceof FatalError) throw error;
          pushError = error;
        }
        if (!pushError) {
          try {
            const digest = remoteTagDigest(service);
            if (!digest) throw new Error(`Тег ${ref} не найден в реестре после отправки.`);
            verifyDigestImage(service, digest);
            published = digest;
            break;
          } catch (error) {
            if (error instanceof FatalError) throw error;
            lastError = error;
          }
        } else {
          lastError = pushError;
          try {
            const digest = remoteTagDigest(service);
            if (digest) {
              verifyDigestImage(service, digest);
              published = digest;
              break;
            }
          } catch (error) {
            if (error instanceof FatalError) throw error;
            lastError = error;
          }
        }
        if (attempt < maxAttempts) {
          console.log(
            `Повтор публикации ${service} через ${retryDelay * attempt} мс (попытка ${attempt + 1} из ${maxAttempts}).`,
          );
          await sleep(retryDelay * attempt);
        }
      }
      if (!published) {
        throw new FatalError(
          `Не удалось опубликовать образ ${ref} за ${maxAttempts} попытки: ${lastError?.message ?? 'неизвестная ошибка'}`,
        );
      }
      requirePrivatePackage(service);
      manifest.set(service, published);
      state.status = 'pushed';
      state.digest = published;
      if (manifest.size < SERVICES.length) uploadManifest(manifest, false);
      console.log(`Образ ${service} опубликован: ${published}`);
    }

    const finalManifest = renderManifest(manifest, true);
    for (const service of SERVICES) {
      const confirmed = manifest.get(service);
      requirePrivatePackage(service);
      const remote = remoteTagDigest(service);
      if (remote !== confirmed) {
        throw new FatalError(`Тег ${tagRef(service)} изменился до завершения публикации.`);
      }
    }
    release = releaseInfo();
    if (!release.isDraft || release.tagName !== version) {
      throw new FatalError(`Релиз ${version} должен оставаться черновиком до завершения публикации.`);
    }
    writeFileSync(join(workdir, MANIFEST), finalManifest);
    run('gh', ['release', 'upload', version, join(workdir, MANIFEST), '--repo', repo, '--clobber']);
    run('gh', [
      'release',
      'edit',
      version,
      '--repo',
      repo,
      '--draft=false',
      '--latest',
      '--verify-tag',
      ...(notesFile ? ['--notes-file', notesFile] : []),
    ]);
    diagnostics.status = 'published';
    console.log(`Релиз ${version} опубликован.`);
    return diagnostics;
  } catch (error) {
    const safe = sanitize(error?.message ?? String(error), secrets);
    diagnostics.status = 'failed';
    diagnostics.error = safe;
    console.error('Ошибка публикации:', safe);
    throw new Error(safe, { cause: error });
  } finally {
    diagnostics.finishedAt = new Date().toISOString();
    try {
      mkdirSync(dirname(diagnosticsPath), { recursive: true });
      writeFileSync(diagnosticsPath, `${JSON.stringify(diagnostics, null, 2)}\n`);
    } catch (error) {
      console.error('Не удалось сохранить диагностику:', sanitize(error.message, secrets));
    }
    if (ownedWorkdir) rmSync(workdir, { recursive: true, force: true });
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await publishRelease();
}
