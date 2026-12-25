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

function primaryWorktree() {
  const line = git('worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .find((item) => item.startsWith('worktree '));
  return line ? line.slice('worktree '.length).trim() : '';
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
      const { branch, mainPath } = status.local;
      if (branch && branch !== 'main') {
        const primary = mainPath ? ` ${mainPath}` : '';
        const explicit = mainPath ? ` (git -C "${mainPath}" pull --ff-only origin main)` : '';
        lines.push(
          `Внимание: локальная версия ${status.local.version} относится к отдельной worktree (${branch}) и отличается от релиза ${latest}; после слияния ветки это ожидаемо — обновите основную копию${primary}: git pull --ff-only origin main${explicit}`,
        );
      } else {
        lines.push(
          `Внимание: локальная версия ${status.local.version} отличается от релиза ${latest}; обновите рабочую копию: git pull --ff-only origin main`,
        );
      }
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
