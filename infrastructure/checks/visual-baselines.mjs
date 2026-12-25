import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWatch } from './watch-ci.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = 'visual-baselines.yml';
const artifact = 'visual-linux-snapshots';
const downloadDir = '.local/visual-baselines';
const watchLog = '.local/visual-baselines-watch.log';
const runDiscoveryTimeoutMs = 60_000;
const runDiscoveryIntervalMs = 2_000;
const snapshotCopies = [
  ['visual.spec.mjs-snapshots', 'e2e/visual.spec.mjs-snapshots'],
  ['journal-visual.spec.mjs-snapshots', 'e2e/journal-visual.spec.mjs-snapshots'],
  ['settings-visual.spec.mjs-snapshots', 'e2e/settings-visual.spec.mjs-snapshots'],
];

export const USAGE =
  'Использование: node infrastructure/checks/visual-baselines.mjs [--ref <ветка|SHA>] [--dir <каталог загрузки>]';

export class VisualBaselinesError extends Error {}

export function parseVisualBaselinesArgs(argv) {
  const args = [...argv];
  const options = { help: false, ref: '', dir: downloadDir };
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--help' || arg === '-h') return { ...options, help: true };
    if (arg === '--ref') {
      const value = args.shift();
      if (!value?.trim()) throw new VisualBaselinesError('Не указано значение для --ref.');
      options.ref = value.trim();
    } else if (arg === '--dir') {
      const value = args.shift();
      if (!value?.trim()) throw new VisualBaselinesError('Не указано значение для --dir.');
      options.dir = value.trim();
    } else {
      throw new VisualBaselinesError(`Неизвестный аргумент: ${arg}. ${USAGE}`);
    }
  }
  return options;
}

export function verifyBaselineSha(artifactSha, expectedSha) {
  const actual = String(artifactSha ?? '').trim();
  const expected = String(expectedSha ?? '').trim();
  if (!/^[a-f0-9]{40}$/i.test(actual)) {
    throw new VisualBaselinesError(`linux-baselines-sha.txt не содержит SHA коммита: «${actual}».`);
  }
  if (!/^[a-f0-9]{40}$/i.test(expected)) {
    throw new VisualBaselinesError(`Не удалось определить SHA локального HEAD: «${expected}».`);
  }
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new VisualBaselinesError(
      `Артефакт снят с коммита ${actual}, а локальный HEAD — ${expected}. Обновите ветку или снимите эталоны с проверяемого коммита.`,
    );
  }
  return actual.toLowerCase();
}

export function copyLinuxSnapshots(repoRoot, sourceRoot) {
  const copied = [];
  for (const [sourceName, destinationName] of snapshotCopies) {
    const source = resolve(sourceRoot, sourceName);
    if (!existsSync(source)) {
      throw new VisualBaselinesError(`В артефакте нет каталога ${sourceName}.`);
    }
    const files = readdirSync(source)
      .filter((name) => name.endsWith('-linux.png'))
      .sort();
    if (files.length === 0) {
      throw new VisualBaselinesError(`В каталоге ${sourceName} нет файлов *-linux.png.`);
    }
    const destination = resolve(repoRoot, destinationName);
    mkdirSync(destination, { recursive: true });
    for (const file of files) {
      copyFileSync(join(source, file), join(destination, file));
      copied.push(relative(repoRoot, join(destination, file)).replaceAll('\\', '/'));
    }
  }
  return copied.sort();
}

function defaultExec(args, options = {}) {
  const result = spawnSync('gh', args, {
    cwd: options.cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  });
  if (result.error) throw new VisualBaselinesError(`Не удалось запустить gh: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split(/\r?\n/)[0];
    throw new VisualBaselinesError(detail || `gh ${args.join(' ')} завершился с кодом ${result.status}.`);
  }
  return result.stdout.trim();
}

function gitOutput(repoRoot, args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw new VisualBaselinesError(`Не удалось запустить git: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new VisualBaselinesError(detail || `git ${args.join(' ')} завершился с кодом ${result.status}.`);
  }
  return result.stdout.trim();
}

