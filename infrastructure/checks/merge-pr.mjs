import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, repository, verifyManaged } from './managed-worktree.mjs';
import { worktreePlan } from './worktree.mjs';
import { releaseBranch, releasePreflight } from './merge-pr-preflight.mjs';
import { isReleaseMetadataOnly } from './pr-scope.mjs';

function github(...args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function ghErrorDetail(error) {
  return String(error?.stderr || error?.message || '')
    .trim()
    .split(/\r?\n/)[0];
}

function parseWorktrees(output) {
  return output
    .split('\0\0')
    .filter(Boolean)
    .map((block) => {
      const [path, ...fields] = block.split('\0');
      return { path: resolve(path.slice('worktree '.length)), fields };
    });
}

function validatePr(pr, number, repo) {
  const baseRepo = pr.base?.repo?.full_name;
  if (
    String(pr.number) !== number ||
    pr.base?.ref !== 'main' ||
    !/^[a-f0-9]{40}$/.test(pr.base?.sha ?? '') ||
    typeof baseRepo !== 'string' ||
    baseRepo.toLowerCase() !== repo.toLowerCase() ||
    pr.head?.repo?.full_name !== baseRepo ||
    typeof pr.head?.ref !== 'string' ||
    !pr.head.ref ||
    !/^[a-f0-9]{40}$/.test(pr.head?.sha ?? '')
  )
    throw new Error('Неверный PR, fork или база');
  return pr;
}

function managedPlan(mainPath, branch, worktreePath) {
  if (!worktreePath) return null;
  try {
    const target = worktreePlan(branch, mainPath);
    if (resolve(worktreePath) !== target.path || !lstatSync(target.path, { throwIfNoEntry: false })) return null;
    verifyManaged(mainPath, target);
    return target;
  } catch {
    return null;
  }
}

function cleanupSteps({ number, branch, mainPath, worktreePath, managed, sha }) {
  const main = `cd "${mainPath}" && `;
  const removeRef = `git -C "${mainPath}" update-ref -d "refs/heads/${branch}" ${sha}`;
  const common = [
    'Не удаляйте каталог рекурсивно по одному лишь чистому git status. При ошибке Directory not empty или занятых файлах остановитесь, проверьте git worktree list --porcelain и разберите остатки вручную; git worktree prune — только для отсутствующих на диске каталогов.',
    `${main}git pull --ff-only origin main`,
  ];
  if (managed && worktreePath) {
    return [
      `${main}mise run worktree-cleanup -- ${number} --dry-run`,
      `${main}mise run worktree-cleanup -- ${number} --apply`,
      ...common,
    ];
  }
  if (worktreePath) {
    return [
      `После завершения сессии Orca используйте orca worktree rm --worktree path:"${worktreePath}" и проверьте удаление перед удалением ветки:`,
      `После удаления worktree удалите локальную ветку, только если она всё ещё указывает на проверенный HEAD ${sha}: ${removeRef}.`,
      `Для обычной внешней копии вместо этих двух шагов: ${main}mise run worktree-cleanup -- ${number} --external "${worktreePath}" --dry-run (после проверки замените --dry-run на --apply).`,
      ...common,
    ];
  }
  return [
    `Локальная ветка ${branch} не выписана в worktree. Если локальная ветка осталась, удалите её, только если она всё ещё указывает на проверенный HEAD ${sha}: ${removeRef}.`,
    ...common,
  ];
}

const acceptProductionSyncFlag = '--accept-production-sync';

export function productionBundlePaths(root) {
  const source = readFileSync(resolve(root, 'infrastructure/production/bundle.sh'), 'utf8');
  const match = /(?:^|\n)\s*files=\(([^)]*)\)/.exec(source);
  const files = match?.[1].trim().split(/\s+/).filter(Boolean) ?? [];
  if (!files.length) throw new Error('Не удалось определить перечень серверного комплекта из bundle.sh');
  return files.map((file) => `infrastructure/production/${file}`);
}

function pullRequestFiles(gh, repo, number) {
  const output = gh(
    'api',
    '--hostname',
    'github.com',
    `repos/${repo}/pulls/${number}/files?per_page=100`,
    '--paginate',
    '--jq',
    '.[] | .filename, .previous_filename // empty',
  );
  return String(output ?? '')
    .split(/\r?\n/)
    .map((file) => file.trim())
    .filter(Boolean);
}

