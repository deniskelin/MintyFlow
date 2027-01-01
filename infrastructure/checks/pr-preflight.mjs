import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDocsOnly } from './docs-only.mjs';
import { isReleaseMetadataOnly } from './pr-scope.mjs';

export const FULL_E2E_FILES =
  /^(?:apps\/web\/src\/(?:navigation|shortcut-list|capabilities-screen|workspace|screen-path|access|main|date-picker)[^/]*|e2e\/fixtures\.mjs)$/;
export const UI_CHANGES = /^apps\/web\/src\//;
export const API_OR_CONTRACTS = /^(?:apps\/api\/|packages\/contracts\/)/;
export const BACKUP_CHANGES = /^(?:apps\/api\/prisma\/|infrastructure\/backup\/)/;
export const DOCKER_OR_DEPS =
  /^(?:Dockerfile|\.dockerignore|compose[^/]*\.ya?ml|pnpm-lock\.yaml|pnpm-workspace\.yaml|package\.json|apps\/[^/]+\/package\.json|packages\/[^/]+\/package\.json)$/;
export const OPERATIONS_FILES = /^(?:infrastructure\/production\/|\.github\/workflows\/production\.yml$)/;
export const CI_WORKFLOW_FILES =
  /^(?:\.github\/workflows\/|\.github\/actions\/|infrastructure\/checks\/actions\.mjs$)/;
export const DOCS_CHECK = 'node infrastructure/checks/docs.mjs (или pnpm check:docs)';

export function preflightPlan(files) {
  const paths = files.map((file) => String(file).trim()).filter(Boolean);
  if (!paths.length) return { files: [], checks: ['Изменений относительно origin/main нет.'] };
  if (isDocsOnly(paths)) return { files: paths, checks: [DOCS_CHECK] };
  const checks = ['pnpm check:fast --quiet'];
  if (paths.some((file) => file.toLowerCase().endsWith('.md'))) checks.push(DOCS_CHECK);
  if (paths.some((file) => FULL_E2E_FILES.test(file)))
    checks.push('mise run e2e-linux — полный E2E для маршрутов, навигации, общих контролов или e2e-фикстур');
  if (paths.some((file) => UI_CHANGES.test(file)))
    checks.push('mise run check-ui — стили, контраст значков и визуальные сценарии');
  if (paths.some((file) => API_OR_CONTRACTS.test(file)))
    checks.push('mise run api-test-local (или api-test-docker) — API и контракты');
  if (paths.some((file) => BACKUP_CHANGES.test(file)))
    checks.push('mise run test-backup — резервная копия и восстановление');
  if (paths.some((file) => DOCKER_OR_DEPS.test(file)))
    checks.push('mise run lint и mise run test — Dockerfile, зависимости или lockfile');
  if (paths.some((file) => OPERATIONS_FILES.test(file)))
    checks.push('mise run check-operations — production shell-тесты и Compose-образы');
  if (paths.some((file) => CI_WORKFLOW_FILES.test(file)))
    checks.push('mise run actionlint и node infrastructure/checks/actions.mjs — workflow GitHub Actions');
  return { files: paths, checks };
}

export function changedFiles(root, base = 'origin/main') {
  const run = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const tracked = run(['diff', '--name-only', base]);
  const untracked = run(['ls-files', '--others', '--exclude-standard']);
  return [
    ...new Set([...tracked.split(/\r?\n/), ...untracked.split(/\r?\n/)].map((file) => file.trim()).filter(Boolean)),
  ];
}

export function parseDivergence(output) {
  const match = /^(\d+)\s+(\d+)\s*$/.exec(String(output).trim());
  if (!match) throw new Error('Не удалось определить отставание ветки от базы.');
  return { ahead: Number(match[1]), behind: Number(match[2]) };
}

export function divergenceFailure({ behind }, base = 'origin/main') {
  if (!behind) return null;
  return (
    `Ветка отстаёт от ${base} на ${behind} коммит(ов). ` +
    'Выполните git fetch origin main && git rebase origin/main до создания PR.'
  );
}

