import { execFileSync } from 'node:child_process';

export const repository = process.env.MINTYFLOW_GITHUB_REPO || 'deniskelin/MintyFlow';

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function ghEnvironment(env = process.env) {
  const debug = env.GODEBUG ?? '';
  if (debug.split(',').includes('http2client=0')) return env;
  return { ...env, GODEBUG: [debug, 'http2client=0'].filter(Boolean).join(',') };
}

export function ghJson(path, options = {}) {
  const args = ['api', path];
  if (options.paginate) args.push('--paginate');
  const attempts = options.attempts ?? 3;
  const delayMs = options.delayMs ?? 500;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const output = execFileSync('gh', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: options.timeout ?? 30_000,
        env: ghEnvironment(),
      });
      return JSON.parse(output);
    } catch (error) {
      lastError = error;
      if (attempt < attempts && delayMs > 0) sleep(delayMs);
    }
  }
  const detail = (lastError?.stderr || lastError?.message || '').toString().trim().split(/\r?\n/)[0];
  throw new Error(`Не удалось получить ${path} через gh: ${detail}`, { cause: lastError });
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

export function repositorySecrets() {
  try {
    const result = ghJson(`repos/${repository}/actions/secrets?per_page=100`);
    return Array.isArray(result.secrets) ? result.secrets.map((secret) => secret.name) : [];
  } catch {
    return null;
  }
}

export function commitCheckRuns(sha) {
  try {
    const result = ghJson(`repos/${repository}/commits/${sha}/check-runs?per_page=100`);
    return Array.isArray(result.check_runs) ? result.check_runs : [];
  } catch {
    return [];
  }
}

export function runsForHead(sha) {
  try {
    const result = ghJson(`repos/${repository}/actions/runs?head_sha=${sha}&per_page=30`);
    return Array.isArray(result.workflow_runs) ? result.workflow_runs : [];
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
  const id = run.id ?? run.database_id;
  const prefix = id ? '#' + id + ' ' : '';
  return `${prefix}${run.conclusion || run.status} ${run.head_sha?.slice(0, 7) || ''} ${run.created_at || ''}`.trim();
}