function remoteMainSha(gh, repo) {
  const response = JSON.parse(gh('api', '--hostname', 'github.com', `repos/${repo}/git/ref/heads/main`));
  const sha = response?.object?.sha;
  if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('Не удалось получить SHA main из GitHub');
  return sha;
}

function releaseOnlyMainAdvance(gh, repo, base, main) {
  const response = JSON.parse(gh('api', '--hostname', 'github.com', `repos/${repo}/compare/${base}...${main}`));
  if (response?.status !== 'ahead' || response?.merge_base_commit?.sha !== base) return false;
  // Compare возвращает не более 300 файлов; неполный список не подтверждает безопасность.
  const files = response.files;
  if (!Array.isArray(files) || !files.length || files.length >= 300) return false;
  if (files.some(({ filename, previous_filename }) => !filename || previous_filename)) return false;
  return isReleaseMetadataOnly(files.map(({ filename }) => filename));
}

export function mergePr(root, args, gh = github, run = git) {
  const [number, ...extra] = args;
  if (
    !/^[1-9]\d*$/.test(number ?? '') ||
    extra.some((arg) => arg !== acceptProductionSyncFlag) ||
    extra.filter((arg) => arg === acceptProductionSyncFlag).length > 1
  ) {
    throw new Error(`merge-pr <номер PR> [${acceptProductionSyncFlag}]`);
  }
  const acceptProductionSync = extra.includes(acceptProductionSyncFlag);
  const repo = repository(root, run);
  function read() {
    return validatePr(
      JSON.parse(gh('api', '--hostname', 'github.com', `repos/${repo}/pulls/${number}`)),
      number,
      repo,
    );
  }
  let pr = read();
  if (pr.state !== 'open' || pr.merged !== false) throw new Error('Ожидался открытый PR');
  const sha = pr.head.sha;
  const branch = pr.head.ref;
  const worktrees = parseWorktrees(run(root, 'worktree', 'list', '--porcelain', '-z'));
  const mainPath = worktrees[0]?.path ?? resolve(root);
  const holder = worktrees.find((w) => w.fields.includes('branch refs/heads/' + branch));
  const top = resolve(run(root, 'rev-parse', '--show-toplevel'));
  const current = run(root, 'branch', '--show-current');
  if ((holder && top === holder.path) || current === branch) {
    throw new Error(
      `Ветка PR ${branch} выписана в текущей worktree ${top}. Запустите merge из основной копии или другой worktree: cd "${mainPath}" && mise run merge-pr -- ${number}`,
    );
  }
  const pattern =
    /^(build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(\([a-z0-9][a-z0-9._/-]*\))?(!)?: \S.*$/;
  if (!pattern.test(pr.title ?? '')) throw new Error('Заголовок PR должен соответствовать Conventional Commits');
  requireChecks(gh, number, repo, branch, sha);
  let productionChanges = [];
  let main = pr.base.sha;
  if (branch !== releaseBranch) {
    const changed = new Set(pullRequestFiles(gh, repo, number));
    productionChanges = productionBundlePaths(root).filter((file) => changed.has(file));
    if (productionChanges.length && !acceptProductionSync) {
      throw new Error(
        `PR #${number} меняет серверный комплект (${productionChanges.join(', ')}). ` +
          'До релиза синхронизируйте комплект на сервере по docs/production.md#синхронизация-конфигурации. ' +
          `После согласования с владельцем сервера повторите: mise run merge-pr -- ${number} ${acceptProductionSyncFlag}`,
      );
    }
    main = remoteMainSha(gh, repo);
    if (main !== pr.base.sha) {
      if (releaseOnlyMainAdvance(gh, repo, pr.base.sha, main)) {
        console.log(
          `main ушёл вперёд только на метаданные релиза (${pr.base.sha} → ${main}); проверки PR остаются действительны.`,
        );
      } else {
        throw new Error(
          `PR #${number} отстаёт от main: база ${pr.base.sha}, а origin/main ${main}. ` +
            'Выполните git fetch origin main && git rebase origin/main, дождитесь новых проверок и повторите merge-pr.',
        );
      }
    }
  }
  if (branch === releaseBranch) {
    const verifyMain = releasePreflight(repo, pr, gh);
    requireChecks(gh, number, repo, branch, sha);
    const latest = read();
    if (
      latest.state !== 'open' ||
      latest.merged !== false ||
      latest.head.sha !== sha ||
      latest.head.ref !== branch ||
      latest.base.sha !== pr.base.sha ||
      latest.title !== pr.title
    )
      throw new Error('Релизный PR изменился во время preflight. Повторите merge-pr.');
    verifyMain();
  } else if (remoteMainSha(gh, repo) !== main) {
    throw new Error('Изменился main во время merge-pr. Повторите команду.');
  }
  gh('pr', 'merge', number, '--repo', 'github.com/' + repo, '--squash', '--match-head-commit', sha);
  pr = read();
  if (
    pr.state !== 'closed' ||
    pr.merged !== true ||
    !pr.merged_at ||
    !/^[a-f0-9]{40}$/.test(pr.merge_commit_sha ?? '') ||
    pr.head.sha !== sha ||
    pr.head.ref !== branch
  )
    throw new Error('Нет подтверждения merge для этого HEAD');
  const worktreePath = holder?.path ?? null;
  const managed = Boolean(managedPlan(mainPath, branch, worktreePath));
  const steps = cleanupSteps({ number, branch, mainPath, worktreePath, managed, sha });
  console.log(`PR #${number} слит squash-коммитом ${pr.merge_commit_sha} (ветка ${branch}, HEAD ${sha}).`);
  console.log('Следующие шаги безопасной очистки:');
  for (const step of steps) console.log(`- ${step}`);
  if (productionChanges.length) {
    console.log(
      `Серверный комплект изменён (${productionChanges.join(', ')}): синхронизируйте его по docs/production.md до релиза.`,
    );
  }
  return {
    number,
    sha,
    branch,
    mergeCommitSha: pr.merge_commit_sha,
    worktreePath,
    managed,
    mainPath,
    steps,
    productionChanges,
  };
}

function completedCheckRuns(gh, repo, sha) {
  const output = gh(
    'api',
    '--hostname',
    'github.com',
    `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
    '--paginate',
    '--jq',
    '.check_runs[] | [.name, .status, .conclusion, .completed_at, .id] | @tsv',
  );
  return String(output ?? '')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [name, status, conclusion, completedAt, id] = line.split('\t');
      return { name, status, conclusion, completedAt: completedAt || '', id: Number(id) || 0 };
    });
}

function previousCheckSucceeded(gh, repo, sha, name, cache) {
  cache.runs ??= completedCheckRuns(gh, repo, sha);
  const latest = cache.runs
    .filter((run) => run.name === name && run.status === 'completed' && run.conclusion !== 'skipped')
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt) || b.id - a.id)[0];
  return latest?.conclusion === 'success';
}

function requireChecks(gh, number, repo, branch, sha) {
  let checks;
  try {
    checks = JSON.parse(
      gh('pr', 'checks', number, '--repo', 'github.com/' + repo, '--required', '--json', 'name,state'),
    );
  } catch (error) {
    const detail = ghErrorDetail(error);
    if (/no checks reported/i.test(detail)) {
      throw new Error(
        `У PR нет обязательных проверок (${detail}). Если это релизный PR Release Please, проверьте секрет RELEASE_PLEASE_TOKEN: без него release-please-action создаёт PR от GITHUB_TOKEN с action_required и проверки не запускаются автоматически.`,
        { cause: error },
      );
    }
    throw new Error(`Не удалось получить обязательные проверки PR #${number}: ${detail}`, { cause: error });
  }
  const cache = {};
  if (
    !checks.some((c) => c.name === 'checks' && c.state === 'SUCCESS') ||
    checks.some(
      (c) =>
        c.state !== 'SUCCESS' && !(c.state === 'SKIPPED' && previousCheckSucceeded(gh, repo, sha, c.name, cache)),
    )
  ) {
    const hint =
      checks.some((c) => String(c.state).toUpperCase() === 'ACTION_REQUIRED') || branch === releaseBranch
        ? ' Если это релизный PR Release Please, проверьте секрет RELEASE_PLEASE_TOKEN и что проверки не находятся в action_required.'
        : '';
    throw new Error('Дождитесь успеха всех обязательных проверок PR, включая checks.' + hint);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    mergePr(resolve(import.meta.dirname, '../..'), process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