export async function runVisualBaselines({
  ref = '',
  dir = downloadDir,
  repoRoot = root,
  exec = (args) => defaultExec(args, { cwd: repoRoot }),
  git = (args) => gitOutput(repoRoot, args),
  watch = runWatch,
  sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms)),
  now = () => Date.now(),
  log = (line) => console.log(line),
} = {}) {
  const expectedSha = git(['rev-parse', 'HEAD']);
  if (!/^[a-f0-9]{40}$/i.test(expectedSha)) {
    throw new VisualBaselinesError(`Не удалось определить SHA локального HEAD: «${expectedSha}».`);
  }
  if (git(['status', '--porcelain'])) {
    log('Внимание: в рабочей копии есть незакоммиченные изменения; эталоны будут сняты с коммита HEAD.');
  }
  const dispatchRef = ref || expectedSha;
  const knownRuns = new Set(
    JSON.parse(exec(['run', 'list', '--workflow', workflow, '--limit', '20', '--json', 'databaseId'])).map(
      (run) => run.databaseId,
    ),
  );
  log(`Запуск ${workflow} для ${dispatchRef}...`);
  exec(['workflow', 'run', workflow, '--ref', 'main', '-f', `branch=${dispatchRef}`]);

  const deadline = now() + runDiscoveryTimeoutMs;
  let run;
  while (!run) {
    const runs = JSON.parse(exec(['run', 'list', '--workflow', workflow, '--limit', '20', '--json', 'databaseId']));
    run = runs.filter((item) => !knownRuns.has(item.databaseId)).sort((a, b) => b.databaseId - a.databaseId)[0];
    if (run) break;
    if (now() >= deadline) {
      throw new VisualBaselinesError(
        `Не удалось найти запуск ${workflow} за ${runDiscoveryTimeoutMs / 1000} с. Проверьте gh run list вручную.`,
      );
    }
    await sleep(runDiscoveryIntervalMs);
  }
  log(`Запуск найден: ${run.databaseId}. Ожидание завершения...`);
  const watched = await watch({
    target: 'run',
    id: run.databaseId,
    interval: 15,
    timeout: 1800,
    logPath: resolve(repoRoot, watchLog),
    gh: async (args) => JSON.parse(exec(args)),
    sleep,
    now,
    print: log,
  });
  if (watched.exitCode !== 0) {
    throw new VisualBaselinesError(`Workflow эталонов не завершился успешно: ${watched.summary}`);
  }

  const absoluteDownloadDir = resolve(repoRoot, dir);
  rmSync(absoluteDownloadDir, { recursive: true, force: true });
  mkdirSync(absoluteDownloadDir, { recursive: true });
  log(`Скачивание артефакта ${artifact}...`);
  exec(['run', 'download', String(run.databaseId), '-n', artifact, '-D', absoluteDownloadDir]);

  const shaFile = join(absoluteDownloadDir, 'linux-baselines-sha.txt');
  if (!existsSync(shaFile)) {
    throw new VisualBaselinesError(`В артефакте нет файла linux-baselines-sha.txt.`);
  }
  const sha = verifyBaselineSha(readFileSync(shaFile, 'utf8'), expectedSha);
  const copied = copyLinuxSnapshots(repoRoot, absoluteDownloadDir);
  const changed = git(['status', '--short', '--', ...snapshotCopies.map(([, destination]) => destination)])
    .split(/\r?\n/)
    .filter(Boolean);
  log(`SHA подтверждён: ${sha}`);
  log(`Скопировано файлов: ${copied.length}.`);
  if (changed.length === 0) log('Эталоны совпадают с HEAD; изменений нет.');
  else {
    log(`Изменено файлов в git: ${changed.length}:`);
    for (const line of changed) log(line);
  }
  return { runId: run.databaseId, sha, copied, changed };
}

async function main() {
  let options;
  try {
    options = parseVisualBaselinesArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Ошибка visual-baselines: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  try {
    await runVisualBaselines({ ref: options.ref, dir: options.dir });
  } catch (error) {
    console.error(`Ошибка visual-baselines: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка visual-baselines: ${error.message}`);
    process.exitCode = 1;
  });
}
