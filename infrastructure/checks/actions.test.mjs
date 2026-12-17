import { describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { extractActions, verifyActions } from './actions.mjs';

const sha = '0123456789abcdef0123456789abcdef01234567';

describe('GitHub Actions references', () => {
  test('extracts pinned actions and ignores local workflow calls', () => {
    const references = extractActions(
      `
      steps:
        - uses: actions/checkout@${sha} # v7.0.1
        - uses: owner/repo/subdir@${sha}
        - uses: ./.github/workflows/checks.yml
        - name: regular step
          run: echo ok
      `,
      '.github/workflows/checks.yml',
    );
    assert.deepEqual(references, [
      { action: 'actions/checkout', revision: sha, file: '.github/workflows/checks.yml' },
      { action: 'owner/repo/subdir', revision: sha, file: '.github/workflows/checks.yml' },
    ]);
  });

  test('rejects tags, short SHAs and malformed references', () => {
    for (const reference of ['actions/checkout@v4', 'actions/checkout@abcdef1', 'actions/checkout@' + sha + '0']) {
      assert.throws(() => extractActions(`- uses: ${reference}`, 'workflow.yml'), /полным 40-символьным SHA/);
    }
    assert.throws(() => extractActions('- uses: @123', 'workflow.yml'), /полным 40-символьным SHA/);
  });

  test('verifies unique commit SHAs through GitHub API and reports missing commits', async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, authorization: options.headers.Authorization });
      return { ok: !url.includes('missing'), status: url.includes('missing') ? 404 : 200 };
    };
    const references = [
      { action: 'owner/repo/subdir', revision: sha, file: 'a.yml' },
      { action: 'owner/repo', revision: sha, file: 'b.yml' },
    ];
    assert.equal(await verifyActions(references, { fetchImpl, token: 'secret-token' }), 2);
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, new RegExp(`/repos/owner/repo/commits/${sha}$`));
    assert.equal(calls[0].authorization, 'Bearer secret-token');
    await assert.rejects(
      verifyActions([{ action: 'owner/missing', revision: sha, file: 'c.yml' }], { fetchImpl }),
      /HTTP 404/,
    );
  });
});
