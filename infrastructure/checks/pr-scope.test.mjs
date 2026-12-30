import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPullRequest, classifyReleaseCommit, isReleaseMetadataOnly, RELEASE_BRANCH } from './pr-scope.mjs';

const releaseFiles = ['.github/.release-please-manifest.json', 'CHANGELOG.md', 'version.txt'];

test('classifies markdown-only PR as docs', () => {
  assert.equal(classifyPullRequest({ files: ['docs/guides/development.md', 'README.md'] }), 'docs');
});

test('classifies a release-please PR with only release metadata as release', () => {
  assert.equal(
    classifyPullRequest({
      files: [...releaseFiles, ''],
      headRef: RELEASE_BRANCH,
      title: 'chore(main): release 2.33.0',
      sameRepository: true,
    }),
    'release',
  );
  assert.equal(
    classifyPullRequest({
      files: releaseFiles,
      headRef: 'feature/main',
      title: 'chore(main): release 2.33.0',
      sameRepository: true,
    }),
    'full',
  );
  assert.equal(
    classifyPullRequest({
      files: releaseFiles,
      headRef: RELEASE_BRANCH,
      title: 'chore(main): release 2.33.0',
      sameRepository: false,
    }),
    'full',
  );
  assert.equal(
    classifyPullRequest({
      files: [...releaseFiles, 'apps/web/src/main.tsx'],
      headRef: RELEASE_BRANCH,
      title: 'chore(main): release 2.33.0',
      sameRepository: true,
    }),
    'full',
  );
  assert.equal(
    classifyPullRequest({
      files: releaseFiles,
      headRef: RELEASE_BRANCH,
      title: 'feat(web): release notes',
      sameRepository: true,
    }),
    'full',
  );
});

test('classifies a merged release commit by metadata-only diff and subject', () => {
  assert.equal(
    classifyReleaseCommit({
      files: releaseFiles,
      subject: 'chore(main): release 2.33.0 (#536)',
    }),
    'release',
  );
  assert.equal(
    classifyReleaseCommit({
      files: [...releaseFiles, 'apps/web/src/app.tsx'],
      subject: 'chore(main): release 2.33.0 (#536)',
    }),
    'full',
  );
  assert.equal(
    classifyReleaseCommit({
      files: releaseFiles,
      subject: 'feat(web): добавить иконки',
    }),
    'full',
  );
});

test('requires at least one release metadata file and rejects docs', () => {
  assert.equal(isReleaseMetadataOnly([]), false);
  assert.equal(isReleaseMetadataOnly(['version.txt']), true);
  assert.equal(isReleaseMetadataOnly(['CHANGELOG.md', 'docs/design/app-icons.md']), false);
});