export function overlappingFiles(baseFiles, branchFiles) {
  const branch = new Set(branchFiles.map((file) => String(file).trim()).filter(Boolean));
  return [...new Set(baseFiles.map((file) => String(file).trim()).filter(Boolean))]
    .filter((file) => branch.has(file))
    .sort();
}

export function formatBehindContext({ commits = [], baseFiles = [], branchFiles = [] } = {}, limit = 10) {
  const lines = [];
  const list = commits.map((commit) => String(commit).trim()).filter(Boolean);
  if (list.length) {
    lines.push('Коммиты в базе после ответвления:');
    for (const commit of list.slice(0, limit)) lines.push('  ' + commit);
    if (list.length > limit) lines.push(`  … ещё ${list.length - limit}`);
  }
  const overlap = overlappingFiles(baseFiles, branchFiles);
  if (overlap.length) {
    lines.push('Файлы изменены и в базе, и в ветке — после rebase перепроверьте их и производные:');
    for (const file of overlap) lines.push('  ' + file);
  } else if (list.length) {
    lines.push('Пересечения изменённых файлов нет, но ветку всё равно нужно перебазировать.');
  }
  if (baseFiles.length && isReleaseMetadataOnly(baseFiles)) {
    lines.push(
      'В main только метаданные релиза: merge-pr разрешит слияние без rebase, если проверки PR уже зелёные.',
    );
  }
  return lines.join('\n');
}

export function mainBranchFailure(branch) {
  if (branch !== 'main') return null;
  return 'Текущая ветка — main; прямой push в main защищён. Создайте ветку и оформите PR.';
}

function gitLines(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length && (args[0] !== '--base' || args.length !== 2 || !args[1]?.trim())) {
    throw new Error('Использование: mise run pr-preflight [-- --base <ref>]');
  }
  const root = resolve(import.meta.dirname, '../..');
  const base = args[1] ?? 'origin/main';
  const branch = (() => {
    try {
      return execFileSync('git', ['-C', root, 'branch', '--show-current'], { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  })();
  const mainFailure = mainBranchFailure(branch);
  if (mainFailure) {
    console.error(mainFailure);
    process.exitCode = 1;
    return;
  }
  if (base === 'origin/main') {
    try {
      execFileSync('git', ['-C', root, 'fetch', 'origin', 'main'], {
        encoding: 'utf8',
        stdio: 'ignore',
        timeout: 30_000,
      });
    } catch {
      console.warn('Не удалось обновить origin/main; проверяю отставание по локальному ref.');
    }
  }
  const divergence = parseDivergence(
    execFileSync('git', ['-C', root, 'rev-list', '--left-right', '--count', `HEAD...${base}`], {
      encoding: 'utf8',
    }),
  );
  const behind = divergenceFailure(divergence, base);
  if (behind) {
    console.error(behind);
    const commits = gitLines(root, ['log', '--format=%h %s', `HEAD..${base}`]);
    const baseFiles = gitLines(root, ['diff', '--name-only', `HEAD...${base}`]);
    const branchFiles = [
      ...new Set([
        ...gitLines(root, ['diff', '--name-only', `${base}...HEAD`]),
        ...gitLines(root, ['ls-files', '--others', '--exclude-standard']),
      ]),
    ];
    const context = formatBehindContext({ commits, baseFiles, branchFiles });
    if (context) console.error(context);
    process.exitCode = 1;
    return;
  }
  const plan = preflightPlan(changedFiles(root, base));
  if (plan.files.length) {
    console.log('Изменённые файлы относительно базы:');
    for (const file of plan.files) console.log('  ' + file);
    console.log('');
  }
  console.log('Проверки перед PR:');
  for (const check of plan.checks) console.log('- ' + check);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка pr-preflight: ${error.message}`);
    process.exitCode = 1;
  }
}
