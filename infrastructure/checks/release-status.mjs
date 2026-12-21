import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestRelease, openPullRequests, releaseDrafts, repository, runSummary, workflowRuns } from './github.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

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

function isLinkedWorktree() {
  const gitDir = git('rev-parse', '--git-dir');
  const commonDir = git('rev-parse', '--git-common-dir');
  return Boolean(gitDir && commonDir && resolve(root, gitDir) !== resolve(root, commonDir));
}

export function localUpdateHint(local = {}) {
  const branch = local.branch || 'main';
  if (local.linkedWorktree) {
    return `текущая копия — связанная worktree на ветке ${branch}; после слияния PR удалите её и обновите основную рабочую копию main из origin/main`;
  }
  if (branch !== 'main') {
    return `текущая ветка ${branch}, а не main; переключитесь на main и обновите её из origin/main`;
  }
  return 'обновите рабочую копию: git pull --ff-only origin main';
}

export function collectReleaseStatus() {
  const release = latestRelease();
  const drafts = releaseDrafts();
  const releaseRuns = workflowRuns('release.yml');
  const productionRuns = workflowRuns('production.yml');
  const releasePullRequest =
    openPullRequests().find((pull) => pull.head?.ref === 'release-please--branches--main') || null;
  return {
    repository,
    release,
    drafts,
    releasePullRequest: releasePullRequest
      ? {
          number: releasePullRequest.number,
          title: releasePullRequest.title,
          draft: releasePullRequest.draft === true,
        }
      : null,
    releaseRuns,
    productionRuns,
    local: {
      head: git('rev-parse', '--short', 'HEAD'),
      describe: git('describe', '--tags', '--always', '--dirty'),
      branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
      linkedWorktree: isLinkedWorktree(),
      version: localVersion(),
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
  lines.push(
    status.releasePullRequest
      ? `Релизный PR: #${status.releasePullRequest.number} ${status.releasePullRequest.title}${
          status.releasePullRequest.draft ? ' (черновик)' : ''
        }`
      : 'Релизный PR: нет',
  );
  lines.push(`Выпуск: ${runSummary(status.releaseRuns[0])}`);
  lines.push(`Продакшен: ${runSummary(status.productionRuns[0])}`);
  lines.push(
    `Локально: version.txt ${status.local.version || '?'}, HEAD ${status.local.head || '?'} (${status.local.describe || '?'})`,
  );
  if (status.release?.tag_name && status.local.version) {
    const latest = status.release.tag_name.replace(/^v/, '');
    if (latest !== status.local.version) {
      lines.push(
        `Внимание: локальная версия ${status.local.version} отличается от релиза ${latest}; ${localUpdateHint(status.local)}`,
      );
    }
  }
  const production = status.productionRuns[0];
  if (production && production.conclusion && production.conclusion !== 'success') {
    lines.push(`Внимание: последний запуск продакшена завершился со статусом ${production.conclusion}`);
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
