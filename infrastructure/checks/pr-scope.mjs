import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDocsOnly } from './docs-only.mjs';

export const RELEASE_BRANCH = 'release-please--branches--main';
export const RELEASE_METADATA_FILES = ['.github/.release-please-manifest.json', 'CHANGELOG.md', 'version.txt'];
export const RELEASE_TITLE = /^chore\(main\): release \d+\.\d+\.\d+(?: \(#\d+\))?$/;

function normalize(files) {
  return files.map((file) => String(file).trim()).filter(Boolean);
}

export function isReleaseMetadataOnly(files) {
  const paths = normalize(files);
  return paths.length > 0 && paths.every((file) => RELEASE_METADATA_FILES.includes(file));
}

export function classifyPullRequest({ files, headRef = '', title = '', sameRepository = true }) {
  if (
    sameRepository &&
    headRef === RELEASE_BRANCH &&
    RELEASE_TITLE.test(title.trim()) &&
    isReleaseMetadataOnly(files)
  ) {
    return 'release';
  }
  return isDocsOnly(files) ? 'docs' : 'full';
}

export function classifyReleaseCommit({ files, subject = '' }) {
  return RELEASE_TITLE.test(subject.trim()) && isReleaseMetadataOnly(files) ? 'release' : 'full';
}

function main() {
  const files = readFileSync(0, 'utf8').split(/\r?\n/);
  const commit = process.argv.includes('--commit');
  const kind = commit
    ? classifyReleaseCommit({
        files,
        subject: process.env.COMMIT_SUBJECT ?? '',
      })
    : classifyPullRequest({
        files,
        headRef: process.env.PR_HEAD_REF ?? '',
        title: process.env.PR_TITLE ?? '',
        sameRepository: process.env.PR_SAME_REPOSITORY === 'true',
      });
  console.log(kind);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
