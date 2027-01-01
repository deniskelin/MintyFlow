import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  extractActions,
  validateDocsOnlyChecks,
  validateWorkflowInvariants,
  verifyActions,
  workflowFiles,
} from './actions.mjs';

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

describe('workflow invariants', () => {
  test('accepts repository workflows', () => {
    const workflows = workflowFiles().map((file) => ({ file, source: readFileSync(file, 'utf8') }));
    assert.deepEqual(validateWorkflowInvariants(workflows), []);
  });

  test('guards shortened checks wiring for docs-only PRs', () => {
    const file = workflowFiles().find((path) => path.endsWith('checks.yml'));
    const source = readFileSync(file, 'utf8');
    assert.deepEqual(validateDocsOnlyChecks(source), []);

    const withoutBrowserGuard = source.replace(
      "  browser:\n    needs: [scope, weights]\n    if: needs.scope.outputs.kind == 'full'",
      '  browser:\n    needs: [scope, weights]',
    );
    assert.notEqual(withoutBrowserGuard, source);
    assert.match(validateDocsOnlyChecks(withoutBrowserGuard).join('\n'), /browser/);

    const withoutReleaseGuard = source.replace(
      "  release_check:\n    needs: scope\n    if: needs.scope.outputs.kind == 'release'",
      '  release_check:\n    needs: scope',
    );
    assert.notEqual(withoutReleaseGuard, source);
    assert.match(validateDocsOnlyChecks(withoutReleaseGuard).join('\n'), /release_check/);

    const withoutReleaseWebBuild = source.replace(
      '          -f compose.yaml -f infrastructure/compose/compose.cache.yaml build web',
      '          -f compose.yaml config --quiet',
    );
    assert.notEqual(withoutReleaseWebBuild, source);
    assert.match(validateDocsOnlyChecks(withoutReleaseWebBuild).join('\n'), /release_check.*web/);

    const withoutReleaseCache = source.replace(
      '      - uses: ./.github/actions/build-cache\n      - name: Собрать веб-клиент и проверить бюджет',
      '      - name: Собрать веб-клиент и проверить бюджет',
    );
    assert.notEqual(withoutReleaseCache, source);
    assert.match(validateDocsOnlyChecks(withoutReleaseCache).join('\n'), /release_check.*кэш/);

    const wrongAggregation = source.replace('docs_check=success', 'docs=success');
    assert.notEqual(wrongAggregation, source);
    assert.match(validateDocsOnlyChecks(wrongAggregation).join('\n'), /агрегирует/);

    const unsafeRunner = source.replaceAll(
      'github.event.pull_request.head.repo.full_name != github.repository',
      'false',
    );
    assert.notEqual(unsafeRunner, source);
    assert.match(validateDocsOnlyChecks(unsafeRunner).join('\n'), /fork PR/);

    const narrowedUx = source.replace(
      'node --test docs/ux-audit/*.test.mjs',
      'node --test docs/ux-audit/measure.test.mjs',
    );
    assert.notEqual(narrowedUx, source);
    assert.match(validateDocsOnlyChecks(narrowedUx).join('\n'), /UX-тесты/);

    const staleWeights = source.replace(
      'checks.yml -e pull_request -s success -L 10',
      'checks.yml -e pull_request -s success -L 1',
    );
    assert.notEqual(staleWeights, source);
    assert.match(validateDocsOnlyChecks(staleWeights).join('\n'), /weights/);

    const sharedProject = source.replace(
      'MINTYFLOW_TEST_PROJECT: mintyflow-test-${{ github.run_id }}-${{ github.run_attempt }}-backend',
      'MINTYFLOW_TEST_PROJECT: mintyflow-test',
    );
    assert.notEqual(sharedProject, source);
    assert.match(validateDocsOnlyChecks(sharedProject).join('\n'), /backend.*Compose-проект/);

    const missingImage = source.replace(
      'MIGRATE_IMAGE: mintyflow-test-${{ github.run_id }}-${{ github.run_attempt }}-operations-migrate',
      'MIGRATE_IMAGE: mintyflow-test-migrate',
    );
    assert.notEqual(missingImage, source);
    assert.match(validateDocsOnlyChecks(missingImage).join('\n'), /operations.*MIGRATE_IMAGE/);

    const commitClassification = source.replace(
      '\n          kind=full\n',
      '\n          kind=full\n          kind=$(printf "" | COMMIT_SUBJECT=x node infrastructure/checks/pr-scope.mjs --commit)\n',
    );
    assert.notEqual(commitClassification, source);
    assert.match(validateDocsOnlyChecks(commitClassification).join('\n'), /коммита релиза/);
  });

  test('rejects visibility guards and accidental triggers', () => {
    const failures = validateWorkflowInvariants([
      { file: '.github/workflows/checks.yml', source: 'on:\n  workflow_call:\n  push:\n' },
      { file: '.github/workflows/production.yml', source: 'on:\n  push:\n    branches: [main]\n' },
      { file: '.github/workflows/monitor.yml', source: 'on:\n  schedule:\n    - cron: "*/30 * * * *"\n' },
      { file: '.github/workflows/release.yml', source: 'on:\n  push:\n    branches: [main]\n' },
      { file: '.github/workflows/visual-baselines.yml', source: '    if: github.event.repository.private\n' },
    ]);
    const messages = failures.join('\n');
    assert.equal(failures.length, 6);
    assert.match(messages, /checks\.yml: push в main дублирует/);
    assert.match(messages, /production\.yml: ожидается только триггер workflow_dispatch/);
    assert.match(messages, /monitor\.yml: расписание запускает лишние job-ы/);
    assert.match(messages, /release\.yml: после публикации не запускает production\.yml/);
    assert.match(messages, /release\.yml: release-please-action не использует RELEASE_PLEASE_TOKEN/);
    assert.match(messages, /visual-baselines\.yml: условие github\.event\.repository\.private/);
  });
});
