import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  commitCheckRuns,
  latestRelease,
  openPullRequests,
  releaseDrafts,
  repository,
  repositorySecrets,
  runSummary,
  runsForHead,
  workflowRuns,
} from './github.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const releaseBranch = 'release-please--branches--main';

function git(...args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export function localVersion() {
  try {
    return readFileSync(resolve(root, 'version.txt'), 'utf8').trim();
  } catch {
    return '';
  }
}

export function productionBundleChanges(base, target, read = git) {
  if (!base || !target || base === target) return [];
  return read('diff', '--name-only', `${base}..${target}`, '--', 'infrastructure/production')
    .split(/\r?\n/)
    .filter(Boolean);
}

export function compareVersions(left, right) {
  const parts = (value) =>
    String(value ?? '')
      .replace(/^v/, '')
      .split('.')
      .slice(0, 3)
      .map((part) => {
        const number = Number.parseInt(part, 10);
        return Number.isFinite(number) ? number : 0;
      });
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) < (b[index] ?? 0) ? -1 : 1;
  }
  return 0;
}

function primaryWorktree() {
  const line = git('worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .find((item) => item.startsWith('worktree '));
  return line ? line.slice('worktree '.length).trim() : '';
}

const successfulCheck = new Set(['success', 'neutral', 'skipped']);

export function summarizeReleaseChecks(checkRuns, runs) {
  const normalizedRuns = Array.isArray(runs) ? runs : [];
  const actionRequired = normalizedRuns.some(
    (run) =>
      String(run.event ?? '').toLowerCase() === 'pull_request' &&
      String(run.status ?? '').toLowerCase() === 'completed' &&
      String(run.conclusion ?? '').toLowerCase() === 'action_required',
  );
  const checkRunsList = Array.isArray(checkRuns) ? checkRuns : [];
  const checks = checkRunsList.filter((run) => run.name === 'checks');
  if (checks.length === 0) {
    if (actionRequired)
      return {
        state: 'action-required',
        text: 'ожидают подтверждения (action_required) — проверьте секрет RELEASE_PLEASE_TOKEN и права Actions',
      };
    const pendingRun = normalizedRuns.some(
      (run) =>
        String(run.event ?? '').toLowerCase() === 'pull_request' &&
        ['queued', 'in_progress', 'waiting', 'requested', 'pending'].includes(
          String(run.status ?? '').toLowerCase(),
        ),
    );
    if (pendingRun) return { state: 'pending', text: 'checks: запущены или ожидают выполнения' };
    return {
      state: 'missing',
      text: 'обязательная проверка checks не появилась — проверьте секрет RELEASE_PLEASE_TOKEN и права Actions',
    };
  }
  const states = checks.map((run) => String(run.conclusion || run.status || 'unknown').toLowerCase());
  if (states.some((state) => !successfulCheck.has(state) && state !== 'in_progress' && state !== 'queued')) {
    return { state: 'failed', text: `checks: ${states.join(', ')}` };
  }
  if (states.every((state) => successfulCheck.has(state))) return { state: 'success', text: 'checks: success' };
  return { state: 'pending', text: `checks: ${states.join(', ')}` };
}

function releasePullRequestStatus(pull) {
  if (!pull) return null;
  const checks = summarizeReleaseChecks(commitCheckRuns(pull.head.sha), runsForHead(pull.head.sha));
  return {
    number: pull.number,
    title: pull.title,
    draft: pull.draft === true,
    checks,
  };
}

export function collectReleaseStatus() {
  const release = latestRelease();
  const drafts = releaseDrafts();
  const releaseRuns = workflowRuns('release.yml');
  const productionRuns = workflowRuns('production.yml');
  const releasePullRequest = releasePullRequestStatus(
    openPullRequests().find((pull) => pull.head?.ref === releaseBranch),
  );
  const secrets = repositorySecrets();
  const lastSuccessfulProduction = productionRuns.find(
    (run) => String(run.conclusion ?? '').toLowerCase() === 'success',
  );
  const releaseTarget = releaseRuns.find((run) => run.head_sha)?.head_sha;
  return {
    repository,
    release,
    drafts,
    releasePullRequest,
    releaseSecret: secrets === null ? 'unknown' : secrets.includes('RELEASE_PLEASE_TOKEN') ? 'present' : 'missing',
    releaseRuns,
    productionRuns,
    productionBundleChanges: productionBundleChanges(lastSuccessfulProduction?.head_sha, releaseTarget),
    local: {
      head: git('rev-parse', '--short', 'HEAD'),
      describe: git('describe', '--tags', '--always', '--dirty'),
      version: localVersion(),
      branch: git('branch', '--show-current'),
      mainPath: primaryWorktree(),
      remaining: git('log', '--oneline', '--max-count=5'),
    },
  };
}

export function renderReleaseStatus(status) {
  const lines = [];
  lines.push(`Репозиторий: ${status.repository}`);
  if (status.release) {
    const assets = (status.release.assets || []).map((asset) => asset.name);
    lines.push(
      `Последний релиз: ${status.release.tag_name} (${status.release.published_at || status.release.created_at})${
        assets.includes('images.txt') ? ', images.txt есть' : ', images.txt отсутствует'
      }`,
    );
  } else {
    lines.push('Последний релиз: не найден или gh не авторизован');
  }
  lines.push(
    status.drafts.length
      ? `Черновики: ${status.drafts.map((draft) => draft.tag_name).join(', ')}`
      : 'Черновики: нет',
  );
  if (status.releaseSecret) {
    const labels = {
      present: 'настроен',
      missing: 'отсутствует — проверки релизного PR Release Please не запустятся автоматически',
      unknown: 'не удалось проверить',
    };
    lines.push(`Секрет RELEASE_PLEASE_TOKEN: ${labels[status.releaseSecret] ?? status.releaseSecret}`);
  }
  lines.push(
    status.releasePullRequest
      ? `Релизный PR: #${status.releasePullRequest.number} ${status.releasePullRequest.title}${
          status.releasePullRequest.draft ? ' (черновик)' : ''
        }`
      : 'Релизный PR: нет',
  );
  if (status.releasePullRequest?.checks) {
    lines.push(`Проверки релизного PR: ${status.releasePullRequest.checks.text}`);
  }
  lines.push(`Выпуск: ${runSummary(status.releaseRuns[0])}`);
  lines.push(`Продакшен: ${runSummary(status.productionRuns[0])}`);
  lines.push(
    `Локально: version.txt ${status.local.version || '?'}, HEAD ${status.local.head || '?'} (${status.local.describe || '?'})`,
  );
  const lastReleaseRun = status.releaseRuns?.[0];
  const releaseActive = ['queued', 'in_progress', 'waiting', 'requested', 'pending'].includes(
    String(lastReleaseRun?.status ?? '').toLowerCase(),
  );
  const releaseFailed = ['failure', 'timed_out', 'cancelled', 'startup_failure'].includes(
    String(lastReleaseRun?.conclusion ?? '').toLowerCase(),
  );
  const draftTags = (status.drafts || []).map((draft) => draft.tag_name).join(', ');
  if (status.release?.tag_name && status.local.version) {
    const latest = status.release.tag_name.replace(/^v/, '');
    if (latest !== status.local.version) {
      const { branch, mainPath } = status.local;
      const localAhead = compareVersions(status.local.version, latest) > 0;
      if (branch && branch !== 'main') {
        const primary = mainPath ? ` ${mainPath}` : '';
        const explicit = mainPath ? ` (git -C "${mainPath}" pull --ff-only origin main)` : '';
        lines.push(
          `Внимание: локальная версия ${status.local.version} относится к отдельной worktree (${branch}) и отличается от релиза ${latest}; после слияния ветки это ожидаемо — обновите основную копию${primary}: git pull --ff-only origin main${explicit}`,
        );
      } else if (localAhead) {
        if (releaseActive) {
          lines.push(
            `Выпуск ещё не завершён: локальная версия ${status.local.version} опережает последний опубликованный релиз ${latest}; дождитесь публикации или проверьте запуск выпуска.`,
          );
        } else {
          lines.push(
            `Локальная версия ${status.local.version} новее последнего опубликованного релиза ${latest}; если выпуск не идёт, проверьте запуск выпуска и черновики.`,
          );
        }
      } else {
        lines.push(
          `Внимание: локальная версия ${status.local.version} отличается от релиза ${latest}; обновите рабочую копию: git pull --ff-only origin main`,
        );
      }
    }
  }
  if (draftTags && releaseFailed) {
    lines.push(
      `Внимание: запуск выпуска завершился ${lastReleaseRun.conclusion}, а черновик ${draftTags} не опубликован; при ошибке verify действуйте по docs/production.md#провал-verify-после-создания-тега, при ошибке публикации повторите запуск по docs/production.md#политика-выпуска.`,
    );
  } else if (draftTags && !releaseActive && status.release) {
    const staleDrafts = status.drafts
      .map((draft) => draft.tag_name)
      .filter((tag) => tag !== status.release.tag_name);
    if (staleDrafts.length) {
      lines.push(
        `Внимание: остался неопубликованный черновик ${staleDrafts.join(', ')}; удалите его вместе с тегом только после проверки нового релиза по docs/production.md#провал-verify-после-создания-тега.`,
      );
    }
  }
  const production = status.productionRuns[0];
  if (production && production.conclusion && production.conclusion !== 'success') {
    lines.push(`Внимание: последний запуск продакшена завершился со статусом ${production.conclusion}`);
  }
  if (Array.isArray(status.productionBundleChanges) && status.productionBundleChanges.length) {
    lines.push(
      `Внимание: после последнего успешного деплоя изменился серверный комплект (${status.productionBundleChanges.join(
        ', ',
      )}); синхронизируйте его на сервере по docs/production.md до деплоя.`,
    );
  }
  return lines;
}

function main() {
  const status = collectReleaseStatus();
  for (const line of renderReleaseStatus(status)) console.log(line);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка release-status: ${error.message}`);
    process.exitCode = 1;
  }
}
