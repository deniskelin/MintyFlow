import { execFileSync } from 'node:child_process';

export const repository = process.env.MINTYFLOW_GITHUB_REPO || 'deniskelin/MintyFlow';

export function ghJson(path, options = {}) {
  const args = ['api', path];
  if (options.paginate) args.push('--paginate');
  try {
    const output = execFileSync('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    });
    return JSON.parse(output);
  } catch (error) {
    const detail = (error.stderr || error.message || '').toString().trim().split(/\r?\n/)[0];
    throw new Error(`Не удалось получить ${path} через gh: ${detail}`, { cause: error });
  }
}

export function latestRelease() {
  try {
    return ghJson(`repos/${repository}/releases/latest`);
  } catch {
    return null;
  }
}

export function releaseDrafts() {
  try {
    const releases = ghJson(`repos/${repository}/releases?per_page=30`);
    return releases.filter((release) => release.draft);
  } catch {
    return [];
  }
}

export function openPullRequests() {
  try {
    const pulls = ghJson(`repos/${repository}/pulls?state=open&per_page=100`);
    return Array.isArray(pulls) ? pulls : [];
  } catch {
    return [];
  }
}

export function workflowRuns(workflow, limit = 3) {
  try {
    const result = ghJson(`repos/${repository}/actions/workflows/${workflow}/runs?per_page=${limit}`);
    return result.workflow_runs || [];
  } catch {
    return [];
  }
}

export function runSummary(run) {
  if (!run) return 'нет запусков';
  return `${run.conclusion || run.status} ${run.head_sha?.slice(0, 7) || ''} ${run.created_at || ''}`.trim();
}
