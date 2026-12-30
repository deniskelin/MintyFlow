import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function validateReleaseMetadata({ version, manifest, changelog }) {
  const failures = [];
  const current = String(version).trim();
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(current)) {
    failures.push('version.txt должен содержать версию SemVer без префикса v.');
  }

  let parsed;
  try {
    parsed = JSON.parse(String(manifest));
  } catch {
    failures.push('.github/.release-please-manifest.json не является корректным JSON.');
  }
  if (parsed !== undefined && parsed?.['.'] !== current) {
    failures.push('Версия в .github/.release-please-manifest.json не совпадает с version.txt.');
  }

  const escaped = current.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp('^## \\[' + escaped + '\\](?:\\(|$)', 'm').test(String(changelog))) {
    failures.push('В CHANGELOG.md нет заголовка раздела для версии ' + current + '.');
  }
  return failures;
}

function readReleaseMetadata(rootDir = root) {
  return {
    version: readFileSync(resolve(rootDir, 'version.txt'), 'utf8'),
    manifest: readFileSync(resolve(rootDir, '.github/.release-please-manifest.json'), 'utf8'),
    changelog: readFileSync(resolve(rootDir, 'CHANGELOG.md'), 'utf8'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = validateReleaseMetadata(readReleaseMetadata());
  if (failures.length) {
    console.error('Ошибки метаданных релиза:\n' + failures.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('Метаданные релиза согласованы: v' + readFileSync(resolve(root, 'version.txt'), 'utf8').trim());
  }
}
