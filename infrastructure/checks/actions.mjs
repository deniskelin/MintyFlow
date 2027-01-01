import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflowDir = join(root, '.github/workflows');
const pinned = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^@\s]+)?)@([0-9a-f]{40})$/;

export function extractActions(source, file = 'workflow') {
  const references = [];
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*(?:-\s*)?uses:\s*['"]?([^'"\s#]+)['"]?\s*(?:#.*)?$/.exec(line);
    if (!match) continue;
    const reference = match[1];
    if (reference.startsWith('./')) continue;
    const pinnedMatch = pinned.exec(reference);
    if (!pinnedMatch) {
      throw new Error(
        `${file}: действие «${reference}» должно быть закреплено полным 40-символьным SHA коммита (например, owner/action@0123... # v1.0.0).`,
      );
    }
    references.push({ action: pinnedMatch[1], revision: pinnedMatch[2], file });
  }
  return references;
}

export async function verifyActions(references, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const token = options.token ?? process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  const unique = new Map();
  for (const reference of references) {
    unique.set(`${reference.action}@${reference.revision}`, reference);
  }
  const failures = [];
  for (const reference of unique.values()) {
    const [owner, repository] = reference.action.split('/');
    let response;
    try {
      response = await fetchImpl(
        `https://api.github.com/repos/${owner}/${repository}/commits/${reference.revision}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'mintyflow-actions-check',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(options.timeout ?? 15_000),
        },
      );
    } catch {
      failures.push(`${reference.action}@${reference.revision} (${reference.file}): GitHub API недоступен`);
      continue;
    }
    if (!response.ok) {
      failures.push(
        `${reference.action}@${reference.revision} (${reference.file}): HTTP ${response.status}, коммит действия не найден`,
      );
    }
  }
  if (failures.length) throw new Error(`Недействительные ссылки на действия GitHub:\n${failures.join('\n')}`);
  return unique.size;
}

function workflowTriggers(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^on:\s*$/.test(line));
  if (start === -1) return [];
  const triggers = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\S/.test(line)) break;
    const match = /^ {2}([A-Za-z_][A-Za-z0-9_-]*):(?:\s|$)/.exec(line);
    if (match) triggers.push(match[1]);
  }
  return triggers;
}

function workflowPath(file) {
  return file.startsWith(root) ? file.slice(root.length + 1).replaceAll('\\', '/') : file;
}

function workflowJob(source, id) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${id}:`);
  if (start === -1) return null;
  const end = lines.findIndex((line, index) => index > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

export function validateDocsOnlyChecks(source) {
  const failures = [];
  const scope = workflowJob(source, 'scope');
  if (!scope || !scope.includes('kind: ${{ steps.scope.outputs.kind }}')) {
    failures.push('задание scope не публикует kind.');
  } else {
    if (!scope.includes('node infrastructure/checks/pr-scope.mjs')) {
      failures.push('задание scope не использует pr-scope.mjs.');
    }
    if (!scope.includes('.previous_filename')) {
      failures.push('задание scope не учитывает прежние имена переименованных файлов.');
    }
    if (scope.includes('--commit') || scope.includes('COMMIT_SUBJECT')) {
      failures.push(
        'задание scope не должно сокращать проверки коммита релиза: вызов из release.yml всегда полный.',
      );
    }
  }

  const forkGuard = 'github.event.pull_request.head.repo.full_name != github.repository';
  for (const id of [
    'scope',
    'quality',
    'backend',
    'operations',
    'scripts',
    'weights',
    'browser',
    'docs_check',
    'release_check',
    'checks',
  ]) {
    const job = workflowJob(source, id);
    if (job?.includes('vars.MINTYFLOW_RUNNER') && !job.includes(forkGuard)) {
      failures.push(`задание ${id} должно запускать fork PR на ubuntu-latest, а не на MINTYFLOW_RUNNER.`);
    }
  }

  for (const id of ['backend', 'operations']) {
    const job = workflowJob(source, id);
    if (!job) continue;
    const project = `mintyflow-test-\${{ github.run_id }}-\${{ github.run_attempt }}-${id}`;
    if (!job.includes(`MINTYFLOW_TEST_PROJECT: ${project}`)) {
      failures.push(`задание ${id} должно использовать уникальный Compose-проект запуска и job.`);
    }
    if (job.includes('-p mintyflow-test ')) {
      failures.push(`задание ${id} не должно использовать общий Compose-проект mintyflow-test.`);
    }
    if (id === 'operations') {
      for (const [name, suffix] of [
        ['API_IMAGE', 'api'],
        ['WEB_IMAGE', 'web'],
        ['MIGRATE_IMAGE', 'migrate'],
      ]) {
        if (!job.includes(`${name}: ${project}-${suffix}`)) {
          failures.push(`задание operations должно экспортировать ${name}=${project}-${suffix}.`);
        }
      }
    }
  }

  const scripts = workflowJob(source, 'scripts');
  if (scripts && !scripts.includes('node --test docs/ux-audit/*.test.mjs')) {
    failures.push('задание scripts должно запускать все UX-тесты docs/ux-audit/*.test.mjs.');
  }

  const weights = workflowJob(source, 'weights');
  if (weights && (!weights.includes('-L 10') || !weights.includes('browser (1)'))) {
    failures.push('задание weights должно искать замеры среди последних полных успешных запусков PR.');
  }

  const skipped = ['quality', 'backend', 'operations', 'scripts', 'weights', 'browser'];
  for (const id of skipped) {
    const job = workflowJob(source, id);
    if (!job) {
      failures.push(`нет задания ${id}.`);
      continue;
    }
    if (!/needs:\s*(?:scope|\[[^\]]*\bscope\b[^\]]*\])/.test(job)) {
      failures.push(`задание ${id} не зависит от scope.`);
    }
    if (!job.includes("if: needs.scope.outputs.kind == 'full'")) {
      failures.push(`задание ${id} не пропускается для сокращённых режимов.`);
    }
  }

  const docsCheck = workflowJob(source, 'docs_check');
  if (!docsCheck) {
    failures.push('нет задания docs_check для PR только с документацией.');
  } else {
    if (!/needs:\s*scope\b/.test(docsCheck)) failures.push('задание docs_check не зависит от scope.');
    if (!docsCheck.includes("if: needs.scope.outputs.kind == 'docs'")) {
      failures.push('задание docs_check не ограничено PR только с документацией.');
    }
    if (!docsCheck.includes('node infrastructure/checks/docs.mjs')) {
      failures.push('задание docs_check не запускает проверку документации.');
    }
  }

  const releaseCheck = workflowJob(source, 'release_check');
  if (!releaseCheck) {
    failures.push('нет задания release_check для релизного PR.');
  } else {
    if (!/needs:\s*scope\b/.test(releaseCheck)) failures.push('задание release_check не зависит от scope.');
    if (!releaseCheck.includes("if: needs.scope.outputs.kind == 'release'")) {
      failures.push('задание release_check не ограничено релизным режимом.');
    }
    if (!releaseCheck.includes('node infrastructure/checks/release-metadata.mjs')) {
      failures.push('задание release_check не проверяет метаданные релиза.');
    }
    if (!releaseCheck.includes('uses: ./.github/actions/build-cache')) {
      failures.push('задание release_check не использует общий кэш сборки для проверки бюджета.');
    }
    if (!releaseCheck.includes('compose.cache.yaml build web')) {
      failures.push('задание release_check не собирает web на версии релизного PR и не проверяет бюджет.');
    }
  }

  const resultChecks = workflowJob(source, 'checks');
  if (!resultChecks) {
    failures.push('нет итогового задания checks.');
  } else {
    if (!resultChecks.includes('KIND: ${{ needs.scope.outputs.kind }}')) {
      failures.push('итоговое задание checks не читает режим scope.');
    }
    if (!resultChecks.includes('RELEASE_CHECK: ${{ needs.release_check.result }}')) {
      failures.push('итоговое задание checks не читает результат release_check.');
    }
    const expected = [
      'expected="scope=success kind=docs docs_check=success release_check=skipped quality=skipped backend=skipped operations=skipped scripts=skipped browser=skipped weights=skipped"',
      'expected="scope=success kind=release docs_check=skipped release_check=success quality=skipped backend=skipped operations=skipped scripts=skipped browser=skipped weights=skipped"',
      'expected="scope=success kind=full docs_check=skipped release_check=skipped quality=success backend=success operations=success scripts=success browser=success weights=success"',
    ];
    for (const line of expected) {
      if (!resultChecks.includes(line)) {
        failures.push('итоговое задание checks неверно агрегирует результаты docs, release и полного режимов.');
        break;
      }
    }
  }
  return failures;
}

export function validateWorkflowInvariants(workflows) {
  const failures = [];
  const byName = new Map();
  for (const { file, source } of workflows) {
    const path = workflowPath(file);
    byName.set(basename(file), { path, source });
    if (source.includes('github.event.repository.private')) {
      failures.push(`${path}: условие github.event.repository.private отключит workflow в публичном репозитории.`);
    }
  }

  function requireWorkflow(name) {
    const workflow = byName.get(name);
    if (!workflow) failures.push(`${name}: workflow не найден.`);
    return workflow;
  }

  const checks = requireWorkflow('checks.yml');
  if (checks) {
    const triggers = workflowTriggers(checks.source);
    if (triggers.includes('push')) {
      failures.push(`${checks.path}: push в main дублирует проверки Pull Request.`);
    }
    if (!triggers.includes('workflow_call')) {
      failures.push(`${checks.path}: нет workflow_call для проверки коммита релиза.`);
    }
    if (/\njobs:\s*\n/.test(`\n${checks.source}`)) {
      for (const failure of validateDocsOnlyChecks(checks.source)) {
        failures.push(`${checks.path}: ${failure}`);
      }
    }
  }

  const production = requireWorkflow('production.yml');
  if (production) {
    const triggers = workflowTriggers(production.source);
    if (triggers.length !== 1 || triggers[0] !== 'workflow_dispatch') {
      failures.push(
        `${production.path}: ожидается только триггер workflow_dispatch, найдено: ${triggers.join(', ') || 'нет'}.`,
      );
    }
  }

  const monitor = requireWorkflow('monitor.yml');
  if (monitor && workflowTriggers(monitor.source).includes('schedule')) {
    failures.push(`${monitor.path}: расписание запускает лишние job-ы; постоянный мониторинг работает на сервере.`);
  }

  const release = requireWorkflow('release.yml');
  if (release) {
    if (!release.source.includes('gh workflow run production.yml')) {
      failures.push(`${release.path}: после публикации не запускает production.yml.`);
    }
    if (!release.source.includes('secrets.RELEASE_PLEASE_TOKEN')) {
      failures.push(
        `${release.path}: release-please-action не использует RELEASE_PLEASE_TOKEN, поэтому проверки релизного PR не запустятся автоматически.`,
      );
    }
  }

  return failures;
}

export function workflowFiles(dir = workflowDir) {
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => join(dir, name));
}

async function main() {
  const workflows = workflowFiles().map((file) => ({ file, source: readFileSync(file, 'utf8') }));
  const invariantFailures = validateWorkflowInvariants(workflows);
  if (invariantFailures.length) {
    throw new Error(`Нарушены инварианты workflow:\n${invariantFailures.join('\n')}`);
  }
  const actionDir = join(root, '.github/actions');
  for (const dir of readdirSync(actionDir, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = join(actionDir, dir.name, 'action.yml');
    workflows.push({ file, source: readFileSync(file, 'utf8') });
  }
  const references = workflows.flatMap(({ file, source }) => extractActions(source, file.slice(root.length + 1)));
  const count = await verifyActions(references);
  console.log(
    `Проверено уникальных закреплённых действий GitHub Actions: ${count}. Инварианты workflow соблюдены.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка проверки действий: ${error.message}`);
    process.exitCode = 1;
  });
}
