import assert from 'node:assert/strict';
import test from 'node:test';
import { validateReleaseMetadata } from './release-metadata.mjs';

const valid = {
  version: '2.33.0\n',
  manifest: JSON.stringify({ '.': '2.33.0' }),
  changelog: '# Changelog\n\n## [2.33.0](https://example.test/compare) (2026-12-30)\n',
};

test('accepts matching version, manifest and changelog heading', () => {
  assert.deepEqual(validateReleaseMetadata(valid), []);
});

test('rejects invalid or mismatched release metadata', () => {
  assert.match(validateReleaseMetadata({ ...valid, version: 'v2.33.0\n' }).join('\n'), /SemVer/);
  assert.match(
    validateReleaseMetadata({ ...valid, manifest: JSON.stringify({ '.': '2.32.0' }) }).join('\n'),
    /не совпадает с version\.txt/,
  );
  assert.match(validateReleaseMetadata({ ...valid, manifest: '{' }).join('\n'), /корректным JSON/);
  assert.match(
    validateReleaseMetadata({ ...valid, changelog: '# Changelog\n\n## [2.32.0]\n' }).join('\n'),
    /нет заголовка раздела/,
  );
});
